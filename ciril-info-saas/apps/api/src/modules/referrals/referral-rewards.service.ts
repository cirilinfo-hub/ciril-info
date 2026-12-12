import { Injectable, Logger } from '@nestjs/common';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import { AuditService } from '../audit/audit.service.js';
import { fromPaise, toPaise } from '../billing/billing.logic.js';

/** The referrer's share of the referred customer's first paid invoice, before tax. */
export const REWARD_PERCENT = 10;
/** How long that invoice must stand, unrefunded, before the credit is given. */
export const WAIT_DAYS = 30;

/** Turns waiting referrals into credit (or cancels them) once the first paid invoice is old enough. Safe to run repeatedly. */
@Injectable()
export class ReferralRewardsService {
  private readonly log = new Logger('Referrals');

  constructor(
    private readonly db: PlatformPrisma,
    private readonly audit: AuditService,
  ) {}

  async settle(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - WAIT_DAYS * 86_400_000);
    const waiting = await this.db.referral.findMany({
      where: { status: 'PENDING', referrer: { status: 'ACTIVE' }, referred: { invoices: { some: { paidAt: { lte: cutoff } } } } },
      select: { id: true, referrerTenantId: true, referredTenantId: true },
    });
    let earned = 0;
    for (const r of waiting) {
      try {
        if (await this.settleOne(r, cutoff, now)) earned++;
      } catch (e) {
        this.log.error(`referral ${r.id} failed: ${(e as Error).message}`);
      }
    }
    return earned;
  }

  private async settleOne(r: { id: string; referrerTenantId: string; referredTenantId: string }, cutoff: Date, now: Date): Promise<boolean> {
    const first = await this.db.invoice.findFirst({
      where: { tenantId: r.referredTenantId, paidAt: { not: null } },
      orderBy: { paidAt: 'asc' },
      select: {
        id: true, status: true, currency: true, total: true, taxTotal: true, paidAt: true,
        refunds: { where: { status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING', 'SUCCEEDED'] } }, select: { id: true }, take: 1 },
        disputes: { select: { status: true } },
      },
    });
    if (!first || first.paidAt! > cutoff) return false;
    // A chargeback still being argued: decide when it is over.
    if (first.disputes.some((d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW')) return false;

    const paise = Math.floor(((toPaise(first.total.toString()) - toPaise(first.taxTotal.toString())) * REWARD_PERCENT) / 100);
    const refusal =
      first.status === 'REFUNDED' || first.status === 'VOID' || first.refunds.length || first.disputes.some((d) => d.status === 'LOST') ? 'The first payment was refunded.'
      : (await this.samePeople(r.referrerTenantId, r.referredTenantId)) ? 'Both accounts belong to the same people or business.'
      : paise <= 0 ? 'The first invoice earned nothing.'
      : null;

    return this.db.$transaction(async (tx) => {
      const claim = await tx.referral.updateMany({
        where: { id: r.id, status: 'PENDING' },
        data: refusal
          ? { status: 'CANCELLED', invoiceId: first.id, cancelledAt: now, cancelReason: refusal }
          : { status: 'EARNED', invoiceId: first.id, currency: first.currency, creditAmount: fromPaise(paise), earnedAt: now },
      });
      if (!claim.count || refusal) return false;
      const owners = await tx.tenantMembership.findMany({ where: { tenantId: r.referrerTenantId, status: 'ACTIVE', role: { key: 'TENANT_OWNER' } }, select: { userId: true } });
      await tx.notification.createMany({
        data: owners.map((o) => ({ userId: o.userId, tenantId: r.referrerTenantId, type: 'referral.earned', title: 'You earned referral credit', body: `${first.currency} ${fromPaise(paise)} will come off your next payment.`, link: '/referrals' })),
      });
      await this.audit.record({ action: 'referral.earned', tenantId: r.referrerTenantId, entityType: 'referral', entityId: r.id, metadata: { amount: fromPaise(paise), currency: first.currency } }, tx);
      return true;
    });
  }

  /** A referral of yourself: someone belongs to both, or both use the same GSTIN. */
  private async samePeople(a: string, b: string) {
    const shared = await this.db.tenantMembership.count({ where: { tenantId: a, user: { memberships: { some: { tenantId: b } } } } });
    if (shared) return true;
    const accounts = await this.db.customerAccount.findMany({ where: { tenantId: { in: [a, b] }, gstin: { not: null } }, select: { gstin: true } });
    return accounts.length === 2 && accounts[0]!.gstin === accounts[1]!.gstin;
  }
}
