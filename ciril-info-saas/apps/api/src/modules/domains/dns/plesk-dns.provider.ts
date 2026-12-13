import http from 'node:http';
import https from 'node:https';
import { ProvisioningError } from '../../hosting/providers/hosting-provider.js';
import type { DnsProvider } from './dns-provider.js';
import { type DnsRecordInput, type DnsType, TTL_DEFAULT, normaliseHost, normaliseName, recordId } from './dns-rules.js';

export interface PleskDnsConfig {
  host: string;
  port: number;
  /** The server's secret key (`plesk bin secret_key -c`), the same one the hosting adapter uses. Sent as KEY. */
  apiKey: string;
  /** verify: normal HTTPS. skip: HTTPS without checking the certificate. off: plain HTTP, tests only. */
  tls: 'verify' | 'skip' | 'off';
  timeoutMs?: number;
}

interface Row { id: string; record: DnsRecordInput }

/** SRV and CAA are left out: Plesk's XML API documents SRV for Windows servers only, and CAA not at all. */
const TYPES: readonly DnsType[] = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'];
const NOT_FOUND = 1013;
const MAX_BODY = 1_000_000;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** The text of the first `<name>` element, or '' when there is none. Enough for Plesk's flat result blocks. */
const tag = (xml: string, name: string) => unescape(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? '');

/**
 * DNS zones on a Plesk server, through its XML API (`site get` to find the domain, then the `dns` operator). Plesk keeps
 * one TTL for a whole zone, so records carry a fixed one here. It has no "edit" for a record: changing one removes it and
 * adds the new one, putting the old one back if the new one is refused.
 */
export class PleskDnsProvider implements DnsProvider {
  readonly id = 'PLESK' as const;
  readonly types = TYPES;
  readonly fixedTtl = TTL_DEFAULT;

  constructor(private readonly cfg: PleskDnsConfig) {}

  async list(domain: string): Promise<DnsRecordInput[]> {
    return (await this.rows(domain, await this.siteId(domain))).map((r) => r.record);
  }

  async add(domain: string, record: DnsRecordInput): Promise<void> {
    await this.addTo(await this.siteId(domain), record);
  }

  async remove(domain: string, record: DnsRecordInput): Promise<void> {
    const hit = await this.find(domain, await this.siteId(domain), record);
    await this.call(`<dns><del_rec><filter><id>${hit.id}</id></filter></del_rec></dns>`);
  }

  async update(domain: string, current: DnsRecordInput, next: DnsRecordInput): Promise<void> {
    const site = await this.siteId(domain);
    const hit = await this.find(domain, site, current);
    // Only the TTL differs: there is nothing Plesk can change for one record.
    if (recordId(current) === recordId(next)) return;
    await this.call(`<dns><del_rec><filter><id>${hit.id}</id></filter></del_rec></dns>`);
    try {
      await this.addTo(site, next);
    } catch (e) {
      await this.addTo(site, hit.record);
      throw e;
    }
  }

  private async siteId(domain: string): Promise<string> {
    const reply = await this.call(`<site><get><filter><name>${escape(domain)}</name></filter><dataset><gen_info/></dataset></get></site>`);
    const id = tag(reply, 'id');
    if (!/^\d+$/.test(id)) throw this.missing('This domain is not on the Plesk server.');
    return id;
  }

  private async rows(domain: string, site: string): Promise<Row[]> {
    const reply = await this.call(`<dns><get_rec><filter><site-id>${site}</site-id></filter></get_rec></dns>`);
    const out: Row[] = [];
    for (const [, block] of reply.matchAll(/<result>([\s\S]*?)<\/result>/g)) {
      const type = tag(block!, 'type').toUpperCase() as DnsType;
      if (!TYPES.includes(type)) continue;
      const name = normaliseName(tag(block!, 'host'), domain);
      if (name === null) continue;
      const value = tag(block!, 'value');
      const content = type === 'TXT' ? value : type === 'A' || type === 'AAAA' ? value.toLowerCase() : (normaliseHost(value) ?? value.replace(/\.$/, ''));
      out.push({ id: tag(block!, 'id'), record: { type, name, content, ttl: this.fixedTtl, ...(type === 'MX' ? { priority: Number(tag(block!, 'opt') || 0) } : {}) } });
    }
    return out;
  }

  private async find(domain: string, site: string, wanted: DnsRecordInput): Promise<Row> {
    const id = recordId(wanted);
    const hit = (await this.rows(domain, site)).find((r) => recordId(r.record) === id);
    if (!hit) throw this.missing('That record is no longer in the zone. It was changed by someone else.');
    return hit;
  }

  private async addTo(site: string, r: DnsRecordInput): Promise<void> {
    const host = r.name === '@' ? '' : r.name;
    const opt = r.type === 'MX' ? `<opt>${r.priority ?? 0}</opt>` : '';
    await this.call(`<dns><add_rec><site-id>${site}</site-id><type>${r.type}</type><host>${escape(host)}</host><value>${escape(r.content)}</value>${opt}</add_rec></dns>`);
  }

  private missing(message: string) {
    const e = new ProvisioningError(message, false);
    e.notFound = true;
    return e;
  }

  /** Sends one packet and returns the reply, or throws with Plesk's own words. The key is only ever in the header. */
  private async call(body: string): Promise<string> {
    const { status, text } = await this.post(`<?xml version="1.0" encoding="UTF-8"?><packet>${body}</packet>`);
    if (status === 429 || status >= 500) throw new ProvisioningError(`The Plesk server is not available right now (HTTP ${status}).`, true);
    if (status !== 200 || !text.includes('<packet')) throw new ProvisioningError(`The Plesk server answered with an unexpected reply (HTTP ${status}).`, false);
    if (tag(text, 'status') !== 'error') return text;
    const message = tag(text, 'errtext').slice(0, 300) || 'Plesk refused the request.';
    if (Number(tag(text, 'errcode')) === NOT_FOUND) throw this.missing(message);
    throw new ProvisioningError(message, false);
  }

  private post(body: string): Promise<{ status: number; text: string }> {
    const useTls = this.cfg.tls !== 'off';
    const lib = useTls ? https : http;
    return new Promise((resolve, reject) => {
      const req = lib.request(
        {
          host: this.cfg.host, port: this.cfg.port, path: '/enterprise/control/agent.php', method: 'POST', timeout: this.cfg.timeoutMs ?? 30_000,
          headers: { KEY: this.cfg.apiKey, 'Content-Type': 'text/xml', 'Content-Length': Buffer.byteLength(body) },
          ...(useTls ? { rejectUnauthorized: this.cfg.tls === 'verify' } : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > MAX_BODY) return req.destroy(new Error('reply too large'));
            chunks.push(c);
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
      req.on('error', (e: NodeJS.ErrnoException) => reject(new ProvisioningError(`The Plesk server could not be reached (${e.code ?? e.message}).`, true)));
      req.end(body);
    });
  }
}
