import type { PlatformPrisma, TenantPrisma } from '../../database/prisma-clients.js';
import type { TenantContext } from '../auth/auth.types.js';
import type { OwnDnsGateway } from '../domains/dns/own-dns.gateway.js';
import type { HostingGateway } from './hosting-gateway.js';
import { HostingPanelService } from './hosting-panel.service.js';
import { ProvisioningError } from './providers/hosting-provider.js';

const ctx = { tenantId: 't1', userId: 'u1' } as TenantContext;

function setup(opts: { account?: Record<string, unknown> | null; providerId?: string; onFastpanel?: boolean; fails?: ProvisioningError; ownNs?: string[]; pointsHere?: boolean } = {}) {
  const account = opts.account === undefined ? { id: 'a1', primaryDomain: 'asha.in', status: 'ACTIVE', panelUsername: 'asha' } : opts.account;
  const overview = vi.fn(async () => {
    if (opts.fails) throw opts.fails;
    return { domain: 'asha.in' };
  });
  const createDatabase = vi.fn(async () => {
    if (opts.fails) throw opts.fails;
    return { database: 'asha_shop', user: { login: 'asha_shop', password: 'secret-Pass-123' } };
  });
  const resetMailboxPassword = vi.fn(async (_id: number, password?: string) => ({ login: 'hi@asha.in', password: password ?? 'Generated-1a' }));
  const ssl = vi.fn(async () => ({ certificate: null, issuing: false, httpsRedirect: false, www: null, dns: { serverIp: '191.215.48.219', domainIps: ['20.192.171.20'], pointsHere: opts.pointsHere ?? false } }));
  const panel = vi.fn(async () => ({ overview, createDatabase, resetMailboxPassword, ssl }));
  const auditCreate = vi.fn(async () => ({}));
  const db = { run: vi.fn(async (_c: unknown, fn: (tx: unknown) => unknown) => fn({ hostingAccount: { findUnique: async () => account }, auditLog: { create: auditCreate } })) };
  const platform = { hostingAccount: { findMany: vi.fn(async () => (opts.onFastpanel === false ? [] : [{ id: 'a1' }])) } };
  const gateway = { provider: { id: opts.providerId ?? 'SERVERS', panel } };
  const svc = new HostingPanelService(db as unknown as TenantPrisma, platform as unknown as PlatformPrisma, gateway as unknown as HostingGateway, { provider: opts.ownNs ? {} : null, nameservers: opts.ownNs ?? [] } as unknown as OwnDnsGateway);
  return { svc, panel, overview, auditCreate, createDatabase, resetMailboxPassword };
}

describe('client-area hosting panel: SSL and our nameservers', () => {
  it('offers our nameservers, and says whether the domain already uses them', async () => {
    const t = setup({ ownNs: ['ns1.cirilinfo.com', 'ns2.cirilinfo.com'] });
    const usesOurs = vi.spyOn(t.svc as unknown as { usesOurs: () => Promise<boolean> }, 'usesOurs');
    usesOurs.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await t.svc.ssl(ctx, 'a1')).nameservers).toEqual({ ours: ['ns1.cirilinfo.com', 'ns2.cirilinfo.com'], usingOurs: false });
    expect((await t.svc.ssl(ctx, 'a1')).nameservers).toEqual({ ours: ['ns1.cirilinfo.com', 'ns2.cirilinfo.com'], usingOurs: true });
    expect(usesOurs).toHaveBeenCalledWith('asha.in', ['ns1.cirilinfo.com', 'ns2.cirilinfo.com']);
  });

  it('with our nameservers switched off, nothing is offered and nothing is looked up', async () => {
    const t = setup();
    const usesOurs = vi.spyOn(t.svc as unknown as { usesOurs: () => Promise<boolean> }, 'usesOurs');
    expect((await t.svc.ssl(ctx, 'a1')).nameservers).toBeNull();
    expect(usesOurs).not.toHaveBeenCalled();
  });
});

describe('client-area hosting panel', () => {
  it("opens the organisation's own active account on its server, as its panel user", async () => {
    const t = setup();
    expect(await t.svc.overview(ctx, 'a1')).toEqual({ domain: 'asha.in' });
    expect(t.panel).toHaveBeenCalledWith({ accountId: 'a1', panelUsername: 'asha', domain: 'asha.in' });
  });

  it("another organisation's account is not found, and an inactive one is refused, without calling the server", async () => {
    const other = setup({ account: null });
    await expect(other.svc.overview(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'HOSTING_NOT_FOUND' } });
    const suspended = setup({ account: { id: 'a1', primaryDomain: 'asha.in', status: 'SUSPENDED', panelUsername: 'asha' } });
    await expect(suspended.svc.overview(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'HOSTING_NOT_ACTIVE' } });
    expect(other.panel).not.toHaveBeenCalled();
    expect(suspended.panel).not.toHaveBeenCalled();
  });

  it('accounts on a panel we cannot drive (cPanel, Plesk) stay in their own panel', async () => {
    const t = setup({ onFastpanel: false });
    await expect(t.svc.overview(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'PANEL_NOT_MANAGED_HERE' } });
    expect(await setup({ providerId: 'CPANEL' }).svc.manageable(['a1'])).toEqual(new Set());
    expect(await setup({ providerId: 'FASTPANEL' }).svc.manageable(['a1', 'a2'])).toEqual(new Set(['a1', 'a2']));
  });

  it("a busy server says try again; a refusal never shows the server's own words for a read", async () => {
    await expect(setup({ fails: new ProvisioningError('timeout', true) }).svc.overview(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'PANEL_UNAVAILABLE' } });
    const e = await setup({ fails: new ProvisioningError('There is no user asha on the FASTPANEL server.', false) }).svc.overview(ctx, 'a1').catch((x: unknown) => x);
    expect(e).toMatchObject({ response: { code: 'PANEL_REFUSED' } });
    expect(JSON.stringify((e as { response: unknown }).response)).not.toContain('FASTPANEL');
  });

  it("passes the customer's own password to the server and keeps it out of the audit log", async () => {
    const t = setup();
    await t.svc.createDatabase(ctx, 'a1', 'shop', {} as never, 'My-own-Pass-1');
    expect(t.createDatabase).toHaveBeenCalledWith('shop', 'My-own-Pass-1');
    await t.svc.resetMailboxPassword(ctx, 'a1', 7, {} as never, 'My-own-Pass-2');
    expect(t.resetMailboxPassword).toHaveBeenCalledWith(7, 'My-own-Pass-2');
    expect(JSON.stringify(t.auditCreate.mock.calls)).not.toContain('My-own-Pass');
  });

  it('a change is recorded in the audit log without its password, and a refusal written for the customer is shown as it is', async () => {
    const t = setup();
    const r = await t.svc.createDatabase(ctx, 'a1', 'shop', { ip: '203.0.113.9', requestId: 'r1' } as never);
    expect(r.user.password).toBe('secret-Pass-123');
    expect(t.auditCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'hosting.database_created', entityId: 'a1', metadata: { database: 'asha_shop' } }) });
    expect(JSON.stringify(t.auditCreate.mock.calls)).not.toContain('secret-Pass-123');

    const told = new ProvisioningError('That name is too long.', false);
    told.forCustomer = true;
    await expect(setup({ fails: told }).svc.createDatabase(ctx, 'a1', 'x', {} as never)).rejects.toMatchObject({ response: { code: 'PANEL_REFUSED', message: 'That name is too long.' } });
    const gone = new ProvisioningError('That database was not found in this hosting account.', false);
    gone.forCustomer = true;
    gone.notFound = true;
    await expect(setup({ fails: gone }).svc.createDatabase(ctx, 'a1', 'x', {} as never)).rejects.toMatchObject({ response: { code: 'PANEL_ITEM_NOT_FOUND' } });
  });
});
