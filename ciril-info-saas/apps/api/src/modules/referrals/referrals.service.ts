import { randomInt } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { page, skipTake } from '../../common/http/pagination.js';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, RequestMeta, TenantContext } from '../auth/auth.types.js';
import { fromPaise } from '../billing/billing.logic.js';
import { creditBalances } from '../billing/credit.js';
import { REWARD_PERCENT, WAIT_DAYS } from './referral-rewards.service.js';
import type { ReferralListQuery } from './referrals.dto.js';

/** No letters or digits that are easily mistaken for one another. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

@Injectable()
export class ReferralsService {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private async code(tenantId: string): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const t = await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { referralCode: true } });
      if (t.referralCode) return t.referralCode;
      try {
        // Only fills an empty code, so two first visits at once end up with the same one.
        await this.db.tenant.updateMany({ where: { id: tenantId, referralCode: null }, data: { referralCode: newCode() } });
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;
      }
    }
    throw new ConflictException({ code: 'TRY_AGAIN', message: 'Please try again.' });
  }

  /** The organisation's own link, credit and referrals. Who signed up is not shown: that is their business. */
  async mine(ctx: TenantContext) {
    const code = await this.code(ctx.tenantId);
    const [balances, rows] = await Promise.all([
      creditBalances(this.db, ctx.tenantId),
      this.db.referral.findMany({ where: { referrerTenantId: ctx.tenantId }, orderBy: { createdAt: 'desc' }, take: 100, select: { status: true, creditAmount: true, currency: true, createdAt: true, earnedAt: true } }),
    ]);
    const portal = this.config.getOrThrow<string>('CUSTOMER_PORTAL_URL').replace(/\/$/, '');
    return {
      code,
      link: `${portal}/register?ref=${code}`,
      percent: REWARD_PERCENT,
      waitDays: WAIT_DAYS,
      credit: balances.map((b) => ({ currency: b.currency, earned: fromPaise(b.earned), used: fromPaise(b.used), available: fromPaise(b.available) })),
      referrals: rows.map((r) => ({ ...r, creditAmount: r.creditAmount?.toFixed(2) ?? null })),
    };
  }

  async list(q: ReferralListQuery) {
    const where: Prisma.ReferralWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ referrer: { name: { contains: q.search, mode: 'insensitive' } } }, { referred: { name: { contains: q.search, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.referral.findMany({
        where, orderBy: { createdAt: 'desc' }, ...skipTake(q),
        select: { id: true, status: true, creditAmount: true, currency: true, createdAt: true, earnedAt: true, cancelReason: true, referrer: { select: { id: true, name: true } }, referred: { select: { id: true, name: true } } },
      }),
      this.db.referral.count({ where }),
    ]);
    return page(rows.map((r) => ({ ...r, creditAmount: r.creditAmount?.toFixed(2) ?? null })), total, q);
  }

  async cancel(user: AuthUser, id: string, reason: string, meta: RequestMeta) {
    const row = await this.db.referral.findUnique({ where: { id }, select: { referrerTenantId: true, status: true } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Referral not found.' });
    const done = await this.db.referral.updateMany({ where: { id, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    if (!done.count) throw new ConflictException({ code: 'ALREADY_CANCELLED', message: 'This referral is already cancelled.' });
    await this.audit.record({ action: 'referral.cancel', actorId: user.id, tenantId: row.referrerTenantId, entityType: 'referral', entityId: id, metadata: { reason, was: row.status }, meta });
    return { id, status: 'CANCELLED' as const };
  }
}
