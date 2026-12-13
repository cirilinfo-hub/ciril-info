import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProvisioningError } from '../../hosting/providers/hosting-provider.js';
import type { DnsRecordInput } from './dns-rules.js';
import { PleskDnsProvider } from './plesk-dns.provider.js';

interface Row { id: number; type: string; host: string; value: string; opt: string }

const KEY = 'plesk-secret-key';
const D = 'example.com';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const tag = (xml: string, name: string) => unesc(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? '');

/** A pretend Plesk XML API: site lookup and the DNS operator, with its secret key checked on every call. */
function fakePlesk() {
  const state = { rows: [] as Row[], next: 1, packets: [] as string[], rejectAdd: '' };
  const seed = () => {
    state.next = 1;
    state.packets = [];
    state.rejectAdd = '';
    const row = (type: string, host: string, value: string, opt = ''): Row => ({ id: state.next++, type, host, value, opt });
    state.rows = [
      row('NS', `${D}.`, 'ns1.host.net.'),
      row('A', `${D}.`, '203.0.113.10'),
      row('A', `www.${D}.`, '203.0.113.10'),
      row('CNAME', `ftp.${D}.`, `${D}.`),
      row('MX', `${D}.`, `mail.${D}.`, '10'),
      row('TXT', `${D}.`, 'v=spf1 +a +mx ~all'),
      row('PTR', '203.0.113.10', `${D}.`), // a type we do not manage
    ];
  };
  const wrap = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><packet version="1.6.9.1">${body}</packet>`;
  const error = (op: string, inner: string, code: number, text: string) => wrap(`<${op}><${inner}><result><status>error</status><errcode>${code}</errcode><errtext>${esc(text)}</errtext></result></${inner}></${op}>`);
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/xml' });
      if (req.url !== '/enterprise/control/agent.php') return res.end('<nothing/>');
      if (req.headers['key'] !== KEY) return res.end(wrap('<system><status>error</status><errcode>1001</errcode><errtext>Authentication failed</errtext></system>'));
      state.packets.push(raw);
      if (raw.includes('<site><get>')) {
        if (tag(raw, 'name') !== D) return res.end(error('site', 'get', 1013, 'Object not found'));
        return res.end(wrap('<site><get><result><status>ok</status><filter-id>example.com</filter-id><id>7</id><data><gen_info/></data></result></get></site>'));
      }
      if (raw.includes('<get_rec>')) {
        const results = state.rows.map((r) => `<result><status>ok</status><id>${r.id}</id><data><site-id>7</site-id><type>${r.type}</type><host>${esc(r.host)}</host><value>${esc(r.value)}</value><opt>${esc(r.opt)}</opt></data></result>`);
        return res.end(wrap(`<dns><get_rec>${results.join('')}</get_rec></dns>`));
      }
      if (raw.includes('<add_rec>')) {
        if (state.rejectAdd && tag(raw, 'value').includes(state.rejectAdd)) return res.end(error('dns', 'add_rec', 1007, 'DNS record already exists'));
        const host = tag(raw, 'host');
        state.rows.push({ id: state.next++, type: tag(raw, 'type'), host: host ? `${host}.${D}.` : `${D}.`, value: tag(raw, 'value'), opt: tag(raw, 'opt') });
        return res.end(wrap(`<dns><add_rec><result><status>ok</status><id>${state.next - 1}</id></result></add_rec></dns>`));
      }
      if (raw.includes('<del_rec>')) {
        const id = Number(tag(raw, 'id'));
        if (!state.rows.some((r) => r.id === id)) return res.end(error('dns', 'del_rec', 1013, 'Object not found'));
        state.rows = state.rows.filter((r) => r.id !== id);
        return res.end(wrap(`<dns><del_rec><result><status>ok</status><id>${id}</id></result></del_rec></dns>`));
      }
      return res.end(wrap('<system><status>error</status><errcode>1014</errcode><errtext>Unknown operator</errtext></system>'));
    });
  });
  return { state, server, seed };
}

describe('PleskDnsProvider', () => {
  const plesk = fakePlesk();
  let port = 0;
  const provider = (apiKey = KEY) => new PleskDnsProvider({ host: '127.0.0.1', port, apiKey, tls: 'off' });
  const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => e as ProvisioningError);
  const mx: DnsRecordInput = { type: 'MX', name: '@', content: `mail.${D}`, ttl: 3600, priority: 10 };

  beforeAll(async () => {
    await new Promise<void>((r) => plesk.server.listen(0, '127.0.0.1', r));
    port = (plesk.server.address() as AddressInfo).port;
  });
  afterAll(() => {
    plesk.server.closeAllConnections();
    plesk.server.close();
  });
  beforeEach(() => plesk.seed());

  it('reads the zone, leaving out types it does not manage', async () => {
    expect(await provider().list(D)).toEqual([
      { type: 'NS', name: '@', content: 'ns1.host.net', ttl: 3600 },
      { type: 'A', name: '@', content: '203.0.113.10', ttl: 3600 },
      { type: 'A', name: 'www', content: '203.0.113.10', ttl: 3600 },
      { type: 'CNAME', name: 'ftp', content: D, ttl: 3600 },
      mx,
      { type: 'TXT', name: '@', content: 'v=spf1 +a +mx ~all', ttl: 3600 },
    ]);
  });

  it('says what it offers: no SRV or CAA, and one TTL for everything', () => {
    expect(provider().types).toEqual(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS']);
    expect(provider().fixedTtl).toBe(3600);
  });

  it('adds records, with the name relative to the domain and the priority with MX', async () => {
    await provider().add(D, { type: 'A', name: 'blog', content: '203.0.113.20', ttl: 3600 });
    await provider().add(D, { type: 'MX', name: '@', content: `mx2.${D}`, ttl: 3600, priority: 20 });
    await provider().add(D, { type: 'TXT', name: '@', content: 'a "quoted" <b> & more', ttl: 3600 });

    const zone = await provider().list(D);
    expect(zone).toContainEqual({ type: 'A', name: 'blog', content: '203.0.113.20', ttl: 3600 });
    expect(zone).toContainEqual({ type: 'MX', name: '@', content: `mx2.${D}`, ttl: 3600, priority: 20 });
    expect(zone).toContainEqual({ type: 'TXT', name: '@', content: 'a "quoted" <b> & more', ttl: 3600 });
  });

  it('removes the record that matches, and says so when it is no longer there', async () => {
    await provider().remove(D, mx);
    expect((await provider().list(D)).some((r) => r.type === 'MX')).toBe(false);
    const e = await failure(provider().remove(D, mx));
    expect(e).toBeInstanceOf(ProvisioningError);
    expect(e.notFound).toBe(true);
  });

  it('changes a record by replacing it, and puts the old one back when the new one is refused', async () => {
    const www: DnsRecordInput = { type: 'A', name: 'www', content: '203.0.113.10', ttl: 3600 };
    await provider().update(D, www, { ...www, content: '203.0.113.30' });
    expect((await provider().list(D)).filter((r) => r.name === 'www').map((r) => r.content)).toEqual(['203.0.113.30']);

    plesk.state.rejectAdd = '203.0.113.99';
    await failure(provider().update(D, { ...www, content: '203.0.113.30' }, { ...www, content: '203.0.113.99' }));
    expect((await provider().list(D)).filter((r) => r.name === 'www').map((r) => r.content)).toEqual(['203.0.113.30']);
  });

  it('reports a domain that is not on the server as having no zone', async () => {
    expect((await failure(provider().list('other.com'))).notFound).toBe(true);
  });

  it('reports a wrong key without repeating it', async () => {
    const e = await failure(provider('wrong-key-value').list(D));
    expect(e.message).toContain('Authentication failed');
    expect(e.message).not.toContain('wrong-key-value');
    expect(e.retryable).toBe(false);
  });

  it('a server that cannot be reached is worth trying again', async () => {
    const e = await failure(new PleskDnsProvider({ host: '127.0.0.1', port: 1, apiKey: KEY, tls: 'off' }).list(D));
    expect(e.retryable).toBe(true);
  });
});
