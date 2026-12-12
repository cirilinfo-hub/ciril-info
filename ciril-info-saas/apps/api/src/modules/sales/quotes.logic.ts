import type { BillingCycle } from '../../generated/prisma/client.js';
import { type Totals, computeTotals, financialYear, toPaise } from '../billing/billing.logic.js';

/** One priced line of a quote, in paise. */
export interface QuoteLine {
  description: string;
  quantity: number;
  unitPaise: number;
  recurring: boolean;
  sacCode?: string | null;
}

export type RecurringCycle = Exclude<BillingCycle, 'ONE_TIME'>;

const CYCLE_LABEL: Record<RecurringCycle, string> = {
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  YEARLY: 'yearly',
  BIENNIAL: 'every 2 years',
  TRIENNIAL: 'every 3 years',
};

/** "monthly", "every 2 years": how often a recurring line is billed, as a customer reads it. */
export const cycleLabel = (c: RecurringCycle) => CYCLE_LABEL[c];

/** QT-2026-27-000001. Quotes have their own series, so invoice numbers stay unbroken. */
export const quoteNumber = (at: Date, seq: number) => `QT-${financialYear(at)}-${String(seq).padStart(6, '0')}`;

/** How a line is described on the invoice and the subscription: recurring lines say how often they are billed. */
export const invoiceDescription = (l: Pick<QuoteLine, 'description' | 'recurring'>, cycle: RecurringCycle | null) =>
  l.recurring && cycle ? `${l.description} (${cycleLabel(cycle)})`.slice(0, 255) : l.description;

/**
 * What is wrong with a quote's lines and billing cycle, or null when it can be sent. Recurring lines need a cycle, and a
 * quote must ask for some money: a quote of nothing cannot become an invoice.
 */
export function quoteProblem(lines: readonly QuoteLine[], cycle: BillingCycle | null): string | null {
  if (!lines.length) return 'Add at least one line.';
  if (cycle === 'ONE_TIME') return 'Choose how often the recurring lines are billed, or leave it empty when every line is one-time.';
  const recurring = lines.some((l) => l.recurring);
  if (recurring && !cycle) return 'Choose how often the recurring lines are billed.';
  if (!recurring && cycle) return 'No line is recurring, so leave the billing period empty.';
  if (lines.reduce((s, l) => s + l.unitPaise * l.quantity, 0) <= 0) return 'The quote must add up to more than zero.';
  return null;
}

export interface QuoteTotals {
  /** The first invoice: every line, one-time and the first period of the recurring ones. */
  first: Totals;
  /** What each later period costs (recurring lines only), or null when nothing recurs. */
  recurring: Totals | null;
}

/** Tax is exclusive, from the default rate, exactly as on an ordered plan. */
export function quoteTotals(lines: readonly QuoteLine[], taxPercent: number): QuoteTotals {
  const priced = lines.map((l) => ({ description: l.description, unitPaise: l.unitPaise, quantity: l.quantity }));
  const recurring = lines.filter((l) => l.recurring).map((l) => ({ description: l.description, unitPaise: l.unitPaise, quantity: l.quantity }));
  return { first: computeTotals(priced, taxPercent), recurring: recurring.length ? computeTotals(recurring, taxPercent) : null };
}

/** Lines as stored (Decimal unit prices) to lines in paise. */
export const toQuoteLines = (rows: readonly { description: string; quantity: number; unitPrice: { toString(): string }; recurring: boolean; sacCode: string | null }[]): QuoteLine[] =>
  rows.map((r) => ({ description: r.description, quantity: r.quantity, unitPaise: toPaise(r.unitPrice), recurring: r.recurring, sacCode: r.sacCode }));
