import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { creditBalances } from '../src/modules/billing/credit.js';
import { cleanupUsers, createStaff, createTestApp, customer, platformDb, staffToken } from './utils.js';

const DAY = 86_400_000;

/** Account credit on a domain invoice is not money received: the order can still be withdrawn, and the credit comes back. */
describe('Account credit on domain invoices (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const tld = `c${tag}x`;
  const emails: string[] = [];
  let alice: Awaited<ReturnType<typeof customer>>;
  let friend: Awaited<ReturnType<typeof customer>>;
  let admin: string;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;
  const activeDomain = (label: string) =>
    db.domain.create({ data: { tenantId: alice.tenantId, name: `${label}${tag}.${tld}`, tld, status: 'ACTIVE', registeredAt: new Date(Date.now() - 200 * DAY), expiresAt: new Date(Date.now() + 100 * DAY) } });
  /** Credit pays part of the invoice, then the card is declined for the rest. */
  const useCredit = async (invoiceId: string) => {
    await http().post(api(`invoices/${invoiceId}/pay`)).set(auth(alice.token)).send({ simulate: 'fail' }).expect(200);
    const inv = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(inv.status).toBe('PARTIALLY_PAID');
  };
  const available = async () => (await creditBalances(db, alice.tenantId)).find((b) => b.currency === 'INR')?.available;
  const statusOf = async (invoiceId: string) => (await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status;

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    alice = await customer(app, db, 'rcd-a');
    friend = await customer(app, db, 'rcd-f');
    const sa = await createStaff(db, 'SUPER_ADMIN', 'rcdsa');
    emails.push(alice.email, friend.email, sa.email);
    admin = await staffToken(app, db, sa);
    await db.tldPrice.create({ data: { tld, registerPrice: '800.00', renewPrice: '1000.00', transferPrice: '700.00' } });
    await http().post(api('organisation/addresses')).set(auth(alice.token)).send({ line1: '1 Road', city: 'Pune', stateCode: '27', postalCode: '411001' }).expect(201);
    await db.referral.create({ data: { referrerTenantId: alice.tenantId, referredTenantId: friend.tenantId, status: 'EARNED', currency: 'INR', creditAmount: '100.00', earnedAt: new Date() } });
  });

  // Each test starts with the whole credit: anything an earlier one left open is voided, which returns it.
  beforeEach(async () => {
    await db.invoice.updateMany({ where: { tenantId: alice.tenantId, status: { not: 'VOID' } }, data: { status: 'VOID' } });
  });

  afterAll(async () => {
    const where = { tenantId: { in: [alice?.tenantId, friend?.tenantId].filter(Boolean) as string[] } };
    await db.notification.deleteMany({ where: { type: 'domain.task', title: { contains: tag } } });
    await db.referral.deleteMany({ where: { referrerTenantId: { in: where.tenantId.in } } });
    await db.domainTransferOut.deleteMany({ where });
    await db.domainRenewal.deleteMany({ where });
    await db.domain.deleteMany({ where });
    await db.payment.deleteMany({ where });
    await db.invoice.deleteMany({ where });
    await db.outboxEvent.deleteMany({ where });
    await db.tldPrice.deleteMany({ where: { tld } });
    await cleanupUsers(db, emails);
    await db.$disconnect();
    await app.close();
  });

  it('an unpaid order with credit on it can still be cancelled, and the credit returns', async () => {
    const order = await http().post(api('domains/orders')).set(auth(alice.token)).send({ domain: `order${tag}.${tld}`, years: 1 }).expect(201);
    await useCredit(order.body.invoice.id);

    await http().post(api(`domains/${order.body.domain.id}/cancel`)).set(auth(alice.token)).expect(200);

    expect(await statusOf(order.body.invoice.id)).toBe('VOID');
    expect(await available()).toBe(10_000);
  });

  it('an unpaid renewal with credit on it can still be cancelled', async () => {
    const d = await activeDomain('renew');
    const ren = await http().post(api(`domains/${d.id}/renew`)).set(auth(alice.token)).send({ years: 1 }).expect(201);
    await useCredit(ren.body.invoice.id);

    await http().post(api(`domains/renewals/${ren.body.renewal.id}/cancel`)).set(auth(alice.token)).expect(200);

    expect(await statusOf(ren.body.invoice.id)).toBe('VOID');
    expect(await available()).toBe(10_000);
  });

  it('a renewal with only credit on it is voided when the domain leaves', async () => {
    const d = await activeDomain('leave');
    const ren = await http().post(api(`domains/${d.id}/renew`)).set(auth(alice.token)).send({ years: 1 }).expect(201);
    await useCredit(ren.body.invoice.id);
    await http().post(api(`domains/${d.id}/transfer-out`)).set(auth(alice.token)).send({}).expect(201);

    await http().post(api(`admin/domains/${d.id}/transfer-out/complete`)).set(auth(admin)).send({}).expect(200);

    expect(await statusOf(ren.body.invoice.id)).toBe('VOID');
    expect(await available()).toBe(10_000);
  });
});
