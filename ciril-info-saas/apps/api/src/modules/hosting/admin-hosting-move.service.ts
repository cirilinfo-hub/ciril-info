import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PlatformPrisma, type Tx } from '../../database/prisma-clients.js';
import type { HostingAccountStatus } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import { HostingGateway } from './hosting-gateway.js';
import { diskMb } from './hosting-jobs.service.js';
import { panelUsername } from './hosting-rules.js';
import { ProvisioningError } from './providers/hosting-provider.js';
import { providerForServer } from './providers/servers-hosting.provider.js';

/** Accounts that take up room on a server. */
const LIVE_ACCOUNTS: HostingAccountStatus[] = ['PENDING', 'PROVISIONING', 'ACTIVE', 'SUSPENDED'];
const UNFINISHED = ['CREATING', 'COPYING'] as const;

const serverSelect = { id: true, name: true, hostname: true, ipAddress: true, panel: true, port: true, username: true, tls: true, credentialsEnc: true, updatedAt: true, status: true, maxAccounts: true } as const;
const accountSelect = {
  id: true, tenantId: true, primaryDomain: true, status: true, panelUsername: true, serverId: true, planId: true,
  plan: { select: { panelPackage: true, limits: true, hostingPanel: true } },
  tenant: { select: { customerAccount: { select: { billingEmail: true } } } },
} as const;

/**
 * Moves a hosting account to another server. The app makes the account on the new server, staff copy the files,
 * databases and mail, and confirming switches the account over and suspends the old one. Until then the old account
 * stays in charge, and the move can be cancelled.
 */
@Injectable()
export class AdminHostingMoveService {
  private readonly log = new Logger(AdminHostingMoveService.name);

  constructor(
    private readonly db: PlatformPrisma,
    private readonly gateway: HostingGateway,
    private readonly audit: AuditService,
  ) {}

  async start(user: AuthUser, accountId: string, serverId: string, meta: RequestMeta) {
    if (this.gateway.provider.id !== 'SERVERS') {
      throw new ConflictException({ code: 'MOVE_NOT_AVAILABLE', message: 'Moving accounts needs hosting to run over the servers listed in Admin > Hosting servers.' });
    }
    const id = randomUUID();
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM hosting_accounts WHERE id = ${accountId}::uuid FOR UPDATE`;
      const account = await tx.hostingAccount.findUnique({ where: { id: accountId }, select: accountSelect });
      if (!account) throw new NotFoundException({ code: 'HOSTING_NOT_FOUND', message: 'Hosting account not found.' });
      if (account.status !== 'ACTIVE' || !account.serverId || !account.panelUsername) throw new ConflictException({ code: 'NOT_MOVABLE', message: 'Only an active account on a listed server can be moved.' });
      if (await tx.hostingMove.count({ where: { hostingAccountId: accountId, status: { in: [...UNFINISHED] } } })) {
        throw new ConflictException({ code: 'MOVE_IN_PROGRESS', message: 'This account is already being moved. Confirm or cancel that move first.' });
      }
      await this.idle(tx, accountId);

      const target = await tx.hostingServer.findUnique({ where: { id: serverId }, select: serverSelect });
      if (!target) throw new NotFoundException({ code: 'SERVER_NOT_FOUND', message: 'Server not found.' });
      if (target.id === account.serverId) throw new ConflictException({ code: 'SAME_SERVER', message: 'The account is already on this server.' });
      if (target.status !== 'ACTIVE' || !target.credentialsEnc) throw new ConflictException({ code: 'SERVER_NOT_AVAILABLE', message: `${target.name} is not in service. It has to be active, with API credentials saved.` });
      if (account.plan.hostingPanel && account.plan.hostingPanel !== target.panel) throw new ConflictException({ code: 'WRONG_PANEL', message: `This plan needs a ${account.plan.hostingPanel} server.` });
      const used = (await tx.hostingAccount.count({ where: { serverId: target.id, status: { in: LIVE_ACCOUNTS } } })) + (await tx.hostingMove.count({ where: { toServerId: target.id, status: { in: [...UNFINISHED] } } }));
      if (used >= target.maxAccounts) throw new ConflictException({ code: 'SERVER_FULL', message: `${target.name} is full. Raise its account limit or pick another server.` });

      await tx.hostingMove.create({
        data: {
          id, tenantId: account.tenantId, hostingAccountId: accountId, fromServerId: account.serverId, toServerId: target.id, planId: account.planId,
          oldUsername: account.panelUsername, newUsername: panelUsername(account.primaryDomain, `${accountId}:${id}`), createdById: user.id,
        },
      });
      await this.audit.record({ action: 'hosting.move_started', actorId: user.id, tenantId: account.tenantId, entityType: 'hosting_account', entityId: accountId, metadata: { to: target.name }, meta }, tx);
    });
    await this.create(id);
  }

  /** Tries the creation on the new server again. */
  async retry(accountId: string) {
    const move = await this.unfinished(accountId);
    if (move.status !== 'CREATING') throw new ConflictException({ code: 'ALREADY_CREATED', message: 'The account on the new server already exists.' });
    await this.create(move.id);
  }

  async confirm(user: AuthUser, accountId: string, meta: RequestMeta) {
    const move = await this.unfinished(accountId);
    if (move.status !== 'COPYING') throw new ConflictException({ code: 'MOVE_NOT_READY', message: 'The account on the new server has not been created yet.' });
    const account = await this.db.hostingAccount.findUniqueOrThrow({ where: { id: accountId }, select: accountSelect });
    this.unchanged(account, move.fromServerId);
    const to = providerForServer(move.toServer, this.gateway.box);
    const who = { accountId, domain: account.primaryDomain };

    // The plan may have changed while the data was being copied: the new account has to match before it takes over.
    if (account.planId !== move.planId && account.plan.panelPackage) {
      try {
        await to.changePackage({ ...who, panelUsername: move.newUsername, packageName: account.plan.panelPackage, diskQuotaMb: diskMb(account.plan.limits) });
      } catch (e) {
        if (!(e instanceof ProvisioningError)) throw e;
        throw new ConflictException({ code: 'PACKAGE_CHANGE_FAILED', message: `The new account could not be put on the current plan: ${e.message}` });
      }
    }

    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM hosting_accounts WHERE id = ${accountId}::uuid FOR UPDATE`;
      this.unchanged(await tx.hostingAccount.findUniqueOrThrow({ where: { id: accountId }, select: accountSelect }), move.fromServerId);
      await this.idle(tx, accountId);
      const claimed = await tx.hostingMove.updateMany({ where: { id: move.id, status: 'COPYING' }, data: { status: 'COMPLETED', finishedAt: new Date(), errorMessage: null } });
      if (!claimed.count) throw new ConflictException({ code: 'NO_MOVE', message: 'This move has already been finished or cancelled.' });
      await tx.hostingAccount.update({ where: { id: accountId }, data: { serverId: move.toServerId, panelUsername: move.newUsername } });
      await this.audit.record({ action: 'hosting.move_confirmed', actorId: user.id, tenantId: account.tenantId, entityType: 'hosting_account', entityId: accountId, metadata: { from: move.fromServer.name, to: move.toServer.name }, meta }, tx);
    });

    // The switch stands even when the old server cannot be reached: that is often why an account is moved.
    try {
      await providerForServer(move.fromServer, this.gateway.box).suspend({ ...who, panelUsername: move.oldUsername, reason: `moved to ${move.toServer.name}` });
    } catch (e) {
      if (!(e instanceof ProvisioningError)) throw e;
      await this.note(move.id, `Moved, but the old account could not be suspended: ${e.message} Suspend ${move.oldUsername} on ${move.fromServer.name} by hand.`);
    }
    await this.tellOwners(account.tenantId, account.primaryDomain);
  }

  async cancel(user: AuthUser, accountId: string, meta: RequestMeta) {
    const move = await this.unfinished(accountId);
    const account = await this.db.hostingAccount.findUniqueOrThrow({ where: { id: accountId }, select: { primaryDomain: true, tenantId: true } });
    const claimed = await this.db.hostingMove.updateMany({ where: { id: move.id, status: move.status }, data: { status: 'CANCELLED', finishedAt: new Date(), errorMessage: null } });
    if (!claimed.count) throw new ConflictException({ code: 'NO_MOVE', message: 'This move has just changed. Look again.' });
    await this.audit.record({ action: 'hosting.move_cancelled', actorId: user.id, tenantId: account.tenantId, entityType: 'hosting_account', entityId: accountId, metadata: { to: move.toServer.name }, meta });

    // Only what we know we made is removed. A creation that failed may have run into something already there.
    if (move.status !== 'COPYING') return this.note(move.id, `If anything for ${account.primaryDomain} was left on ${move.toServer.name}, check and remove it by hand.`);
    await this.remove(move, account.primaryDomain);
  }

  /** Makes the account on the new server, and records how it went on the move. */
  private async create(moveId: string) {
    const move = await this.db.hostingMove.update({ where: { id: moveId }, data: { attempts: { increment: 1 }, errorMessage: null }, include: { toServer: { select: serverSelect } } });
    const account = await this.db.hostingAccount.findUniqueOrThrow({ where: { id: move.hostingAccountId }, select: accountSelect });
    try {
      await providerForServer(move.toServer, this.gateway.box).createAccount({
        accountId: account.id, domain: account.primaryDomain, username: move.newUsername, packageName: account.plan.panelPackage, diskQuotaMb: diskMb(account.plan.limits),
        contactEmail: account.tenant.customerAccount?.billingEmail ?? 'unknown@example.invalid', idempotencyKey: `move:${move.id}`, attempt: move.attempts,
      });
    } catch (e) {
      if (!(e instanceof ProvisioningError)) throw e;
      await this.note(move.id, e.message);
      return;
    }
    const done = await this.db.hostingMove.updateMany({ where: { id: move.id, status: 'CREATING' }, data: { status: 'COPYING', planId: account.planId } });
    // Cancelled while the panel was still working: take the new account away again.
    if (!done.count && (await this.db.hostingMove.count({ where: { id: move.id, status: 'CANCELLED' } }))) await this.remove(move, account.primaryDomain);
  }

  private async remove(move: { id: string; hostingAccountId: string; newUsername: string; toServer: Parameters<typeof providerForServer>[0] }, domain: string) {
    try {
      await providerForServer(move.toServer, this.gateway.box).terminate({ accountId: move.hostingAccountId, domain, panelUsername: move.newUsername });
    } catch (e) {
      if (!(e instanceof ProvisioningError)) throw e;
      await this.note(move.id, `The new account could not be removed: ${e.message} Remove ${move.newUsername} from ${move.toServer.name} by hand.`);
    }
  }

  private async unfinished(accountId: string) {
    const move = await this.db.hostingMove.findFirst({ where: { hostingAccountId: accountId, status: { in: [...UNFINISHED] } }, include: { fromServer: { select: serverSelect }, toServer: { select: serverSelect } } });
    if (!move) throw new ConflictException({ code: 'NO_MOVE', message: 'This account is not being moved.' });
    return move;
  }

  private unchanged(account: { status: string; serverId: string | null }, fromServerId: string) {
    if (account.status !== 'ACTIVE' || account.serverId !== fromServerId) {
      throw new ConflictException({ code: 'ACCOUNT_CHANGED', message: 'The account is no longer active where it was. Restore it first, or cancel the move.' });
    }
  }

  /** Nothing else may be half-way done on the account. */
  private async idle(tx: Tx, accountId: string) {
    if (await tx.provisioningJob.count({ where: { hostingAccountId: accountId, status: { in: ['QUEUED', 'RUNNING', 'AWAITING_STAFF'] } } })) {
      throw new ConflictException({ code: 'ACCOUNT_BUSY', message: 'Other work is still waiting on this account. Try again when it is done.' });
    }
  }

  private async note(moveId: string, message: string) {
    await this.db.hostingMove.update({ where: { id: moveId }, data: { errorMessage: message.slice(0, 500) } });
  }

  private async tellOwners(tenantId: string, domain: string) {
    try {
      const owners = await this.db.tenantMembership.findMany({ where: { tenantId, status: 'ACTIVE', role: { key: 'TENANT_OWNER' } }, select: { userId: true } });
      if (owners.length) {
        await this.db.notification.createMany({
          data: owners.map((o) => ({ userId: o.userId, tenantId, type: 'hosting.moved', title: `${domain} has moved to a new server`, body: 'If you sign in to the hosting control panel directly, your login has changed. Open Hosting to get the new one.', link: '/hosting' })),
        });
      }
    } catch (e) {
      this.log.error(`could not notify owners of ${tenantId}: ${(e as Error).message}`);
    }
  }
}
