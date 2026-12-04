import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';
import { PlatformPrisma, type Tx } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { orderBy, page, skipTake } from '../../common/http/pagination.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import { financialYear, toPaise } from '../billing/billing.logic.js';
import { type TaxChoice, taxFor } from '../billing/tax.js';
import { MailService } from '../mail/mail.service.js';
import { type QuoteLine, quoteNumber, quoteProblem, quoteTotals, toQuoteLines } from './quotes.logic.js';
import type { QuoteDto, QuoteListQuery, QuotePatchDto } from './sales.dto.js';

/**
 * The tax on a quote for this customer, as an order would be taxed: from their country and the state or province of
 * their default billing address (GST in India; none abroad unless we are registered there).
 */
export async function tenantTax(tx: Pick<Tx, 'taxRate' | 'customerAccount' | 'customerAddress'>, tenantId: string): Promise<TaxChoice> {
  const account = await tx.customerAccount.findUnique({ where: { tenantId }, select: { country: true } });
  const address = await tx.customerAddress.findFirst({ where: { tenantId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], select: { stateCode: true } });
  return taxFor(tx, account?.country ?? 'IN', address?.stateCode);
}

/** A quote is valid to the end of its last day in India. */
export const validUntilAt = (day: string) => new Date(`${day}T23:59:59.999+05:30`);
const istDay = (at: Date) => new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

const quoteInclude = {
  items: { orderBy: { position: 'asc' }, select: { id: true, position: true, description: true, sacCode: true, quantity: true, unitPrice: true, recurring: true } },
  tenant: { select: { id: true, name: true, customerAccount: { select: { accountNo: true, billingEmail: true } } } },
  inquiry: { select: { id: true, name: true, email: true } },
  invoice: { select: { id: true, number: true, status: true, total: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.QuoteInclude;

/** Lines from the form (rupees) to stored rows and paise lines. */
function linesFrom(items: QuoteDto['items']) {
  const lines: QuoteLine[] = items.map((i) => ({ description: i.description, quantity: i.quantity, unitPaise: toPaise(i.unitPrice), recurring: i.recurring, sacCode: i.sacCode ?? null }));
  const rows = items.map((i, position) => ({ position, description: i.description, sacCode: i.sacCode ?? null, quantity: i.quantity, unitPrice: (toPaise(i.unitPrice) / 100).toFixed(2), recurring: i.recurring }));
  return { lines, rows };
}

/**
 * Admin side of quotes: write one for a customer (from an enquiry or not), send it, withdraw it. Accepting is the
 * customer's step (QuotesService); it issues the invoice. Expired quotes are closed by `expire()`, run by the worker.
 */
@Injectable()
export class AdminQuotesService {
  private readonly portalUrl: string;

  constructor(
    private readonly db: PlatformPrisma,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    config: ConfigService<Env, true>,
  ) {
    this.portalUrl = config.get('CUSTOMER_PORTAL_URL', { infer: true }).replace(/\/$/, '');
  }

  private async withTotals<T extends { tenantId: string; items: { description: string; quantity: number; unitPrice: { toString(): string }; recurring: boolean; sacCode: string | null }[] }>(q: T) {
    const tax = await tenantTax(this.db, q.tenantId);
    const t = quoteTotals(toQuoteLines(q.items), tax.percent);
    return { ...q, taxName: tax.name, exportSale: tax.export, totals: { first: t.first, recurring: t.recurring } };
  }

  async list(q: QuoteListQuery) {
    const where: Prisma.QuoteWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.tenantId ? { tenantId: q.tenantId } : {}),
      ...(q.inquiryId ? { inquiryId: q.inquiryId } : {}),
      ...(q.search
        ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { title: { contains: q.search, mode: 'insensitive' } }, { tenant: { name: { contains: q.search, mode: 'insensitive' } } }] }
        : {}),
    };
    const [rows, total, counts] = await Promise.all([
      this.db.quote.findMany({
        where, ...skipTake(q),
        orderBy: orderBy<Prisma.QuoteOrderByWithRelationInput>(q.sort, { createdAt: (d) => ({ createdAt: d }), validUntil: (d) => ({ validUntil: d }) }, { createdAt: 'desc' }),
        include: { items: { select: { description: true, quantity: true, unitPrice: true, recurring: true, sacCode: true } }, tenant: { select: { id: true, name: true } }, invoice: { select: { id: true, number: true, status: true } } },
      }),
      this.db.quote.count({ where }),
      this.db.quote.groupBy({ by: ['status'], _count: true }),
    ]);
    // Tax depends on each customer's country; look it up once per customer on this page.
    const taxes = new Map<string, TaxChoice>();
    for (const r of rows) if (!taxes.has(r.tenantId)) taxes.set(r.tenantId, await tenantTax(this.db, r.tenantId));
    return {
      ...page(rows.map(({ items, ...r }) => {
        const t = quoteTotals(toQuoteLines(items), taxes.get(r.tenantId)!.percent);
        return { ...r, total: t.first.total, recurringTotal: t.recurring?.total ?? null };
      }), total, q),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    };
  }

  async get(id: string) {
    const q = await this.db.quote.findUnique({ where: { id }, include: quoteInclude });
    if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
    return this.withTotals({ ...q, validUntilOn: istDay(q.validUntil) });
  }

  private check(dto: QuotePatchDto, now: Date) {
    const { lines, rows } = linesFrom(dto.items);
    const problem = quoteProblem(lines, dto.billingCycle ?? null);
    if (problem) throw new BadRequestException({ code: 'QUOTE_INVALID', message: problem });
    const until = validUntilAt(dto.validUntil);
    if (Number.isNaN(until.getTime()) || istDay(until) !== dto.validUntil) throw new BadRequestException({ code: 'QUOTE_INVALID', message: 'Enter a real date the quote is valid until.' });
    if (until <= now) throw new BadRequestException({ code: 'QUOTE_INVALID', message: 'The quote must be valid until today or later.' });
    return { rows, until };
  }

  async create(user: AuthUser, dto: QuoteDto, meta: RequestMeta) {
    const now = new Date();
    const { rows, until } = this.check(dto, now);
    const tenant = await this.db.tenant.findUnique({ where: { id: dto.tenantId }, select: { id: true, status: true, customerAccount: { select: { currency: true } } } });
    if (!tenant || tenant.status === 'CLOSED') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Customer not found.' });
    if (dto.inquiryId) {
      const inq = await this.db.contactInquiry.findUnique({ where: { id: dto.inquiryId }, select: { tenantId: true } });
      if (!inq) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Enquiry not found.' });
      if (inq.tenantId !== tenant.id) throw new ConflictException({ code: 'INQUIRY_OTHER_CUSTOMER', message: 'Link the enquiry to this customer first.' });
    }
    const quote = await this.db.$transaction(async (tx) => {
      const seq = await tx.$queryRaw<{ value: number }[]>`
        INSERT INTO document_counters ("key", "value") VALUES (${`quote:${financialYear(now)}`}, 1)
        ON CONFLICT ("key") DO UPDATE SET "value" = document_counters."value" + 1
        RETURNING "value"`;
      const q = await tx.quote.create({
        data: {
          // In the customer's own currency: the prices typed are in it, and so is the invoice it becomes.
          tenantId: tenant.id, inquiryId: dto.inquiryId ?? null, number: quoteNumber(now, seq[0]!.value), title: dto.title, notes: dto.notes ?? null, currency: tenant.customerAccount?.currency ?? 'INR',
          billingCycle: dto.billingCycle ?? null, validUntil: until, createdById: user.id,
          items: { create: rows.map((r) => ({ ...r, tenantId: tenant.id })) },
        },
        select: { id: true, number: true },
      });
      await this.audit.record({ action: 'quote.create', actorId: user.id, tenantId: tenant.id, entityType: 'quote', entityId: q.id, metadata: { number: q.number, inquiryId: dto.inquiryId ?? null }, meta }, tx);
      return q;
    });
    return this.get(quote.id);
  }

  async update(user: AuthUser, id: string, dto: QuotePatchDto, meta: RequestMeta) {
    const { rows, until } = this.check(dto, new Date());
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await tx.quote.findUnique({ where: { id }, select: { status: true, tenantId: true } });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      if (q.status !== 'DRAFT') throw new ConflictException({ code: 'QUOTE_NOT_DRAFT', message: 'Only a draft can be changed. Withdraw this quote and write a new one.' });
      await tx.quoteItem.deleteMany({ where: { quoteId: id } });
      await tx.quote.update({
        where: { id },
        data: { title: dto.title, notes: dto.notes ?? null, billingCycle: dto.billingCycle ?? null, validUntil: until, items: { create: rows.map((r) => ({ ...r, tenantId: q.tenantId })) } },
      });
      await this.audit.record({ action: 'quote.update', actorId: user.id, tenantId: q.tenantId, entityType: 'quote', entityId: id, meta }, tx);
    });
    return this.get(id);
  }

  /** Sends a draft: the customer is emailed (the billing email) and told in the client area, where they accept or decline it. */
  async send(user: AuthUser, id: string, meta: RequestMeta) {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await tx.quote.findUnique({
        where: { id },
        include: { items: true, tenant: { select: { id: true, name: true, status: true, customerAccount: { select: { billingEmail: true } } } } },
      });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      if (q.status !== 'DRAFT') throw new ConflictException({ code: 'QUOTE_NOT_DRAFT', message: 'This quote has already been sent.' });
      if (q.tenant.status !== 'ACTIVE') throw new ConflictException({ code: 'CUSTOMER_NOT_ACTIVE', message: 'This customer is suspended or closed, so the quote cannot be sent.' });
      if (q.validUntil <= now) throw new ConflictException({ code: 'QUOTE_EXPIRED', message: 'The valid-until date has passed. Change it before sending.' });
      const problem = quoteProblem(toQuoteLines(q.items), q.billingCycle);
      if (problem) throw new ConflictException({ code: 'QUOTE_INVALID', message: problem });
      const email = q.tenant.customerAccount?.billingEmail;
      if (!email) throw new ConflictException({ code: 'NO_BILLING_EMAIL', message: 'This customer has no billing email to send the quote to.' });

      await tx.quote.update({ where: { id }, data: { status: 'SENT', sentAt: now } });
      const tax = await tenantTax(tx, q.tenantId);
      const t = quoteTotals(toQuoteLines(q.items), tax.percent);
      const link = `${this.portalUrl}/quotes/${id}`;
      await this.mail.enqueue(
        {
          template: 'quote-sent', to: email,
          data: {
            number: q.number, title: q.title, organisation: q.tenant.name, total: `${q.currency} ${t.first.total}`,
            recurring: t.recurring && q.billingCycle && q.billingCycle !== 'ONE_TIME' ? { total: `${q.currency} ${t.recurring.total}`, cycle: q.billingCycle } : null,
            validUntil: istDay(q.validUntil), taxIncluded: tax.percent > 0, link,
          },
        },
        tx, q.tenantId,
      );
      const owners = await tx.tenantMembership.findMany({ where: { tenantId: q.tenantId, status: 'ACTIVE', role: { key: { in: ['TENANT_OWNER', 'TENANT_ADMIN'] } } }, select: { userId: true } });
      if (owners.length) {
        await tx.notification.createMany({ data: owners.map((o) => ({ userId: o.userId, tenantId: q.tenantId, type: 'quote.sent', title: `New quote ${q.number}: ${q.title}`.slice(0, 200), link: `/quotes/${id}` })) });
      }
      // Sending a quote means the enquiry it answers is qualified.
      if (q.inquiryId) await tx.contactInquiry.updateMany({ where: { id: q.inquiryId, status: { in: ['NEW', 'CONTACTED'] } }, data: { status: 'QUALIFIED' } });
      await this.audit.record({ action: 'quote.send', actorId: user.id, tenantId: q.tenantId, entityType: 'quote', entityId: id, metadata: { number: q.number, total: t.first.total }, meta }, tx);
    });
    return this.get(id);
  }

  /** Takes back a draft or a sent quote that has not been decided. A customer who had it is told. */
  async withdraw(user: AuthUser, id: string, reason: string | null | undefined, meta: RequestMeta) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
      const q = await tx.quote.findUnique({ where: { id }, select: { status: true, tenantId: true, number: true, title: true } });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      if (q.status !== 'DRAFT' && q.status !== 'SENT') throw new ConflictException({ code: 'QUOTE_DECIDED', message: 'This quote can no longer be withdrawn.' });
      await tx.quote.update({ where: { id }, data: { status: 'WITHDRAWN', decidedAt: new Date(), decidedById: user.id, declineReason: reason ?? null } });
      if (q.status === 'SENT') {
        const owners = await tx.tenantMembership.findMany({ where: { tenantId: q.tenantId, status: 'ACTIVE', role: { key: { in: ['TENANT_OWNER', 'TENANT_ADMIN'] } } }, select: { userId: true } });
        if (owners.length) await tx.notification.createMany({ data: owners.map((o) => ({ userId: o.userId, tenantId: q.tenantId, type: 'quote.withdrawn', title: `Quote ${q.number} was withdrawn`, body: reason ?? null, link: `/quotes/${id}` })) });
      }
      await this.audit.record({ action: 'quote.withdraw', actorId: user.id, tenantId: q.tenantId, entityType: 'quote', entityId: id, metadata: { number: q.number, reason: reason ?? null, was: q.status }, meta }, tx);
    });
    return this.get(id);
  }

  /** A draft nobody has seen can be thrown away. Its number is not reused: quote numbers need no unbroken series. */
  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    await this.db.$transaction(async (tx) => {
      const q = await tx.quote.findUnique({ where: { id }, select: { status: true, tenantId: true, number: true } });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found.' });
      if (q.status !== 'DRAFT') throw new ConflictException({ code: 'QUOTE_NOT_DRAFT', message: 'Only a draft can be deleted. Withdraw a sent quote instead.' });
      await tx.quote.delete({ where: { id } });
      await this.audit.record({ action: 'quote.delete', actorId: user.id, tenantId: q.tenantId, entityType: 'quote', entityId: id, metadata: { number: q.number }, meta }, tx);
    });
  }

  /** The tax a quote for this customer would carry, and their currency, for the editor's preview. */
  async tax(tenantId: string | undefined) {
    if (!tenantId) return { percent: 0, name: null, currency: 'INR', exportSale: false };
    const account = await this.db.customerAccount.findUnique({ where: { tenantId }, select: { currency: true } });
    const t = await tenantTax(this.db, tenantId);
    return { percent: t.percent, name: t.name, currency: account?.currency ?? 'INR', exportSale: t.export };
  }

  /** Customers this quote may be written for, for the picker. */
  customers(search: string | undefined) {
    return this.db.tenant.findMany({
      where: { status: 'ACTIVE', ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { customerAccount: { accountNo: { contains: search, mode: 'insensitive' } } }, { customerAccount: { billingEmail: { contains: search, mode: 'insensitive' } } }] } : {}) },
      orderBy: { name: 'asc' },
      take: 20,
      select: { id: true, name: true, customerAccount: { select: { accountNo: true, billingEmail: true } } },
    });
  }

  /** Worker: a sent quote past its valid-until date is closed, and whoever wrote it is told. */
  async expire(now = new Date()): Promise<number> {
    const due = await this.db.quote.findMany({ where: { status: 'SENT', validUntil: { lt: now } }, select: { id: true, number: true, tenantId: true, createdById: true }, take: 200 });
    let n = 0;
    for (const q of due) {
      const r = await this.db.quote.updateMany({ where: { id: q.id, status: 'SENT' }, data: { status: 'EXPIRED' } });
      if (!r.count) continue;
      n++;
      await this.audit.record({ action: 'quote.expired', tenantId: q.tenantId, entityType: 'quote', entityId: q.id, metadata: { number: q.number } });
      if (q.createdById) await this.db.notification.create({ data: { userId: q.createdById, type: 'quote.expired', title: `Quote ${q.number} expired without an answer`, link: `/quotes/${q.id}` } }).catch(() => undefined);
    }
    return n;
  }
}

