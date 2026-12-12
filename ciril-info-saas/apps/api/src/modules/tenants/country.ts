import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Tx } from '../../database/prisma-clients.js';
import { type CountryCode, currencyFor, market } from '../../common/geo/markets.js';

/**
 * Moves a customer to another country, which also changes their currency. Allowed only before anything has been billed
 * or quoted: every invoice, payment and quote of a customer is in one currency. Addresses in the old country are
 * removed, because all of an organisation's addresses are in its own country.
 */
export async function changeCountry(tx: Pick<Tx, 'customerAccount' | 'customerAddress' | 'invoice' | 'quote'>, tenantId: string, country: CountryCode) {
  const account = await tx.customerAccount.findUnique({ where: { tenantId }, select: { country: true } });
  if (!account || account.country === country) return false;
  const [invoices, quotes] = await Promise.all([tx.invoice.count({ where: { tenantId } }), tx.quote.count({ where: { tenantId, sentAt: { not: null } } })]);
  if (invoices || quotes) {
    throw new ConflictException({ code: 'COUNTRY_LOCKED', message: 'The country and currency cannot change once there are invoices or quotes. Contact us if you have moved.' });
  }
  await tx.customerAddress.deleteMany({ where: { tenantId, country: { not: country } } });
  await tx.customerAccount.update({ where: { tenantId }, data: { country, currency: currencyFor(country), ...(country === 'IN' ? { taxId: null } : { gstin: null }) } });
  return true;
}

/** A foreign tax ID checked against the customer's country (India uses the GSTIN field). Null clears it. */
export function checkTaxId(country: string, taxId: string | null | undefined) {
  if (taxId === undefined || taxId === null) return taxId;
  const m = market(country);
  if (country === 'IN') throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Customers in India give their GSTIN instead.' });
  const v = taxId.trim().toUpperCase();
  if (!m.taxId.test(v)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: `Enter a valid ${m.taxIdLabel}.`, details: [{ field: 'taxId', message: `Enter a valid ${m.taxIdLabel}.` }] });
  return v;
}
