import type { PlatformPrisma } from '../../../database/prisma-clients.js';
import type { StaffNotifier } from '../../notifications/staff-notifier.service.js';
import type { RegistrarGateway } from '../registrar-gateway.js';
import type { DnsProvider } from './dns-provider.js';
import type { DnsGateway } from './dns.service.js';
import { DomainDnsSetupService } from './domain-dns-setup.service.js';
import type { DnsRecordInput } from './dns-rules.js';

function setup(opts: { nameservers?: string[]; hostingIp?: string | null; zone?: DnsRecordInput[]; withZone?: boolean; fails?: boolean } = {}) {
  const zone: DnsRecordInput[] = [...(opts.zone ?? [])];
  const provider: DnsProvider = {
    id: 'RESELLERCLUB',
    list: vi.fn(async () => zone),
    add: vi.fn(async (_d: string, r: DnsRecordInput) => void zone.push(r)),
    update: vi.fn(),
    remove: vi.fn(),
    ...(opts.withZone === false ? {} : { ensureZone: vi.fn(async () => { if (opts.fails) throw new Error('ResellerClub DNS is busy'); return ['ns1.rcdns.test', 'ns2.rcdns.test']; }) }),
  };
  const setNameservers = vi.fn(async () => undefined);
  const update = vi.fn(async () => ({}));
  const db = {
    domain: { findFirst: vi.fn(async () => ({ id: 'd1', name: 'asha.in', tenantId: 't1', nameservers: opts.nameservers ?? [] })), update },
    hostingAccount: { findFirst: vi.fn(async () => (opts.hostingIp ? { server: { ipAddress: opts.hostingIp } } : null)) },
  };
  const notify = vi.fn(async () => 1);
  const svc = new DomainDnsSetupService(
    db as unknown as PlatformPrisma,
    { provider } as unknown as DnsGateway,
    { provider: { automation: { setNameservers } } } as unknown as RegistrarGateway,
    { notify } as unknown as StaffNotifier,
  );
  return { svc, provider, setNameservers, update, notify, zone };
}

describe('DNS setup for a domain we registered', () => {
  it('switches DNS on, moves the domain off the parking nameservers, and points it and www at the hosting', async () => {
    const t = setup({ hostingIp: '187.127.158.18' });
    expect(await t.svc.setUp('asha.in')).toBe('done');
    expect(t.setNameservers).toHaveBeenCalledWith('asha.in', ['ns1.rcdns.test', 'ns2.rcdns.test']);
    expect(t.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { nameservers: ['ns1.rcdns.test', 'ns2.rcdns.test'] } });
    expect(t.zone).toEqual([
      { type: 'A', name: '@', content: '187.127.158.18', ttl: 7200 },
      { type: 'A', name: 'www', content: '187.127.158.18', ttl: 7200 },
    ]);
  });

  it("keeps the customer's own nameservers and records, and adds nothing without hosting", async () => {
    const own = setup({ nameservers: ['ns1.elsewhere.test', 'ns2.elsewhere.test'], hostingIp: '187.127.158.18', zone: [{ type: 'CNAME', name: 'www', content: 'shop.example.net', ttl: 7200 }] });
    await own.svc.setUp('asha.in');
    expect(own.setNameservers).not.toHaveBeenCalled();
    expect(own.zone.map((r) => `${r.type} ${r.name}`)).toEqual(['CNAME www', 'A @']);

    const noHosting = setup({ hostingIp: null });
    await noHosting.svc.setUp('asha.in');
    // oxlint-disable-next-line typescript/unbound-method -- a mock function, not a method that uses `this`
    expect(noHosting.provider.add).not.toHaveBeenCalled();
  });

  it('does nothing where zones need no switching on (cPanel, none), and tells staff when it fails', async () => {
    const plain = setup({ withZone: false });
    expect(await plain.svc.setUp('asha.in')).toBe('skipped');

    const broken = setup({ fails: true, hostingIp: '187.127.158.18' });
    expect(await broken.svc.setUp('asha.in')).toBe('failed');
    expect(broken.notify).toHaveBeenCalledWith('domains:write', expect.objectContaining({ title: 'Set up DNS for asha.in', body: expect.stringContaining('ResellerClub DNS is busy') }));
  });
});
