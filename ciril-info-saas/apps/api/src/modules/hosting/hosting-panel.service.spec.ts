import type { PlatformPrisma, TenantPrisma } from '../../database/prisma-clients.js';
import type { TenantContext } from '../auth/auth.types.js';
import type { HostingGateway } from './hosting-gateway.js';
import { HostingPanelService } from './hosting-panel.service.js';
import { ProvisioningError } from './providers/hosting-provider.js';

const ctx = { tenantId: 't1', userId: 'u1' } as TenantContext;

function setup(opts: { account?: Record<string, unknown> | null; providerId?: string; onFastpanel?: boolean; fails?: ProvisioningError } = {}) {
  const account = opts.account === undefined ? { id: 'a1', primaryDomain: 'asha.in', status: 'ACTIVE', panelUsername: 'asha' } : opts.account;
  const overview = vi.fn(async () => {
    if (opts.fails) throw opts.fails;
    return { domain: 'asha.in' };
  });
  const panel = vi.fn(async () => ({ overview }));
  const db = { run: vi.fn(async (_c: unknown, fn: (tx: unknown) => unknown) => fn({ hostingAccount: { findUnique: async () => account } })) };
  const platform = { hostingAccount: { findMany: vi.fn(async () => (opts.onFastpanel === false ? [] : [{ id: 'a1' }])) } };
  const gateway = { provider: { id: opts.providerId ?? 'SERVERS', panel } };
  const svc = new HostingPanelService(db as unknown as TenantPrisma, platform as unknown as PlatformPrisma, gateway as unknown as HostingGateway);
  return { svc, panel, overview };
}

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
});
