import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PlatformPrisma, TenantPrisma } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { page, skipTake, type ListQueryDto } from '../../common/http/pagination.js';
import type { RequestMeta, TenantContext } from '../auth/auth.types.js';
import { nextInvoiceNumber } from '../billing/numbering.js';
import { buyerSnapshot, readSeller } from '../billing/seller.js';
import { StaffNotifier } from '../notifications/staff-notifier.service.js';
import { tenantTax } from './admin-quotes.service.js';
import { taxSnapshot } from '../billing/tax.js';
import { type RecurringCycle, invoiceDescription, quoteProblem, quoteTotals, toQuoteLines } from './quotes.logic.js';

const DUE_DAYS = 7;

const customerSelect = {
  id: true, number: true, title: true, notes: true, status: true, currency: true, billingCycle: true, validUntil: true, sentAt: true, decidedAt: true, declineReason: true,
  items: { orderBy: { position: 'asc' }, select: { id: true, description: true, sacCode: true, quantity: true, unitPrice: true, recurring: true } },
  invoice: { select: { id: true, number: true, status: true, total: true } },
} satisfies Prisma.QuoteSelect;

/**
 * The client area's quotes: read them, accept (which issues the invoice to pay) or decline. Drafts are never shown.
 * Everything runs under the organisation's row-level security.
 */
@Injectable()
export class QuotesService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly platform: PlatformPrisma,
    private readonly staff: StaffNotifier,
  ) {}

  list(ctx: TenantContext, q: ListQueryDto) {
    return this.db.run(ctx, async (tx) => {
      const where: Prisma.QuoteWhereInput = { status: { not: 'DRAFT' }, sentAt: { not: null } };
      const tax = await tenantTax(tx, ctx.tenantId);
      const [rows, total] = await Promise.all([
        tx.quote.findMany({ where, orderBy: { sentAt: 'desc' }, ...skipTake(q), select: customerSelect }),
        tx.quote.count({ where }),
      ]);
      return page(rows.map(({ items, notes: _n, ...r }) => {
        const t = quoteTotals(toQuoteLines(items), tax.percent);
        return { ...r, total: t.first.total, recurringTotal: t.recurring?.total ?? null };
      }), total, q);
    });
  }

  get(ctx: TenantContext, id: string) {
    return this.db.run(ctx, async (tx) => {
      const q = await tx.quote.findFirst({ where: { id, status: { not: 'DRAFT' }, sentAt: { not: null } }, select: customerSelect });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      const tax = await tenantTax(tx, ctx.tenantId);
      const t = quoteTotals(toQuoteLines(q.items), tax.percent);
      return { ...q, taxName: tax.name, exportSale: tax.export, totals: { first: t.first, recurring: t.recurring } };
    });
  }

  /**
   * Accepting issues an ordinary GST invoice for every line (the recurring ones for their first period), due in 7 days.
   * Recurring lines also start a subscription, which becomes active when the invoice is paid and renews them every
   * billing period like any other service. The quote is locked first, so a double click cannot issue two invoices.
   */
  async accept(ctx: TenantContext, id: string, meta: RequestMeta) {
    const seller = await readSeller(this.platform);
    const r = await this.db.run(ctx, async (tx) => {
      await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await tx.quote.findFirst({ where: { id, sentAt: { not: null } }, include: { items: { orderBy: { position: 'asc' } } } });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      if (q.status !== 'SENT') throw notOpen(q.status);
      const now = new Date();
      if (q.validUntil < now) throw new ConflictException({ code: 'QUOTE_EXPIRED', message: 'This quote has expired. Ask us for a new one.' });

      const account = await tx.customerAccount.findUnique({ where: { tenantId: ctx.tenantId } });
      if (!account) throw new ConflictException({ code: 'NO_BILLING_PROFILE', message: 'Complete your billing details before accepting.' });
      const address = await tx.customerAddress.findFirst({ where: { tenantId: ctx.tenantId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
      // A tax invoice needs the buyer's address (place of supply), as for any order.
      if (!address) throw new ConflictException({ code: 'NO_BILLING_ADDRESS', message: 'Add a billing address in Organisation settings before accepting.' });
      // Everything a customer pays is in their account's currency.
      if (q.currency !== account.currency) throw new ConflictException({ code: 'QUOTE_CURRENCY', message: `This quote is in ${q.currency}, but your account is billed in ${account.currency}. Ask us for a new quote.` });

      const lines = toQuoteLines(q.items);
      const problem = quoteProblem(lines, q.billingCycle);
      if (problem) throw new ConflictException({ code: 'QUOTE_INVALID', message: 'This quote cannot be accepted as it stands. Please contact us.' });
      const cycle = (q.billingCycle as RecurringCycle | null) ?? null;
      const tax = await tenantTax(tx, ctx.tenantId);
      const totals = quoteTotals(lines, tax.percent).first;
      const number = await nextInvoiceNumber(tx, now);

      // Recurring lines: a subscription that renews them. It starts PENDING and is activated by the payment, as for an order.
      const recurring = q.items.filter((i) => i.recurring);
      const subscription = recurring.length && cycle
        ? await tx.subscription.create({
            data: {
              tenantId: ctx.tenantId, status: 'PENDING', billingCycle: cycle, currency: q.currency,
              items: { create: recurring.map((i) => ({ tenantId: ctx.tenantId, description: invoiceDescription(i, cycle), quantity: i.quantity, unitPrice: i.unitPrice, renewalPrice: i.unitPrice })) },
              history: { create: { tenantId: ctx.tenantId, event: 'CREATED', toStatus: 'PENDING', actorUserId: ctx.userId, details: { quoteId: q.id, quoteNumber: q.number } } },
            },
            select: { id: true },
          })
        : null;

      const invoice = await tx.invoice.create({
        data: {
          tenantId: ctx.tenantId, subscriptionId: subscription?.id ?? null, number, status: 'ISSUED', currency: q.currency,
          subtotal: totals.subtotal, discountTotal: totals.discountTotal, taxTotal: totals.taxTotal, total: totals.total, issuedAt: now,
          dueAt: new Date(now.getTime() + DUE_DAYS * 86_400_000),
          billingSnapshot: {
            seller,
            buyer: buyerSnapshot(account, address),
            tax: taxSnapshot(tax, (seller as { lut?: string }).lut),
            quote: { id: q.id, number: q.number, title: q.title },
          },
          items: {
            create: totals.lines.map((l, i) => ({
              tenantId: ctx.tenantId, description: invoiceDescription(q.items[i]!, cycle), sacCode: q.items[i]!.sacCode, quantity: l.quantity, unitPrice: l.unitPrice,
              discount: l.discount, taxRate: l.taxRate, taxAmount: l.taxAmount, lineTotal: l.lineTotal,
            })),
          },
        },
        select: { id: true, number: true, status: true, total: true, dueAt: true },
      });
      await tx.quote.update({ where: { id }, data: { status: 'ACCEPTED', decidedAt: now, decidedById: ctx.userId, invoiceId: invoice.id } });
      await tx.auditLog.create({
        data: { action: 'quote.accept', actorId: ctx.userId, tenantId: ctx.tenantId, entityType: 'quote', entityId: id, metadata: { number: q.number, invoiceId: invoice.id, invoiceNumber: number, total: totals.total, subscriptionId: subscription?.id ?? null }, ipAddress: meta.ip ?? null, requestId: meta.requestId },
      });
      return { quote: q, invoice, subscriptionId: subscription?.id ?? null };
    });
    await this.tellStaff(ctx, r.quote, 'accepted', `Invoice ${r.invoice.number} issued for ${r.invoice.total.toString()}.`);
    return { invoice: r.invoice, subscriptionId: r.subscriptionId };
  }

  async decline(ctx: TenantContext, id: string, reason: string | null | undefined, meta: RequestMeta) {
    const q = await this.db.run(ctx, async (tx) => {
      await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await tx.quote.findFirst({ where: { id, sentAt: { not: null } }, select: { id: true, number: true, title: true, status: true, createdById: true } });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      if (q.status !== 'SENT') throw notOpen(q.status);
      await tx.quote.update({ where: { id }, data: { status: 'DECLINED', decidedAt: new Date(), decidedById: ctx.userId, declineReason: reason ?? null } });
      await tx.auditLog.create({ data: { action: 'quote.decline', actorId: ctx.userId, tenantId: ctx.tenantId, entityType: 'quote', entityId: id, metadata: { number: q.number }, ipAddress: meta.ip ?? null, requestId: meta.requestId } });
      return q;
    });
    await this.tellStaff(ctx, q, 'declined', reason ? 'They gave a reason.' : undefined);
  }

  /** Whoever wrote the quote is told (everyone on billing if they have left). A courtesy: it never fails the customer's step. */
  private async tellStaff(ctx: TenantContext, q: { id: string; number: string; title: string; createdById: string | null }, what: 'accepted' | 'declined', body?: string) {
    const org = await this.platform.tenant.findUnique({ where: { id: ctx.tenantId }, select: { name: true } }).catch(() => null);
    await this.staff.notify('billing:read', { type: `quote.${what}`, title: `Quote ${q.number} ${what}${org ? ` by ${org.name}` : ''}`.slice(0, 200), body, link: `/quotes/${q.id}` }, { onlyUserId: q.createdById });
  }
}

function notOpen(status: string) {
  const message =
    status === 'ACCEPTED' ? 'This quote has already been accepted.'
    : status === 'DECLINED' ? 'This quote was declined.'
    : status === 'EXPIRED' ? 'This quote has expired. Ask us for a new one.'
    : 'This quote is no longer available.';
  return new ConflictException({ code: 'QUOTE_NOT_OPEN', message });
}
