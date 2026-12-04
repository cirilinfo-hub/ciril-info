import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeResellerClub } from '../../../../test/support/fake-resellerclub.js';
import { ProvisioningError } from '../../hosting/providers/hosting-provider.js';
import { ResellerClubDnsProvider } from './resellerclub-dns.provider.js';

describe('ResellerClubDnsProvider', () => {
  const rc = new FakeResellerClub();
  const dns = () => new ResellerClubDnsProvider({ resellerId: rc.resellerId, apiKey: rc.apiKey, baseUrl: rc.url, timeoutMs: 2000, nameservers: ['ns2.rcdns.test', 'ns1.rcdns.test'] });

  beforeAll(() => rc.start());
  afterAll(() => rc.stop());
  beforeEach(() => {
    rc.reset();
    rc.owned.clear();
  });

  it('switches the zone on once, replaces its broken NS records with the real nameservers and returns those; running it again changes nothing', async () => {
    rc.hold('asha.in');
    expect(await dns().ensureZone('asha.in')).toEqual(['ns1.rcdns.test', 'ns2.rcdns.test']);
    expect(await dns().ensureZone('asha.in')).toEqual(['ns1.rcdns.test', 'ns2.rcdns.test']);
    const ns = rc.zones.get('asha.in')!.filter((r) => r.type === 'NS').map((r) => r.value).sort();
    expect(ns).toEqual(['ns1.rcdns.test', 'ns2.rcdns.test']);
    expect(rc.called('dns/manage/delete-ns-record.json')).toHaveLength(2);
  });

  it('without configured nameservers, uses the ResellerClub DNS servers', async () => {
    rc.hold('asha.in');
    const p = new ResellerClubDnsProvider({ resellerId: rc.resellerId, apiKey: rc.apiKey, baseUrl: rc.url, timeoutMs: 2000, nameservers: [''] });
    expect(await p.ensureZone('asha.in')).toEqual(['dns1.resellerclub.com', 'dns2.resellerclub.com', 'dns3.resellerclub.com', 'dns4.resellerclub.com']);
  });

  it('refuses a domain that is not in the account, as "no zone"', async () => {
    await expect(dns().ensureZone('stranger.in')).rejects.toMatchObject({ notFound: true });
  });

  it('a domain without a zone reads as "no zone", so the customer is told DNS is not set up', async () => {
    rc.hold('asha.in');
    const e = await dns().list('asha.in').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProvisioningError);
    expect((e as ProvisioningError).notFound).toBe(true);
  });

  it('adds, lists, updates and removes records, with @ for the domain itself and short TTLs raised to 7200', async () => {
    rc.hold('asha.in');
    const p = dns();
    await p.ensureZone('asha.in');
    await p.add('asha.in', { type: 'A', name: '@', content: '203.0.113.5', ttl: 3600 });
    await p.add('asha.in', { type: 'MX', name: '@', content: 'mail.asha.in', ttl: 7200, priority: 10 });
    await p.add('asha.in', { type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p=none', ttl: 14400 });
    await p.add('asha.in', { type: 'SRV', name: '_sip._tcp', content: '10 5060 sip.asha.in', ttl: 7200, priority: 5 });
    const added = rc.called('dns/manage/add-ipv4-record.json')[0]!.params;
    expect(added).toMatchObject({ host: [''], value: ['203.0.113.5'], ttl: ['7200'] });

    const listed = await p.list('asha.in');
    expect(listed).toEqual(expect.arrayContaining([
      { type: 'A', name: '@', content: '203.0.113.5', ttl: 7200 },
      { type: 'MX', name: '@', content: 'mail.asha.in', ttl: 7200, priority: 10 },
      { type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p=none', ttl: 14400 },
      { type: 'SRV', name: '_sip._tcp', content: '10 5060 sip.asha.in', ttl: 7200, priority: 5 },
      { type: 'NS', name: '@', content: 'ns1.rcdns.test', ttl: 38400 },
    ]));

    await p.update('asha.in', { type: 'A', name: '@', content: '203.0.113.5', ttl: 7200 }, { type: 'A', name: '@', content: '203.0.113.9', ttl: 7200 });
    expect(rc.called('dns/manage/update-ipv4-record.json')[0]!.params).toMatchObject({ 'current-value': ['203.0.113.5'], 'new-value': ['203.0.113.9'] });
    // A new name is a delete and an add: ResellerClub cannot rename a record.
    await p.update('asha.in', { type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p=none', ttl: 14400 }, { type: 'TXT', name: '_dmarc2', content: 'v=DMARC1; p=none', ttl: 14400 });
    await p.remove('asha.in', { type: 'MX', name: '@', content: 'mail.asha.in', ttl: 7200, priority: 10 });
    expect(rc.called('dns/manage/delete-mx-record.json')[0]!.params).toMatchObject({ host: ['@'] });

    const after = await p.list('asha.in');
    expect(after.find((r) => r.type === 'A')!.content).toBe('203.0.113.9');
    expect(after.some((r) => r.type === 'MX')).toBe(false);
    expect(after.find((r) => r.type === 'TXT')!.name).toBe('_dmarc2');
  });

  it('a record changed by someone else reads as "changed", and CAA is refused plainly', async () => {
    rc.hold('asha.in');
    const p = dns();
    await p.ensureZone('asha.in');
    await expect(p.remove('asha.in', { type: 'A', name: 'www', content: '203.0.113.1', ttl: 7200 })).rejects.toMatchObject({ notFound: true });
    await expect(p.add('asha.in', { type: 'CAA', name: '@', content: '0 issue "letsencrypt.org"', ttl: 7200 })).rejects.toThrow(/does not support CAA/);
  });

  it('a busy API is worth retrying', async () => {
    rc.hold('asha.in');
    rc.fail('domains/orderid.json', 503);
    await expect(dns().ensureZone('asha.in')).rejects.toMatchObject({ retryable: true });
  });
});
