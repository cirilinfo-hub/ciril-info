import { ProvisioningError } from '../../hosting/providers/hosting-provider.js';
import type { DnsProvider } from './dns-provider.js';
import { type DnsRecordInput, type DnsType, normaliseHost, normaliseName } from './dns-rules.js';

/** A field of a reply as text, whatever type the service sent. */
const fieldText = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value));

export interface ResellerClubDnsConfig {
  resellerId: string;
  apiKey: string;
  baseUrl: string;
  timeoutMs?: number;
  /** The nameservers that serve ResellerClub's DNS zones; defaults to RESELLERCLUB_DNS_NAMESERVERS. */
  nameservers?: string[];
}

/** ResellerClub refuses a TTL below this, so shorter ones are raised to it. */
export const RESELLERCLUB_MIN_TTL = 7200;

/**
 * The servers that really answer for ResellerClub DNS zones (checked: they answer authoritatively with a zone's records).
 * A new zone's own NS records name other hosts (ns1-4.enterpriseappscloud.com) that refuse queries or do not exist, so a domain
 * delegated to those does not resolve. These are added to the zone's NS records too; ResellerClub keeps its own default NS records
 * (deleting them answers "Success" and changes nothing), so removing them is only attempted.
 */
export const RESELLERCLUB_DNS_NAMESERVERS = ['dns1.resellerclub.com', 'dns2.resellerclub.com', 'dns3.resellerclub.com', 'dns4.resellerclub.com'];
const NS_TTL = 38400;

type Params = Record<string, string | number | string[] | undefined>;
type RcRecord = { host?: string; value?: string; timetolive?: string | number; priority?: string | number; port?: string | number; weight?: string | number; type?: string };

/** Our record type → the word ResellerClub uses in its add-/update-/delete-…-record calls. CAA is not offered by its DNS. */
const KIND: Partial<Record<DnsType, string>> = { A: 'ipv4', AAAA: 'ipv6', CNAME: 'cname', MX: 'mx', TXT: 'txt', NS: 'ns', SRV: 'srv' };
const LISTED: DnsType[] = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV'];
const NO_ZONE = /zone|doesn't exist|does not exist|not found|no such|invalid domain|not activated/i;

/**
 * ResellerClub's free DNS hosting for domains registered in our reseller account (https://httpapi.com/api, dns/… calls).
 * A zone must be switched on once per domain (ensureZone), and the domain then delegated to ResellerClub's DNS nameservers.
 * ResellerClub addresses a record by host and value, so updates and deletes name the record as it is now; if it has changed,
 * ResellerClub refuses and the customer is told to reload.
 */
export class ResellerClubDnsProvider implements DnsProvider {
  readonly id = 'RESELLERCLUB' as const;
  readonly minTtl = RESELLERCLUB_MIN_TTL;
  readonly types = LISTED;
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly nameservers: string[];

  constructor(private readonly cfg: ResellerClubDnsConfig) {
    this.base = cfg.baseUrl.replace(/\/$/, '');
    this.timeoutMs = cfg.timeoutMs ?? 20_000;
    const ns = (cfg.nameservers ?? []).map((n) => n.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean);
    this.nameservers = (ns.length ? ns : RESELLERCLUB_DNS_NAMESERVERS).slice().sort();
  }

  /**
   * Switches DNS hosting on for a domain in our account (harmless when it is already on), makes the zone's own NS records name
   * the nameservers that really serve it, and returns those nameservers for the domain to be delegated to.
   */
  async ensureZone(domain: string): Promise<string[]> {
    const orderId = await this.call<string | number>('GET', 'domains/orderid.json', { 'domain-name': domain });
    if (orderId === null || !/^\d+$/.test(String(orderId))) throw this.noZone(`${domain} is not in the registrar account, so its DNS cannot be hosted there.`);
    try {
      await this.call('POST', 'dns/activate.json', { 'order-id': String(orderId) });
    } catch (e) {
      if (!(e instanceof ProvisioningError && /already/i.test(e.message))) throw e;
    }
    const listed = (await this.search(domain, 'NS')).filter((r) => r.name === '@');
    for (const ns of this.nameservers) {
      if (!listed.some((r) => r.content === ns)) await this.add(domain, { type: 'NS', name: '@', content: ns, ttl: NS_TTL });
    }
    for (const r of listed) {
      if (!this.nameservers.includes(r.content)) await this.remove(domain, r).catch(() => undefined);
    }
    return [...this.nameservers];
  }

  async list(domain: string): Promise<DnsRecordInput[]> {
    const out: DnsRecordInput[] = [];
    for (const type of LISTED) out.push(...(await this.search(domain, type)));
    return out;
  }

  async add(domain: string, r: DnsRecordInput): Promise<void> {
    await this.change('add', domain, r, { value: this.value(r), ...this.extra(r) });
  }

  async update(domain: string, current: DnsRecordInput, next: DnsRecordInput): Promise<void> {
    // ResellerClub cannot move a record to another name or type: that is a delete and an add.
    if (current.type !== next.type || current.name !== next.name || (current.type === 'SRV' && current.content !== next.content)) {
      await this.remove(domain, current);
      await this.add(domain, next);
      return;
    }
    await this.change('update', domain, next, { 'current-value': this.value(current), 'new-value': this.value(next), ...this.extra(next) });
  }

  async remove(domain: string, r: DnsRecordInput): Promise<void> {
    const extra = r.type === 'SRV' ? this.extra(r) : {};
    delete (extra as Record<string, unknown>)['ttl'];
    await this.change('delete', domain, r, { value: this.value(r), ...extra });
  }

  private async change(op: 'add' | 'update' | 'delete', domain: string, r: DnsRecordInput, fields: Params) {
    const kind = KIND[r.type];
    if (!kind) throw new ProvisioningError(`ResellerClub DNS does not support ${r.type} records.`, false);
    // For the domain itself ResellerClub takes an empty host to add or update a record, but "@" to delete one.
    const host = r.name === '@' ? (op === 'delete' ? '@' : '') : r.name;
    const res = await this.call<{ status?: string; msg?: string }>('POST', `dns/manage/${op}-${kind}-record.json`, { 'domain-name': domain, host, ...fields });
    if ((res?.status ?? '').toLowerCase() === 'failed') {
      const why = res?.msg ?? 'no reason given';
      const e = new ProvisioningError(`ResellerClub DNS refused it: ${why}`, false);
      if (op !== 'add' && /not (found|exist)|no record|does not match/i.test(why)) e.notFound = true;
      throw e;
    }
  }

  /** What ResellerClub calls the record's value: the address, host name or text. SRV's value is its target. */
  private value(r: DnsRecordInput): string {
    if (r.type === 'SRV') return r.content.split(' ')[2] ?? '';
    return r.content;
  }

  private extra(r: DnsRecordInput): Params {
    const ttl = Math.max(r.ttl, RESELLERCLUB_MIN_TTL);
    if (r.type === 'MX') return { ttl, priority: r.priority ?? 0 };
    if (r.type === 'SRV') {
      const [weight, port] = r.content.split(' ');
      return { ttl, priority: r.priority ?? 0, weight: weight ?? '0', port: port ?? '0' };
    }
    return { ttl };
  }

  private async search(domain: string, type: DnsType): Promise<DnsRecordInput[]> {
    const out: DnsRecordInput[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await this.call<Record<string, unknown>>('GET', 'dns/manage/search-records.json', { 'domain-name': domain, type, 'no-of-records': 50, 'page-no': page });
      const rows = Object.entries(r ?? {}).filter(([k]) => /^\d+$/.test(k)).map(([, v]) => v as RcRecord);
      for (const row of rows) {
        const rec = this.read(type, domain, row);
        if (rec) out.push(rec);
      }
      if (rows.length < 50) break;
    }
    return out;
  }

  private read(type: DnsType, domain: string, w: RcRecord): DnsRecordInput | null {
    const name = normaliseName(w.host ?? '', domain);
    if (name === null) return null;
    const ttl = Number(w.timetolive ?? RESELLERCLUB_MIN_TTL);
    const raw = String(w.value ?? '').trim();
    const host = normaliseHost(raw) ?? raw.replace(/\.$/, '').toLowerCase();
    switch (type) {
      case 'A': case 'AAAA': return { type, name, content: raw.toLowerCase(), ttl };
      case 'CNAME': case 'NS': return { type, name, content: host, ttl };
      case 'MX': return { type, name, content: host, ttl, priority: Number(w.priority ?? 0) };
      case 'TXT': return { type, name, content: raw.replace(/^"|"$/g, ''), ttl };
      case 'SRV': return { type, name, content: `${Number(w.weight ?? 0)} ${Number(w.port ?? 0)} ${host}`, ttl, priority: Number(w.priority ?? 0) };
      default: return null;
    }
  }

  private noZone(message: string): ProvisioningError {
    const e = new ProvisioningError(message, false);
    e.notFound = true;
    return e;
  }

  /** One API call; parameters in the query string with repeated keys for lists, as the API expects. */
  private async call<T>(method: 'GET' | 'POST', path: string, params: Params): Promise<T | null> {
    const q = new URLSearchParams({ 'auth-userid': this.cfg.resellerId, 'api-key': this.cfg.apiKey });
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      for (const item of Array.isArray(v) ? v : [v]) q.append(k, String(item));
    }
    let res: Response;
    try {
      res = await fetch(`${this.base}/${path}?${q}`, { method, headers: { Accept: 'application/json', 'User-Agent': 'CirilInfo-DNS/1.0' }, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      throw new ProvisioningError('ResellerClub DNS could not be reached.', true);
    }
    const text = await res.text().catch(() => '');
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    const status = body && typeof body === 'object' && !Array.isArray(body) ? fieldText((body as { status?: unknown }).status).toLowerCase() : '';
    if (status === 'error') {
      const msg = fieldText((body as { message?: unknown }).message);
      if (NO_ZONE.test(msg) && (path.startsWith('dns/manage/search') || path === 'domains/orderid.json')) throw this.noZone(`ResellerClub has no DNS zone for this domain: ${msg}`);
      throw new ProvisioningError(`ResellerClub DNS refused it: ${msg || 'no reason given'}`, false);
    }
    if (res.status === 429 || res.status >= 500) throw new ProvisioningError(`ResellerClub DNS is busy (HTTP ${res.status}).`, true);
    if (!res.ok) throw new ProvisioningError(`ResellerClub DNS refused it (HTTP ${res.status}).`, false);
    if (body === null && text) {
      // domains/orderid.json answers with a bare number.
      if (/^\d+$/.test(text.trim())) return text.trim() as T;
      throw new ProvisioningError('ResellerClub DNS sent an answer that could not be read.', true);
    }
    return body as T;
  }
}
