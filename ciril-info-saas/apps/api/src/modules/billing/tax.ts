import type { Tx } from '../../database/prisma-clients.js';

/** The tax on a sale, decided by where the buyer is. */
export interface TaxChoice {
  /** Percentage added to the price (0 when nothing is charged). */
  percent: number;
  name: string | null;
  code: string | null;
  /** As stored ("18.000"), or null when no rate applies. */
  rate: string | null;
  /** The buyer is outside India: an export of services, zero-rated for Indian GST (under the seller's LUT). */
  export: boolean;
  /** The buyer's country. */
  country: string;
}

/**
 * The tax on a sale to a buyer in `country` (and `region`, a state or province code).
 *
 * In India: the default GST rate configured in Admin > Tax rates, as before.
 * Elsewhere: an export of services, so no Indian GST. If we have registered for the buyer's own tax (for example
 * Australian GST once sales pass A$75,000), staff add that country's rate in Admin > Tax rates and it is charged;
 * a rate for the buyer's region wins over one for the whole country. Until then nothing is added.
 */
export async function taxFor(tx: Pick<Tx, 'taxRate'>, country: string | null | undefined, region?: string | null): Promise<TaxChoice> {
  const c = (country || 'IN').toUpperCase();
  if (c === 'IN') {
    const t = await tx.taxRate.findFirst({ where: { isActive: true, isDefault: true, country: 'IN' }, orderBy: { createdAt: 'desc' } });
    return t ? { percent: Number(t.rate.toString()), name: t.name, code: t.code, rate: t.rate.toString(), export: false, country: c } : { percent: 0, name: null, code: null, rate: null, export: false, country: c };
  }
  const rates = await tx.taxRate.findMany({
    where: { isActive: true, country: c, OR: [{ region: null }, ...(region ? [{ region }] : [])] },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });
  const t = rates.find((r) => region && r.region === region) ?? rates.find((r) => r.region === null);
  return t ? { percent: Number(t.rate.toString()), name: t.name, code: t.code, rate: t.rate.toString(), export: true, country: c } : { percent: 0, name: null, code: null, rate: null, export: true, country: c };
}

/** What an invoice keeps about its tax, so it prints the same forever. */
export function taxSnapshot(t: TaxChoice, lut: string | null | undefined) {
  return {
    ...(t.rate ? { name: t.name, code: t.code, rate: t.rate } : {}),
    country: t.country,
    export: t.export,
    // The exporter's LUT (ARN) at the time of the invoice: printed as "supply under LUT without payment of IGST".
    ...(t.export ? { lut: lut ?? null } : {}),
  };
}
