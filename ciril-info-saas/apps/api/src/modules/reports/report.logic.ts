import { fromPaise, gstSplit, toPaise } from '../billing/billing.logic.js';

/** India is UTC+05:30; a document belongs to the day, month and financial year it had there. */
const IST = 5.5 * 3_600_000;
export const istDay = (at: Date) => new Date(at.getTime() + IST).toISOString().slice(0, 10);

/** The Indian financial year starting in April of `year`, as dates and as instants. */
export function financialYear(year: number) {
  return {
    from: `${year}-04-01`,
    to: `${year + 1}-03-31`,
    start: new Date(Date.parse(`${year}-04-01T00:00:00Z`) - IST),
    end: new Date(Date.parse(`${year + 1}-04-01T00:00:00Z`) - IST),
  };
}

export const financialYearOf = (at: Date) => {
  const [y, m] = istDay(at).split('-').map(Number) as [number, number];
  return m >= 4 ? y : y - 1;
};

/** One invoice, or one credit note with negative amounts. All money in paise. */
export interface Entry {
  type: 'Invoice' | 'Credit note';
  at: Date;
  number: string;
  /** The invoice a credit note corrects; empty on an invoice. */
  against: string;
  status: string;
  currency: string;
  description: string;
  service: string;
  net: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** Tax that is not split into Indian GST parts: another country's tax, or an unknown state. */
  other: number;
  total: number;
  due: number;
}

const taxOf = (e: Entry) => e.cgst + e.sgst + e.igst + e.other;
const sum = (rows: Entry[], f: (e: Entry) => number) => rows.reduce((t, e) => t + f(e), 0);

/** The tax parts of an invoice, split the way it was printed. */
export function invoiceTax(taxTotal: { toString(): string }, snapshot: unknown) {
  const s = (snapshot ?? {}) as { seller?: { address?: { stateCode?: string } }; buyer?: { country?: string | null; address?: { stateCode?: string | null; country?: string | null } | null } };
  return taxParts(gstSplit(toPaise(taxTotal.toString()), s.seller?.address?.stateCode, s.buyer?.address?.stateCode, s.buyer?.country ?? s.buyer?.address?.country));
}
export function taxParts(split: { cgst: string; sgst: string; igst: string; gst: string }) {
  return { cgst: toPaise(split.cgst), sgst: toPaise(split.sgst), igst: toPaise(split.igst), other: toPaise(split.gst) };
}

/** Totals, months and services of one financial year, per currency. */
export function summarise(entries: Entry[], year: number) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = ((i + 3) % 12) + 1;
    return `${m >= 4 ? year : year + 1}-${String(m).padStart(2, '0')}`;
  });
  return [...new Set(entries.map((e) => e.currency))].sort().map((currency) => {
    const all = entries.filter((e) => e.currency === currency);
    const figures = (rows: Entry[]) => {
      const invoiced = sum(rows.filter((e) => e.type === 'Invoice'), (e) => e.total);
      const credited = -sum(rows.filter((e) => e.type === 'Credit note'), (e) => e.total);
      return { invoiced: fromPaise(invoiced), credited: fromPaise(credited), net: fromPaise(invoiced - credited) };
    };
    const services = new Map<string, number>();
    for (const e of all) if (e.type === 'Invoice') services.set(e.service, (services.get(e.service) ?? 0) + e.total);
    return {
      currency,
      ...figures(all),
      due: fromPaise(sum(all, (e) => e.due)),
      tax: {
        total: fromPaise(sum(all, taxOf)),
        cgst: fromPaise(sum(all, (e) => e.cgst)),
        sgst: fromPaise(sum(all, (e) => e.sgst)),
        igst: fromPaise(sum(all, (e) => e.igst)),
        other: fromPaise(sum(all, (e) => e.other)),
      },
      months: months.map((month) => {
        const rows = all.filter((e) => istDay(e.at).startsWith(month));
        return { month, ...figures(rows), tax: fromPaise(sum(rows, taxOf)) };
      }),
      services: [...services].sort((a, b) => b[1] - a[1]).map(([name, paise]) => ({ name, invoiced: fromPaise(paise) })),
    };
  });
}

/** A text cell: spreadsheet formulas are disarmed, and separators quoted. */
function cell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(entries: Entry[]) {
  const head = 'Date,Type,Number,Invoice,Status,Currency,Description,Taxable value,CGST,SGST,IGST,Other tax,Total';
  const rows = entries.map((e) =>
    [istDay(e.at), e.type, cell(e.number), cell(e.against), e.status, e.currency, cell(e.description), ...[e.net, e.cgst, e.sgst, e.igst, e.other, e.total].map(fromPaise)].join(','),
  );
  // The byte-order mark makes Excel read the file as UTF-8.
  return `﻿${[head, ...rows].join('\r\n')}\r\n`;
}
