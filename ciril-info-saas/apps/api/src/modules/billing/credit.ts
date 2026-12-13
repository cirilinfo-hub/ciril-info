import { randomUUID } from 'node:crypto';
import type { Tx } from '../../database/prisma-clients.js';
import { fromPaise, toPaise } from './billing.logic.js';
import { settleInvoicePayment } from './settlement.js';

/** The smallest amount a card gateway will take: credit never leaves less than this to pay. */
const MIN_CHARGE_PAISE = 100;
const PAID_STATUSES = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;

export interface CreditBalance {
  currency: string;
  earned: number;
  used: number;
  available: number;
}

/**
 * Account credit per currency, in paise. Nothing is kept as a running balance: it is what referrals have earned, less
 * what has been taken off invoices. A voided invoice or a refunded credit payment therefore gives the credit back by itself.
 */
export async function creditBalances(tx: Pick<Tx, 'referral' | 'payment' | 'refund'>, tenantId: string): Promise<CreditBalance[]> {
  const earned = await tx.referral.findMany({ where: { referrerTenantId: tenantId, status: 'EARNED' }, select: { currency: true, creditAmount: true } });
  const spent = await tx.payment.findMany({
    where: { tenantId, provider: 'CREDIT', status: { in: [...PAID_STATUSES] }, invoice: { status: { not: 'VOID' } } },
    select: { currency: true, amount: true },
  });
  const returned = await tx.refund.findMany({ where: { tenantId, status: 'SUCCEEDED', payment: { provider: 'CREDIT' } }, select: { currency: true, amount: true } });

  const by = new Map<string, { earned: number; used: number }>();
  const row = (currency: string) => by.get(currency) ?? by.set(currency, { earned: 0, used: 0 }).get(currency)!;
  for (const r of earned) row(r.currency!).earned += toPaise(r.creditAmount!.toString());
  for (const p of spent) row(p.currency).used += toPaise(p.amount.toString());
  for (const r of returned) row(r.currency).used -= toPaise(r.amount.toString());
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([currency, v]) => ({ currency, ...v, available: Math.max(0, v.earned - v.used) }));
}

export type AppliedCredit = { settled: false; paise: number } | { settled: true; paise: number; paymentId: string };

/**
 * Takes available credit off an unpaid invoice, as a payment: the invoice and the tax on it stay as issued.
 * The caller holds the invoice's row lock. Nothing happens while a gateway payment is on its way.
 */
export async function applyCredit(tx: Tx, a: { tenantId: string; invoiceId: string; actorUserId: string | null; idempotencyKey?: string }): Promise<AppliedCredit> {
  const none = { settled: false as const, paise: 0 };
  // Two invoices paid at once must not both spend the same credit.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credit:${a.tenantId}`}))`;
  const invoice = await tx.invoice.findUnique({ where: { id: a.invoiceId }, select: { number: true, currency: true, total: true, amountPaid: true } });
  if (!invoice) return none;
  const outstanding = toPaise(invoice.total.toString()) - toPaise(invoice.amountPaid.toString());
  const available = (await creditBalances(tx, a.tenantId)).find((b) => b.currency === invoice.currency)?.available ?? 0;
  const paise = available >= outstanding ? outstanding : Math.min(available, outstanding - MIN_CHARGE_PAISE);
  if (paise <= 0) return none;
  const inFlight = await tx.payment.count({
    where: { invoiceId: a.invoiceId, OR: [{ status: 'PENDING' }, { status: 'CREATED', createdAt: { gt: new Date(Date.now() - 30 * 60_000) } }] },
  });
  if (inFlight) return none;

  const covers = paise === outstanding;
  const key = a.idempotencyKey ?? `${a.invoiceId}:${randomUUID()}`;
  const payment = await tx.payment.create({
    data: {
      tenantId: a.tenantId, invoiceId: a.invoiceId, provider: 'CREDIT', status: covers ? 'PENDING' : 'SUCCEEDED', amount: fromPaise(paise), currency: invoice.currency,
      method: 'credit', verifiedAt: new Date(),
      // A payment that settles the invoice keeps the caller's key, so a repeated request finds it.
      idempotencyKey: covers ? key : `credit:${key}`.slice(0, 80),
    },
    select: { id: true },
  });
  await tx.auditLog.create({ data: { action: 'credit.applied', actorId: a.actorUserId, tenantId: a.tenantId, entityType: 'invoice', entityId: a.invoiceId, metadata: { amount: fromPaise(paise), number: invoice.number } } });
  if (covers) {
    await settleInvoicePayment(tx, { tenantId: a.tenantId, invoiceId: a.invoiceId, paymentId: payment.id, actorUserId: a.actorUserId, now: new Date(), method: 'credit', via: 'credit' });
    return { settled: true, paise, paymentId: payment.id };
  }
  await tx.invoice.update({ where: { id: a.invoiceId }, data: { amountPaid: fromPaise(toPaise(invoice.amountPaid.toString()) + paise), status: 'PARTIALLY_PAID' } });
  return { settled: false, paise };
}
