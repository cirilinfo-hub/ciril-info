import type { PlatformPrisma } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Seller details printed on an invoice, copied from the company profile the admins maintain. Only what has
 * been filled in is kept, so nothing is invented, and later profile edits never rewrite an issued invoice.
 */
export async function readSeller(db: PlatformPrisma): Promise<Prisma.InputJsonObject> {
  const row = await db.systemSetting.findUnique({ where: { key: 'company.profile' } });
  const v = (row?.value ?? {}) as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
  const a = (v['address'] ?? {}) as Record<string, unknown>;
  const address = Object.fromEntries(['line1', 'line2', 'city', 'state', 'stateCode', 'postalCode'].map((k) => [k, text(a[k])]).filter(([, x]) => x));
  const b = (v['bank'] ?? {}) as Record<string, unknown>;
  const bank = Object.fromEntries(['accountName', 'bankName', 'accountNumber', 'ifsc', 'upiId'].map((k) => [k, text(b[k])]).filter(([, x]) => x));
  const lut = currentLut(v['lut']);
  return Object.fromEntries(
    Object.entries({ name: text(v['legalName']) ?? text(v['brandName']), gstin: text(v['gstin']), email: text(v['email']), phone: text(v['phone']), address: Object.keys(address).length ? address : undefined, bank: Object.keys(bank).length ? bank : undefined, lut: lut ?? undefined })
      .filter(([, x]) => x !== undefined),
  ) as Prisma.InputJsonObject;
}

/**
 * The LUT (Letter of Undertaking) in force today, from the company profile: its ARN, or null. An export invoice prints
 * it ("supply meant for export under LUT without payment of IGST"); without one, exports would need IGST paid.
 * A LUT covers one financial year (1 April to 31 March).
 */
export function currentLut(raw: unknown, now = new Date()): string | null {
  const l = (raw ?? {}) as Record<string, unknown>;
  const arn = typeof l['arn'] === 'string' ? l['arn'].trim() : '';
  if (!arn) return null;
  const day = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const from = typeof l['validFrom'] === 'string' ? l['validFrom'] : null;
  const to = typeof l['validTo'] === 'string' ? l['validTo'] : null;
  if ((from && day < from) || (to && day > to)) return null;
  return arn;
}

/** The buyer as an invoice keeps them: account, tax registration, country and billing address at issue time. */
export function buyerSnapshot(
  account: { accountNo: string; companyName: string | null; billingEmail: string; gstin: string | null; taxId: string | null; country: string },
  address: { line1: string; line2: string | null; city: string; state: string; stateCode: string | null; postalCode: string; country: string } | null,
) {
  return {
    accountNo: account.accountNo, name: account.companyName, email: account.billingEmail, country: account.country,
    // India: the GSTIN. Elsewhere: their own registration (ABN, GST/HST number, EIN), if they gave one.
    gstin: account.country === 'IN' ? account.gstin : null,
    taxId: account.country === 'IN' ? null : account.taxId,
    address: address ? { line1: address.line1, line2: address.line2, city: address.city, state: address.state, stateCode: address.stateCode, postalCode: address.postalCode, country: address.country } : null,
  };
}
