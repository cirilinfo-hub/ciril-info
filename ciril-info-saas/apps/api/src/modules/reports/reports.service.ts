import { Injectable } from '@nestjs/common';
import { TenantPrisma } from '../../database/prisma-clients.js';
import type { Tx } from '../../database/prisma-clients.js';
import type { TenantContext } from '../auth/auth.types.js';
import { toPaise } from '../billing/billing.logic.js';
import { type Entry, financialYear, financialYearOf, invoiceTax, summarise, taxParts, toCsv } from './report.logic.js';

const UNPAID = new Set(['ISSUED', 'PARTIALLY_PAID', 'OVERDUE']);
/** Drafts were never billed and void invoices were withdrawn. */
const BILLED = { notIn: ['DRAFT' as const, 'VOID' as const] };

/**
 * What an organisation was billed, from its invoices and credit notes. Reads go through the
 * customer database role, so database rules keep each organisation to its own documents.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: TenantPrisma) {}

  private async entries(tx: Tx, tenantId: string, year: number): Promise<Entry[]> {
    const { start, end } = financialYear(year);
    const range = { gte: start, lt: end };
    const invoices = await tx.invoice.findMany({
      where: { tenantId, status: BILLED, issuedAt: range },
      select: {
        number: true, status: true, currency: true, subtotal: true, discountTotal: true, taxTotal: true, total: true, amountPaid: true, issuedAt: true, billingSnapshot: true,
        items: { select: { description: true } },
        subscription: { select: { items: { select: { plan: { select: { product: { select: { name: true } } } } }, take: 1 } } },
        domainOrder: { select: { id: true } },
        domainRenewal: { select: { id: true } },
        domainTransfer: { select: { id: true } },
        quote: { select: { id: true } },
      },
    });
    const notes = await tx.creditNote.findMany({
      where: { tenantId, issuedAt: range },
      select: { number: true, currency: true, subtotal: true, taxTotal: true, total: true, reason: true, issuedAt: true, snapshot: true, invoice: { select: { number: true, billingSnapshot: true } } },
    });

    const billed: Entry[] = invoices.map((i) => {
      const total = toPaise(i.total.toString());
      const tax = invoiceTax(i.taxTotal, i.billingSnapshot);
      return {
        type: 'Invoice', at: i.issuedAt!, number: i.number, against: '', status: i.status, currency: i.currency,
        description: i.items.map((l) => l.description).join('; '),
        service: i.domainOrder || i.domainRenewal || i.domainTransfer ? 'Domains'
          : i.quote ? 'Quoted work'
          : (i.subscription?.items[0]?.plan?.product.name ?? 'Other services'),
        // The taxable value: what is left after any discount.
        net: total - toPaise(i.taxTotal.toString()),
        ...tax,
        total,
        due: UNPAID.has(i.status) ? Math.max(0, total - toPaise(i.amountPaid.toString())) : 0,
      };
    });
    const credited: Entry[] = notes.map((n) => {
      const printed = (n.snapshot as { gst?: { cgst: string; sgst: string; igst: string; gst: string } }).gst;
      const tax = printed ? taxParts(printed) : invoiceTax(n.taxTotal, n.invoice.billingSnapshot);
      return {
        type: 'Credit note', at: n.issuedAt, number: n.number, against: n.invoice.number, status: '', currency: n.currency,
        description: n.reason, service: '',
        net: -toPaise(n.subtotal.toString()),
        cgst: -tax.cgst, sgst: -tax.sgst, igst: -tax.igst, other: -tax.other,
        total: -toPaise(n.total.toString()),
        due: 0,
      };
    });
    return [...billed.sort(byDate), ...credited.sort(byDate)];
  }

  async spending(ctx: TenantContext, year = financialYearOf(new Date())) {
    return this.db.run(ctx, async (tx) => {
      const entries = await this.entries(tx, ctx.tenantId, year);
      const first = await tx.invoice.findFirst({ where: { tenantId: ctx.tenantId, status: BILLED, issuedAt: { not: null } }, orderBy: { issuedAt: 'asc' }, select: { issuedAt: true } });
      const now = financialYearOf(new Date());
      const oldest = first ? Math.min(financialYearOf(first.issuedAt!), now) : now;
      const { from, to } = financialYear(year);
      return { year, from, to, years: Array.from({ length: now - oldest + 1 }, (_, i) => now - i), currencies: summarise(entries, year) };
    });
  }

  async csv(ctx: TenantContext, year = financialYearOf(new Date())) {
    const entries = await this.db.run(ctx, (tx) => this.entries(tx, ctx.tenantId, year));
    return { filename: `transactions-${year}-${String((year + 1) % 100).padStart(2, '0')}.csv`, body: toCsv(entries) };
  }
}

const byDate = (a: Entry, b: Entry) => a.at.getTime() - b.at.getTime();
