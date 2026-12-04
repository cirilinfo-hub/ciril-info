import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PlatformPrisma, TenantPrisma } from '../../database/prisma-clients.js';
import type { RequestMeta, TenantContext } from '../auth/auth.types.js';
import { HostingGateway } from './hosting-gateway.js';
import type { CustomerPanel, MailboxChange } from './providers/customer-panel.js';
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

  // ─── Databases: new passwords are made here and shown once; they are never stored or logged. ───

  databases(ctx: TenantContext, id: string) {
    return this.run(ctx, id, (p) => p.databases());
  }
  async createDatabase(ctx: TenantContext, id: string, name: string, meta: RequestMeta) {
    const r = await this.run(ctx, id, (p) => p.createDatabase(name), true);
    await this.audit(ctx, id, 'hosting.database_created', { database: r.database }, meta);
    return r;
  }
  async addDatabaseUser(ctx: TenantContext, id: string, databaseId: number, name: string, meta: RequestMeta) {
    const r = await this.run(ctx, id, (p) => p.addDatabaseUser(databaseId, name), true);
    await this.audit(ctx, id, 'hosting.database_user_created', { databaseId, login: r.login }, meta);
    return r;
  }
  async resetDatabaseUserPassword(ctx: TenantContext, id: string, userId: number, meta: RequestMeta) {
    const r = await this.run(ctx, id, (p) => p.resetDatabaseUserPassword(userId), true);
    await this.audit(ctx, id, 'hosting.database_password_reset', { login: r.login }, meta);
    return r;
  }
  async deleteDatabase(ctx: TenantContext, id: string, databaseId: number, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.deleteDatabase(databaseId), true);
    await this.audit(ctx, id, 'hosting.database_deleted', { databaseId }, meta);
  }
  async deleteDatabaseUser(ctx: TenantContext, id: string, userId: number, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.deleteDatabaseUser(userId), true);
    await this.audit(ctx, id, 'hosting.database_user_deleted', { userId }, meta);
  }

  // ─── SSL ───

  ssl(ctx: TenantContext, id: string) {
    return this.run(ctx, id, (p) => p.ssl());
  }
  async issueCertificate(ctx: TenantContext, id: string, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.issueCertificate(), true);
    await this.audit(ctx, id, 'hosting.certificate_requested', {}, meta);
  }
  async setHttpsRedirect(ctx: TenantContext, id: string, enabled: boolean, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.setHttpsRedirect(enabled), true);
    await this.audit(ctx, id, 'hosting.https_redirect', { enabled }, meta);
  }

  // ─── Email ───

  email(ctx: TenantContext, id: string) {
    return this.run(ctx, id, (p) => p.email());
  }
  async enableEmail(ctx: TenantContext, id: string, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.enableEmail(), true);
    await this.audit(ctx, id, 'hosting.email_enabled', {}, meta);
  }
  async createMailbox(ctx: TenantContext, id: string, login: string, quotaMb: number, meta: RequestMeta) {
    const r = await this.run(ctx, id, (p) => p.createMailbox(login, quotaMb), true);
    await this.audit(ctx, id, 'hosting.mailbox_created', { address: r.login, quotaMb }, meta);
    return r;
  }
  async resetMailboxPassword(ctx: TenantContext, id: string, mailboxId: number, meta: RequestMeta) {
    const r = await this.run(ctx, id, (p) => p.resetMailboxPassword(mailboxId), true);
    await this.audit(ctx, id, 'hosting.mailbox_password_reset', { address: r.login }, meta);
    return r;
  }
  async updateMailbox(ctx: TenantContext, id: string, mailboxId: number, change: MailboxChange, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.updateMailbox(mailboxId, change), true);
    await this.audit(ctx, id, 'hosting.mailbox_updated', { mailboxId, ...change }, meta);
  }
  async deleteMailbox(ctx: TenantContext, id: string, mailboxId: number, meta: RequestMeta) {
    await this.run(ctx, id, (p) => p.deleteMailbox(mailboxId), true);
    await this.audit(ctx, id, 'hosting.mailbox_deleted', { mailboxId }, meta);
  }

  private audit(ctx: TenantContext, accountId: string, action: string, metadata: Record<string, unknown>, meta: RequestMeta) {
    return this.db.run(ctx, (tx) =>
      tx.auditLog.create({ data: { action, actorId: ctx.userId, tenantId: ctx.tenantId, entityType: 'hosting_account', entityId: accountId, metadata: metadata as object, ipAddress: meta.ip ?? null, requestId: meta.requestId } }),
    );
  }

  /**
   * Opens the account's panel and runs one action, turning panel failures into answers a customer can act on. Messages we
   * wrote for the customer are always shown; the panel's own words only for changes the customer asked for (`showRefusal`:
   * "that name is taken"), since otherwise they may describe our servers.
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
      if (e.forCustomer && e.notFound) throw new NotFoundException({ code: 'PANEL_ITEM_NOT_FOUND', message: e.message });
      throw new ConflictException({ code: 'PANEL_REFUSED', message: e.forCustomer || showRefusal ? e.message : 'Your hosting server could not do this. Please contact support and we will sort it out.' });
    }
  }
}
