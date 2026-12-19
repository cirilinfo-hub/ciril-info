import { ProvisioningError } from '../../hosting/providers/hosting-provider.js';
import type { DnsProvider } from './dns-provider.js';
import { DNS_TYPES, type DnsRecordInput, type DnsType, TTL_DEFAULT, normaliseHost, normaliseName } from './dns-rules.js';

export interface PowerDnsConfig {
  /** The PowerDNS API, for example http://172.19.0.1:8081 (no trailing slash). */
  url: string;
  apiKey: string;
  /** The nameservers every zone is delegated to, for example ns1.example.com and ns2.example.com. */
  nameservers: string[];
  /** PowerDNS's own name for the server inside its API. "localhost" unless changed. */
  serverId?: string;
  timeoutMs?: number;
  /** Tests only. */
  fetch?: typeof fetch;
}

interface RRset { name: string; type: string; ttl: number; records: { content: string; disabled?: boolean }[] }
interface Zone { rrsets: RRset[] }

const dot = (h: string) => (h.endsWith('.') ? h : `${h}.`);
const undot = (h: string) => h.replace(/\.$/, '');

/** A TXT value as PowerDNS wants it: in quotes, in strings of at most 255 characters. */
function quoteTxt(v: string): string {
  const parts = v.match(/[\s\S]{1,255}/g) ?? [''];
  return parts.map((p) => `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(' ');
}
function unquoteTxt(v: string): string {
  const parts = [...v.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1'));
  return parts.length ? parts.join('') : v;
}

/** Our record as PowerDNS's content string. */
function toContent(r: DnsRecordInput): string {
  switch (r.type) {
    case 'CNAME':
    case 'NS': return dot(r.content);
    case 'MX': return `${r.priority ?? 0} ${dot(r.content)}`;
    case 'TXT': return quoteTxt(r.content);
    case 'SRV': {
      const [weight, port, target] = r.content.split(/\s+/);
      return `${r.priority ?? 0} ${weight} ${port} ${target === '.' ? '.' : dot(target ?? '')}`;
    }
    default: return r.content;
  }
}

/** PowerDNS's content string as our record, or null for a type or shape we do not show. */
function fromContent(type: DnsType, name: string, ttl: number, content: string): DnsRecordInput | null {
  switch (type) {
    case 'A': case 'AAAA': return { type, name, content: content.toLowerCase(), ttl };
    case 'CNAME': case 'NS': return { type, name, content: normaliseHost(content) ?? undot(content), ttl };
    case 'TXT': return { type, name, content: unquoteTxt(content), ttl };
    case 'MX': {
      const m = /^(\d+)\s+(\S+)$/.exec(content);
      return m ? { type, name, content: normaliseHost(m[2]!) ?? undot(m[2]!), ttl, priority: Number(m[1]) } : null;
    }
    case 'SRV': {
      const m = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/.exec(content);
      return m ? { type, name, content: `${m[2]} ${m[3]} ${m[4] === '.' ? '.' : (normaliseHost(m[4]!) ?? undot(m[4]!))}`, ttl, priority: Number(m[1]) } : null;
    }
    case 'CAA': return { type, name, content, ttl };
  }
}

/**
 * DNS zones on our own nameservers, through the PowerDNS Authoritative HTTP API. A zone is created on demand (ensureZone) and
 * delegated to the configured nameservers. PowerDNS changes records a set at a time (all the records of one name and type), so
 * each change here reads the set, edits it and writes it back.
 */
export class PowerDnsProvider implements DnsProvider {
  readonly id = 'POWERDNS' as const;
  readonly types: readonly DnsType[] = DNS_TYPES;

  constructor(private readonly cfg: PowerDnsConfig) {}

  async list(domain: string): Promise<DnsRecordInput[]> {
    const zone = await this.zone(domain);
    const out: DnsRecordInput[] = [];
    for (const set of zone.rrsets) {
      const type = set.type as DnsType;
      if (!DNS_TYPES.includes(type)) continue; // SOA and anything we do not offer
      const name = normaliseName(set.name, domain);
      if (name === null) continue;
      for (const rec of set.records) {
        if (rec.disabled) continue;
        const r = fromContent(type, name, set.ttl, rec.content);
        if (r) out.push(r);
      }
    }
    return out;
  }

  async add(domain: string, record: DnsRecordInput): Promise<void> {
    const set = await this.set(domain, record);
    const content = toContent(record);
    if (set.records.some((r) => r.content === content)) return;
    await this.write(domain, record, [...set.records, { content, disabled: false }], record.ttl);
  }

  async update(domain: string, current: DnsRecordInput, next: DnsRecordInput): Promise<void> {
    const same = current.type === next.type && current.name === next.name;
    const old = await this.set(domain, current);
    const oldContent = toContent(current);
    if (!old.records.some((r) => r.content === oldContent)) throw this.changed();
    if (same) {
      await this.write(domain, next, old.records.map((r) => (r.content === oldContent ? { content: toContent(next), disabled: false } : r)), next.ttl);
      return;
    }
    // Another name or type: the new set first, so a refusal leaves the old record alone.
    await this.add(domain, next);
    await this.remove(domain, current);
  }

  async remove(domain: string, record: DnsRecordInput): Promise<void> {
    const set = await this.set(domain, record);
    const content = toContent(record);
    if (!set.records.some((r) => r.content === content)) throw this.changed();
    await this.write(domain, record, set.records.filter((r) => r.content !== content), set.ttl);
  }

  /** Makes the zone if it is not there yet and returns the nameservers the domain has to be delegated to. */
  async ensureZone(domain: string): Promise<string[]> {
    const have = await this.call('GET', this.zonePath(domain), undefined, true);
    if (have === null) {
      await this.call('POST', this.zonesPath(), { name: dot(domain.toLowerCase()), kind: 'Native', nameservers: this.cfg.nameservers.map(dot) });
    }
    return [...this.cfg.nameservers];
  }

  // ─── internals ───

  private base() { return `/api/v1/servers/${encodeURIComponent(this.cfg.serverId ?? 'localhost')}`; }
  private zonesPath() { return `${this.base()}/zones`; }
  private zonePath(domain: string) { return `${this.zonesPath()}/${encodeURIComponent(dot(domain.toLowerCase()))}`; }
  private fqdn(domain: string, name: string) { return dot(name === '@' ? domain.toLowerCase() : `${name}.${domain.toLowerCase()}`); }

  private async zone(domain: string): Promise<Zone> {
    const z = (await this.call('GET', this.zonePath(domain), undefined, true)) as Zone | null;
    if (!z) throw this.missing('There is no DNS zone for this domain on our nameservers.');
    return { rrsets: z.rrsets ?? [] };
  }

  private async set(domain: string, r: Pick<DnsRecordInput, 'type' | 'name'>): Promise<RRset> {
    const name = this.fqdn(domain, r.name);
    const set = (await this.zone(domain)).rrsets.find((s) => s.name.toLowerCase() === name && s.type === r.type);
    return set ?? { name, type: r.type, ttl: TTL_DEFAULT, records: [] };
  }

  /** Replaces a whole record set; an empty list deletes it. */
  private async write(domain: string, r: Pick<DnsRecordInput, 'type' | 'name'>, records: RRset['records'], ttl: number): Promise<void> {
    const name = this.fqdn(domain, r.name);
    const rrset = records.length
      ? { name, type: r.type, ttl, changetype: 'REPLACE', records }
      : { name, type: r.type, changetype: 'DELETE' };
    await this.call('PATCH', this.zonePath(domain), { rrsets: [rrset] });
  }

  private missing(message: string) {
    const e = new ProvisioningError(message, false);
    e.notFound = true;
    return e;
  }

  private changed() { return this.missing('That record is no longer in the zone. It was changed by someone else.'); }

  /** One API call. With `allowMissing`, a 404 gives null. The key is only ever in the header. */
  private async call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, allowMissing = false): Promise<unknown> {
    let res: Response;
    try {
      res = await (this.cfg.fetch ?? fetch)(`${this.cfg.url}${path}`, {
        method,
        headers: { 'X-API-Key': this.cfg.apiKey, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 20_000),
      });
    } catch (e) {
      const code = e instanceof Error && 'cause' in e ? (e.cause as { code?: string } | undefined)?.code : undefined;
      throw new ProvisioningError(`Our nameserver could not be reached (${code ?? (e instanceof Error ? e.name : 'error')}).`, true);
    }
    if (res.status === 404 && allowMissing) return null;
    if (res.status === 404) throw this.missing('There is no DNS zone for this domain on our nameservers.');
    if (res.status === 429 || res.status >= 500) throw new ProvisioningError(`Our nameserver is not available right now (HTTP ${res.status}).`, true);
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new ProvisioningError('Our nameserver refused the API key.', false);
    if (res.status >= 400) {
      const msg = (() => { try { return String((JSON.parse(text) as { error?: string }).error ?? ''); } catch { return ''; } })();
      throw new ProvisioningError((msg || `Our nameserver refused the request (HTTP ${res.status}).`).slice(0, 300), false);
    }
    return text ? (JSON.parse(text) as unknown) : null;
  }
}
