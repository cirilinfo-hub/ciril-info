import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { cleanupUsers, createTestApp, customer, platformDb } from './utils.js';

/** Customer reports: what an organisation was billed and the tax in it, by Indian financial year. */
describe('Customer reports (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const tag = randomUUID().slice(0, 8);
  let alice: Awaited<ReturnType<typeof customer>>;
  let bob: Awaited<ReturnType<typeof customer>>;
  let seq = 0;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const report = (year: number, token = alice.token) => http().get(`/api/v1/reports/spending?year=${year}`).set(auth(token));

  /** An invoice as billing writes it: seller in Tamil Nadu (33), buyer in `state`. */
  const invoice = (o: { tenantId?: string; issued: string; net: number; tax: number; status?: string; paid?: number; state?: string; currency?: string; description?: string }) => {
    const tenantId = o.tenantId ?? alice.tenantId;
    const total = o.net + o.tax;
    const number = `T-${tag}-${++seq}`;
    return db.invoice.create({
      data: {
        tenantId, number, status: (o.status ?? 'PAID') as 'PAID', currency: o.currency ?? 'INR', subtotal: o.net, taxTotal: o.tax, total,
        amountPaid: o.paid ?? total, issuedAt: new Date(o.issued),
        billingSnapshot: { seller: { address: { stateCode: '33' } }, buyer: { country: 'IN', address: { stateCode: o.state ?? '33' } } },
        items: { create: { tenantId, description: o.description ?? 'Website care', unitPrice: o.net, lineTotal: total, taxAmount: o.tax } },
      },
    });
  };
  /** A refund of part of an invoice, with its credit note. */
  const credit = async (invoiceId: string, issued: string, net: number, tax: number) => {
    const tenantId = alice.tenantId;
    const total = net + tax;
    const payment = await db.payment.create({ data: { tenantId, invoiceId, provider: 'MANUAL', status: 'SUCCEEDED', amount: total, idempotencyKey: randomUUID() } });
    const refund = await db.refund.create({ data: { tenantId, invoiceId, paymentId: payment.id, amount: total, reason: 'Test', status: 'SUCCEEDED' } });
    await db.creditNote.create({
      data: {
        tenantId, invoiceId, refundId: refund.id, number: `CNT-${tag}-${++seq}`, subtotal: net, taxTotal: tax, total, reason: 'Test', issuedAt: new Date(issued),
        snapshot: { gst: { kind: 'INTRA', cgst: (tax / 2).toFixed(2), sgst: (tax / 2).toFixed(2), igst: '0.00', gst: '0.00' } },
      },
    });
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    alice = await customer(app, db, 'rep-a');
    bob = await customer(app, db, 'rep-b');

    const april = await invoice({ issued: '2024-04-10T06:00:00Z', net: 1000, tax: 180 });
    await invoice({ issued: '2024-05-02T06:00:00Z', net: 500, tax: 90, state: '29', status: 'ISSUED', paid: 0, description: '=HYPERLINK("x")' });
    await invoice({ issued: '2024-05-03T06:00:00Z', net: 999, tax: 0, status: 'VOID', paid: 0 });
    await invoice({ issued: '2024-06-01T06:00:00Z', net: 40, tax: 0, currency: 'USD' });
    // 1 April 2025 in India, although still 31 March in UTC: the next financial year.
    await invoice({ issued: '2025-03-31T19:00:00Z', net: 7000, tax: 1260 });
    await invoice({ tenantId: bob.tenantId, issued: '2024-04-11T06:00:00Z', net: 8888, tax: 0 });
    await credit(april.id, '2024-06-15T06:00:00Z', 200, 36);
  });

  afterAll(async () => {
    const tenantIds = { in: [alice.tenantId, bob.tenantId] };
    await db.quote.deleteMany({ where: { tenantId: tenantIds } });
    await db.domain.deleteMany({ where: { tenantId: tenantIds } });
    await db.creditNote.deleteMany({ where: { tenantId: tenantIds } });
    await db.refund.deleteMany({ where: { tenantId: tenantIds } });
    await db.payment.deleteMany({ where: { tenantId: tenantIds } });
    await db.invoice.deleteMany({ where: { tenantId: tenantIds } });
    await cleanupUsers(db, [alice.email, bob.email]);
    await db.$disconnect();
    await app.close();
  });

  it('totals the year per currency, less credit notes, leaving out void invoices', async () => {
    const res = await report(2024);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ year: 2024, from: '2024-04-01', to: '2025-03-31' });
    const inr = res.body.currencies.find((c: { currency: string }) => c.currency === 'INR');
    expect(inr).toMatchObject({ invoiced: '1770.00', credited: '236.00', net: '1534.00', due: '590.00' });
    // 180 intra-state (split in two) + 90 inter-state, less 36 credited.
    expect(inr.tax).toEqual({ total: '234.00', cgst: '72.00', sgst: '72.00', igst: '90.00', other: '0.00' });
    expect(res.body.currencies.find((c: { currency: string }) => c.currency === 'USD')).toMatchObject({ invoiced: '40.00', net: '40.00' });
  });

  it('breaks the year down by month and by service', async () => {
    const inr = (await report(2024)).body.currencies.find((c: { currency: string }) => c.currency === 'INR');
    expect(inr.months).toHaveLength(12);
    expect(inr.months[0]).toEqual({ month: '2024-04', invoiced: '1180.00', credited: '0.00', net: '1180.00', tax: '180.00' });
    expect(inr.months[1]).toMatchObject({ month: '2024-05', invoiced: '590.00' });
    expect(inr.months[2]).toMatchObject({ month: '2024-06', invoiced: '0.00', credited: '236.00', net: '-236.00', tax: '-36.00' });
    expect(inr.services).toEqual([{ name: 'Other services', invoiced: '1770.00' }]);
  });

  it('names the service from what the invoice was for', async () => {
    const domain = await invoice({ issued: '2023-07-01T06:00:00Z', net: 900, tax: 0 });
    await db.domain.create({ data: { tenantId: alice.tenantId, name: `rep-${tag}.com`, tld: 'com', orderInvoiceId: domain.id } });
    const quoted = await invoice({ issued: '2023-08-01T06:00:00Z', net: 2000, tax: 0 });
    await db.quote.create({ data: { tenantId: alice.tenantId, number: `QT-${tag}`, title: 'Site', validUntil: new Date(), invoiceId: quoted.id } });

    const res = await report(2023);

    expect(res.body.currencies[0].services).toEqual([
      { name: 'Quoted work', invoiced: '2000.00' },
      { name: 'Domains', invoiced: '900.00' },
    ]);
  });

  it('puts a late-evening UTC invoice in the Indian day it belongs to, and offers the years that have invoices', async () => {
    const res = await report(2025);
    expect(res.body.currencies[0].months[0]).toMatchObject({ month: '2025-04', invoiced: '8260.00' });
    expect(res.body.years).toEqual(expect.arrayContaining([2024, 2025]));
  });

  it('shows each organisation only its own figures', async () => {
    const res = await report(2024, bob.token);
    expect(res.body.currencies).toHaveLength(1);
    expect(res.body.currencies[0].invoiced).toBe('8888.00');
  });

  it('downloads invoices and credit notes as CSV, with formulas disarmed', async () => {
    const res = await http().get('/api/v1/reports/transactions.csv?year=2024').set(auth(alice.token));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toBe('attachment; filename="transactions-2024-25.csv"');
    const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Date,Type,Number,Invoice,Status,Currency,Description,Taxable value,CGST,SGST,IGST,Other tax,Total');
    expect(lines).toHaveLength(5); // header, two INR invoices, one USD, one credit note
    expect(lines[1]).toBe(`2024-04-10,Invoice,T-${tag}-1,,PAID,INR,Website care,1000.00,90.00,90.00,0.00,0.00,1180.00`);
    expect(lines[2]).toContain(`,"'=HYPERLINK(""x"")",500.00,0.00,0.00,90.00,0.00,590.00`);
    expect(lines.at(-1)).toContain(`2024-06-15,Credit note,CNT-${tag}-`);
    expect(lines.at(-1)).toContain(`,T-${tag}-1,,INR,Test,-200.00,-18.00,-18.00,0.00,0.00,-236.00`);
  });

  it('needs a sensible year and a signed-in customer', async () => {
    expect((await report(1800)).status).toBe(400);
    expect((await http().get('/api/v1/reports/spending?year=2024')).status).toBe(401);
  });
});
