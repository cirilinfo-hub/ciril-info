import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PlatformPrisma, TenantPrisma } from '../../database/prisma-clients.js';
import type { TenantContext } from '../auth/auth.types.js';
import { HostingGateway } from './hosting-gateway.js';
import type { CustomerPanel } from './providers/customer-panel.js';
import { ProvisioningError } from './providers/hosting-provider.js';

/**
 * The client-area hosting panel: a customer manages their own hosting account here instead of signing in to the hosting
 * panel. Every call first finds the account through the organisation's own session (so another organisation's account is
 * simply not found), then acts on the server as that account's panel user, so the panel also keeps them inside it.
 */
@Injectable()
export class HostingPanelService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly platform: PlatformPrisma,
    private readonly gateway: HostingGateway,
  ) {}

  /** Which of these accounts can be managed in the client area (their server's panel supports it). */
  async manageable(accountIds: string[]): Promise<Set<string>> {
    if (!accountIds.length || !this.gateway.provider.panel) return new Set();
    if (this.gateway.provider.id === 'FASTPANEL') return new Set(accountIds);
    if (this.gateway.provider.id !== 'SERVERS') return new Set();
    const rows = await this.platform.hostingAccount.findMany({ where: { id: { in: accountIds }, server: { panel: 'FASTPANEL' } }, select: { id: true } });
    return new Set(rows.map((r) => r.id));
  }

  async overview(ctx: TenantContext, id: string) {
    return this.run(ctx, id, (p) => p.overview());
  }

  /**
   * Opens the account's panel and runs one action, turning panel failures into answers a customer can act on. The panel's
   * own words are shown only for changes the customer asked for (`showRefusal`: "that name is taken"); otherwise they may
   * describe our servers, so the customer gets a plain message instead.
   */
  private async run<T>(ctx: TenantContext, id: string, act: (p: CustomerPanel) => Promise<T>, showRefusal = false): Promise<T> {
    const account = await this.db.run(ctx, (tx) => tx.hostingAccount.findUnique({ where: { id }, select: { id: true, primaryDomain: true, status: true, panelUsername: true } }));
    if (!account) throw new NotFoundException({ code: 'HOSTING_NOT_FOUND', message: 'Hosting account not found.' });
    if (account.status !== 'ACTIVE' || !account.panelUsername) {
      throw new ConflictException({ code: 'HOSTING_NOT_ACTIVE', message: account.status === 'SUSPENDED' ? 'This hosting is suspended, so it cannot be managed until it is restored.' : 'This hosting is not set up yet.' });
    }
    if (!(await this.manageable([account.id])).has(account.id)) {
      throw new ConflictException({ code: 'PANEL_NOT_MANAGED_HERE', message: 'This hosting is managed in its own control panel.' });
    }
    try {
      const panel = await this.gateway.provider.panel!({ accountId: account.id, panelUsername: account.panelUsername, domain: account.primaryDomain });
      return await act(panel);
    } catch (e) {
      if (!(e instanceof ProvisioningError)) throw e;
      if (e.retryable) throw new ServiceUnavailableException({ code: 'PANEL_UNAVAILABLE', message: 'Your hosting server could not be reached just now. Please try again in a minute.' });
      throw new ConflictException({ code: 'PANEL_REFUSED', message: showRefusal ? e.message : 'Your hosting server could not do this. Please contact support and we will sort it out.' });
    }
  }
}
