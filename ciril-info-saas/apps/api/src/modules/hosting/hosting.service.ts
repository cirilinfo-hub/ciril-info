import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PlatformPrisma, TenantPrisma } from '../../database/prisma-clients.js';
import { HostingGateway } from './hosting-gateway.js';
import { HostingPanelService } from './hosting-panel.service.js';
import type { RequestMeta, TenantContext } from '../auth/auth.types.js';
import { HOSTING_PRODUCT_TYPES, normaliseDomain } from './hosting-rules.js';
import type { SetUpHostingDto } from './hosting.dto.js';
import { type PanelLogin, ProvisioningError } from './providers/hosting-provider.js';

const accountSelect = {
  id: true, primaryDomain: true, status: true, provisionedAt: true, suspendedAt: true, suspendReason: true, createdAt: true, subscriptionId: true,
  plan: { select: { id: true, name: true } },
} as const;

/** Customer-portal hosting: see your accounts and set up the ones you have paid for. Server details never reach the browser; only the customer's own panel login does, on request (panelLogin). */
@Injectable()
export class HostingService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly platform: PlatformPrisma,
    private readonly gateway: HostingGateway,
    private readonly panel: HostingPanelService,
  ) {}

  /** The organisation's hosting accounts, and the paid hosting services still waiting for a domain. */
  async list(ctx: TenantContext) {
    const r = await this.db.run(ctx, async (tx) => {
      const accounts = await tx.hostingAccount.findMany({ select: accountSelect, orderBy: { createdAt: 'desc' } });
      const waiting = await tx.subscription.findMany({
        where: {
          status: 'ACTIVE',
          items: { some: { plan: { product: { type: { in: [...HOSTING_PRODUCT_TYPES] } } } } },
          hostingAccounts: { none: { status: { notIn: ['CANCELLED', 'TERMINATED'] } } },
        },
        select: { id: true, createdAt: true, items: { select: { description: true }, take: 1 } },
        orderBy: { createdAt: 'desc' },
      });
      return { manualSetup: this.gateway.mode === 'manual', accounts, awaitingSetup: waiting.map((s) => ({ subscriptionId: s.id, description: s.items[0]?.description ?? 'Hosting plan', paidOn: s.createdAt })) };
    });
    // manageable: the account can be run from the client area (its server's panel supports it).
    const manageable = await this.panel.manageable(r.accounts.map((a) => a.id));
    return { ...r, accounts: r.accounts.map((a) => ({ ...a, manageable: manageable.has(a.id) })) };
  }

  async get(ctx: TenantContext, id: string) {
    const a = await this.db.run(ctx, (tx) => tx.hostingAccount.findUnique({ where: { id }, select: accountSelect }));
    if (!a) throw new NotFoundException({ code: 'HOSTING_NOT_FOUND', message: 'Hosting account not found.' });
    return { ...a, manageable: (await this.panel.manageable([a.id])).has(a.id) };
  }

  /**
   * A new password for the account's control panel login (the customer's own, or a random one), returned once. Only for panels that do not email customers their login
   * (FASTPANEL); the old password stops working. The password is never stored or logged here.
   */
  /** Where to sign in to the control panel, and as whom. Changes nothing: no password is set or shown. */
  async panelAddress(ctx: TenantContext, id: string): Promise<{ url: string; username: string; canReset: boolean }> {
    const account = await this.db.run(ctx, (tx) => tx.hostingAccount.findUnique({ where: { id }, select: { id: true, primaryDomain: true, status: true, panelUsername: true } }));
    if (!account) throw new NotFoundException({ code: 'HOSTING_NOT_FOUND', message: 'Hosting account not found.' });
    if (account.status !== 'ACTIVE' || !account.panelUsername) {
      throw new ConflictException({ code: 'HOSTING_NOT_ACTIVE', message: account.status === 'SUSPENDED' ? 'This hosting is suspended, so its control panel cannot be opened.' : 'This hosting is not set up yet.' });
    }
    const provider = this.gateway.provider;
    if (!provider.panelAddress || !provider.resetPanelLogin) {
      throw new ConflictException({ code: 'PANEL_LOGIN_BY_EMAIL', message: 'Your control panel login was emailed to you when your hosting was set up. Use “Forgot password” on the panel if you need a new one.' });
    }
    try {
      const where = await provider.panelAddress({ accountId: account.id, panelUsername: account.panelUsername, domain: account.primaryDomain });
      return { ...where, canReset: true };
    } catch (e) {
      if (!(e instanceof ProvisioningError)) throw e;
      if (e.message.includes('emails customers')) throw new ConflictException({ code: 'PANEL_LOGIN_BY_EMAIL', message: 'Your control panel login was emailed to you when your hosting was set up.' });
      throw new ServiceUnavailableException({ code: 'PANEL_UNAVAILABLE', message: 'The control panel could not be reached just now. Please try again in a few minutes, or contact support.' });
    }
  }

  async panelLogin(ctx: TenantContext, id: string, meta: RequestMeta, password?: string): Promise<PanelLogin> {
    const account = await this.db.run(ctx, (tx) => tx.hostingAccount.findUnique({ where: { id }, select: { id: true, primaryDomain: true, status: true, panelUsername: true } }));
    if (!account) throw new NotFoundException({ code: 'HOSTING_NOT_FOUND', message: 'Hosting account not found.' });
    if (account.status !== 'ACTIVE' || !account.panelUsername) {
      throw new ConflictException({ code: 'HOSTING_NOT_ACTIVE', message: account.status === 'SUSPENDED' ? 'This hosting is suspended, so its control panel cannot be opened.' : 'This hosting is not set up yet.' });
    }
    const provider = this.gateway.provider;
    if (!provider.resetPanelLogin) {
      throw new ConflictException({ code: 'PANEL_LOGIN_BY_EMAIL', message: 'Your control panel login was emailed to you when your hosting was set up. Use “Forgot password” on the panel if you need a new one.' });
    }
    let login: PanelLogin;
    try {
      login = await provider.resetPanelLogin({ accountId: account.id, panelUsername: account.panelUsername, domain: account.primaryDomain, password });
    } catch (e) {
      if (!(e instanceof ProvisioningError)) throw e;
      if (e.message.includes('emails customers')) throw new ConflictException({ code: 'PANEL_LOGIN_BY_EMAIL', message: 'Your control panel login was emailed to you when your hosting was set up.' });
      if (password && !e.retryable) throw new ConflictException({ code: 'PANEL_REFUSED', message: 'The control panel did not accept that password. Try a different one.' });
      throw new ServiceUnavailableException({ code: 'PANEL_UNAVAILABLE', message: 'The control panel could not be reached just now. Please try again in a few minutes, or contact support.' });
    }
    await this.db.run(ctx, (tx) =>
      tx.auditLog.create({
        data: { action: 'hosting.panel_login_reset', actorId: ctx.userId, tenantId: ctx.tenantId, entityType: 'hosting_account', entityId: account.id, metadata: { domain: account.primaryDomain }, ipAddress: meta.ip ?? null, requestId: meta.requestId },
      }),
    );
    return login;
  }

  /** Creates the account record and queues its set-up. The worker does the rest, so this answers straight away. */
  async setUp(ctx: TenantContext, dto: SetUpHostingDto, meta: RequestMeta) {
    const domain = normaliseDomain(dto.domain);
    if (!domain) throw new BadRequestException({ code: 'INVALID_DOMAIN', message: 'Enter a domain name such as example.com.' });

    // Another organisation's accounts are invisible to this session, so the "already hosted" check uses the platform role.
    const taken = await this.platform.hostingAccount.findFirst({ where: { primaryDomain: domain, status: { notIn: ['CANCELLED', 'TERMINATED', 'FAILED'] } }, select: { id: true } });
    if (taken) throw new ConflictException({ code: 'DOMAIN_IN_USE', message: 'This domain is already hosted with us. If it is yours, contact support.' });

    try {
      return await this.db.run(ctx, async (tx) => {
        const sub = await tx.subscription.findUnique({
          where: { id: dto.subscriptionId },
          select: { id: true, status: true, items: { select: { planId: true, plan: { select: { product: { select: { type: true } } } } }, take: 1 }, hostingAccounts: { where: { status: { notIn: ['CANCELLED', 'TERMINATED'] } }, select: { id: true } } },
        });
        if (!sub) throw new NotFoundException({ code: 'SUBSCRIPTION_NOT_FOUND', message: 'Service not found.' });
        const item = sub.items[0];
        const planId = item?.planId;
        if (!item?.plan || !planId || !HOSTING_PRODUCT_TYPES.includes(item.plan.product.type)) throw new ConflictException({ code: 'NOT_HOSTING', message: 'This service does not include hosting.' });
        if (sub.status !== 'ACTIVE') throw new ConflictException({ code: 'NOT_ACTIVE', message: 'This service has to be paid and active before hosting can be set up.' });
        if (sub.hostingAccounts.length) throw new ConflictException({ code: 'ALREADY_SET_UP', message: 'Hosting is already set up for this service.' });

        const account = await tx.hostingAccount.create({
          data: { tenantId: ctx.tenantId, subscriptionId: sub.id, planId, primaryDomain: domain, status: 'PENDING' },
          select: accountSelect,
        });
        // One create-job per account, ever: a double click or a retry cannot make a second.
        await tx.provisioningJob.create({ data: { tenantId: ctx.tenantId, hostingAccountId: account.id, action: 'CREATE', idempotencyKey: `create:${account.id}` } });
        await tx.auditLog.create({
          data: { action: 'hosting.setup', actorId: ctx.userId, tenantId: ctx.tenantId, entityType: 'hosting_account', entityId: account.id, metadata: { domain }, ipAddress: meta.ip ?? null, requestId: meta.requestId },
        });
        return account;
      });
    } catch (e) {
      // The database also refuses two live accounts for one domain, which settles a race between two customers.
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'DOMAIN_IN_USE', message: 'This domain is already hosted with us. If it is yours, contact support.' });
      throw e;
    }
  }
}
