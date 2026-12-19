import { beforeEach, describe, expect, it } from 'vitest';
import { PowerDnsProvider } from './powerdns-dns.provider.js';

interface Set { name: string; type: string; ttl: number; records: { content: string; disabled: boolean }[] }

/** A pretend PowerDNS: zones with record sets, creation with nameservers, and PATCH with REPLACE or DELETE. */
class FakePowerDns {
  zones = new Map<string, Set[]>();
  calls: { method: string; path: string; body?: unknown; key: string | null }[] = [];
  down = false;

  fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    this.calls.push({ method, path: url.pathname, body, key: new Headers(init?.headers).get('x-api-key') });
    const json = (status: number, data?: unknown) => new Response(data === undefined ? null : JSON.stringify(data), { status });
    if (this.down) return json(503);
    if (new Headers(init?.headers).get('x-api-key') !== 'secret') return json(401, { error: 'Unauthorized' });
    const m = /^\/api\/v1\/servers\/localhost\/zones(?:\/([^/]+))?$/.exec(url.pathname);
    if (!m) return json(404);
    const id = m[1] ? decodeURIComponent(m[1]) : null;
    if (!id && method === 'POST') {
      const b = body as { name: string; nameservers: string[] };
      if (this.zones.has(b.name)) return json(409, { error: 'Conflict' });
      this.zones.set(b.name, [
        { name: b.name, type: 'SOA', ttl: 3600, records: [{ content: `ns1.test. hostmaster.test. 1 10800 3600 604800 3600`, disabled: false }] },
        { name: b.name, type: 'NS', ttl: 3600, records: b.nameservers.map((content) => ({ content, disabled: false })) },
      ]);
      return json(201, { id: b.name });
    }
    const zone = id ? this.zones.get(id) : undefined;
    if (!zone) return json(404, { error: 'Not Found' });
    if (method === 'GET') return json(200, { id, rrsets: zone });
    if (method === 'PATCH') {
      for (const r of (body as { rrsets: (Set & { changetype: string })[] }).rrsets) {
        const i = zone.findIndex((s) => s.name === r.name && s.type === r.type);
        if (i !== -1) zone.splice(i, 1);
        if (r.changetype === 'REPLACE') zone.push({ name: r.name, type: r.type, ttl: r.ttl, records: r.records.map((x) => ({ content: x.content, disabled: false })) });
      }
      return json(204);
    }
    return json(405);
  }) as typeof fetch;
}

describe('PowerDnsProvider', () => {
  const pdns = new FakePowerDns();
  const provider = (key = 'secret') => new PowerDnsProvider({ url: 'http://pdns.test:8081', apiKey: key, nameservers: ['ns1.cirilinfo.com', 'ns2.cirilinfo.com'], fetch: pdns.fetch });

  beforeEach(() => {
    pdns.zones.clear();
    pdns.calls = [];
    pdns.down = false;
  });

  it('makes the zone once, delegated to our nameservers, and returns them; running it again changes nothing', async () => {
    expect(await provider().ensureZone('Asha.in')).toEqual(['ns1.cirilinfo.com', 'ns2.cirilinfo.com']);
    expect(await provider().ensureZone('asha.in')).toEqual(['ns1.cirilinfo.com', 'ns2.cirilinfo.com']);
    expect(pdns.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(pdns.calls.find((c) => c.method === 'POST')!.body).toEqual({ name: 'asha.in.', kind: 'Native', nameservers: ['ns1.cirilinfo.com.', 'ns2.cirilinfo.com.'] });
    expect(await provider().list('asha.in')).toEqual([
      { type: 'NS', name: '@', content: 'ns1.cirilinfo.com', ttl: 3600 },
      { type: 'NS', name: '@', content: 'ns2.cirilinfo.com', ttl: 3600 },
    ]); // no SOA
  });

  it('adds, changes and removes records of every kind, keeping the others in the same set', async () => {
    const p = provider();
    await p.ensureZone('asha.in');
    await p.add('asha.in', { type: 'A', name: '@', content: '191.215.48.219', ttl: 300 });
    await p.add('asha.in', { type: 'A', name: '@', content: '191.215.48.220', ttl: 300 });
    await p.add('asha.in', { type: 'A', name: '@', content: '191.215.48.220', ttl: 300 }); // already there
    await p.add('asha.in', { type: 'CNAME', name: 'www', content: 'asha.in', ttl: 3600 });
    await p.add('asha.in', { type: 'MX', name: '@', content: 'mail.asha.in', ttl: 3600, priority: 10 });
    await p.add('asha.in', { type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p="none"', ttl: 3600 });
    await p.add('asha.in', { type: 'SRV', name: '_sip._tcp', content: '5 5060 sip.asha.in', ttl: 3600, priority: 1 });

    const zone = (await p.list('asha.in')).filter((r) => r.type !== 'NS');
    expect(zone).toEqual(expect.arrayContaining([
      { type: 'A', name: '@', content: '191.215.48.219', ttl: 300 },
      { type: 'A', name: '@', content: '191.215.48.220', ttl: 300 },
      { type: 'CNAME', name: 'www', content: 'asha.in', ttl: 3600 },
      { type: 'MX', name: '@', content: 'mail.asha.in', ttl: 3600, priority: 10 },
      { type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p="none"', ttl: 3600 },
      { type: 'SRV', name: '_sip._tcp', content: '5 5060 sip.asha.in', ttl: 3600, priority: 1 },
    ]));
    expect(zone).toHaveLength(6);

    await p.update('asha.in', { type: 'A', name: '@', content: '191.215.48.220', ttl: 300 }, { type: 'A', name: '@', content: '203.0.113.9', ttl: 600 });
    expect((await p.list('asha.in')).filter((r) => r.type === 'A').map((r) => r.content).sort()).toEqual(['191.215.48.219', '203.0.113.9']);
    await p.update('asha.in', { type: 'CNAME', name: 'www', content: 'asha.in', ttl: 3600 }, { type: 'A', name: 'www', content: '191.215.48.219', ttl: 300 });
    expect((await p.list('asha.in')).some((r) => r.type === 'CNAME')).toBe(false);

    await p.remove('asha.in', { type: 'A', name: '@', content: '203.0.113.9', ttl: 600 });
    expect((await p.list('asha.in')).filter((r) => r.type === 'A' && r.name === '@').map((r) => r.content)).toEqual(['191.215.48.219']);
    await p.remove('asha.in', { type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p="none"', ttl: 3600 });
    expect((await p.list('asha.in')).some((r) => r.type === 'TXT')).toBe(false);
  });

  it('a record someone else changed is reported as changed, a missing zone as not found', async () => {
    const p = provider();
    await p.ensureZone('asha.in');
    await expect(p.remove('asha.in', { type: 'A', name: '@', content: '1.2.3.4', ttl: 300 })).rejects.toMatchObject({ notFound: true });
    await expect(p.update('asha.in', { type: 'A', name: '@', content: '1.2.3.4', ttl: 300 }, { type: 'A', name: '@', content: '1.2.3.5', ttl: 300 })).rejects.toMatchObject({ notFound: true });
    await expect(p.list('nozone.in')).rejects.toMatchObject({ notFound: true });
  });

  it('long TXT values are split into strings of 255 and come back whole', async () => {
    const p = provider();
    await p.ensureZone('asha.in');
    const long = 'v=DKIM1; k=rsa; p=' + 'A'.repeat(400);
    await p.add('asha.in', { type: 'TXT', name: 'dkim._domainkey', content: long, ttl: 3600 });
    expect((await p.list('asha.in')).find((r) => r.type === 'TXT')!.content).toBe(long);
  });

  it('a server that is down is a retryable problem, a wrong key is not, and the key is only sent as a header', async () => {
    pdns.down = true;
    await expect(provider().ensureZone('asha.in')).rejects.toMatchObject({ retryable: true });
    pdns.down = false;
    await expect(provider('wrong').ensureZone('asha.in')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('API key') });
    expect(pdns.calls.every((c) => !JSON.stringify(c.path).includes('secret'))).toBe(true);
  });
});
