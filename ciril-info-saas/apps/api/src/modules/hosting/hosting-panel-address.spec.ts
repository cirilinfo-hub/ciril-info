import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ProvisioningError } from './providers/hosting-provider.js';
import { HostingService } from './hosting.service.js';

const ctx = { tenantId: 't1', userId: 'u1', roleKey: 'TENANT_OWNER', permissions: new Set() } as never;

function make(account: Record<string, unknown> | null, provider: Record<string, unknown>) {
  const db = { run: vi.fn(async (_c: unknown, fn: (tx: unknown) => unknown) => fn({ hostingAccount: { findUnique: async () => account } })) };
  return new HostingService(db as never, {} as never, { provider } as never, {} as never);
}
const active = { id: 'a1', primaryDomain: 'example.com', status: 'ACTIVE', panelUsername: 'u_example' };
const fastpanel = { panelAddress: vi.fn(async () => ({ url: 'https://panel.test:8888/', username: 'u_example' })), resetPanelLogin: vi.fn() };

describe('HostingService.panelAddress', () => {
  it('gives the address and username without setting a password', async () => {
    const svc = make(active, fastpanel);
    await expect(svc.panelAddress(ctx, 'a1')).resolves.toEqual({ url: 'https://panel.test:8888/', username: 'u_example', canReset: true });
    expect(fastpanel.resetPanelLogin).not.toHaveBeenCalled();
  });
  it('is refused for a missing account, a suspended one, and one not set up', async () => {
    await expect(make(null, fastpanel).panelAddress(ctx, 'x')).rejects.toMatchObject({ response: { code: 'HOSTING_NOT_FOUND' } });
    await expect(make({ ...active, status: 'SUSPENDED' }, fastpanel).panelAddress(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'HOSTING_NOT_ACTIVE' } });
    await expect(make({ ...active, panelUsername: null }, fastpanel).panelAddress(ctx, 'a1')).rejects.toBeInstanceOf(ConflictException);
  });
  it('tells the customer their login was emailed when the panel does that', async () => {
    await expect(make(active, {}).panelAddress(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'PANEL_LOGIN_BY_EMAIL' } });
    const emails = { panelAddress: vi.fn(async () => { throw new ProvisioningError('This server’s panel emails customers their own login, so it cannot be shown here.', false); }), resetPanelLogin: vi.fn() };
    await expect(make(active, emails).panelAddress(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'PANEL_LOGIN_BY_EMAIL' } });
  });
  it('says the panel is unreachable on other failures', async () => {
    const down = { panelAddress: vi.fn(async () => { throw new ProvisioningError('timeout', true); }), resetPanelLogin: vi.fn() };
    await expect(make(active, down).panelAddress(ctx, 'a1')).rejects.toMatchObject({ response: { code: 'PANEL_UNAVAILABLE' } });
  });
});
