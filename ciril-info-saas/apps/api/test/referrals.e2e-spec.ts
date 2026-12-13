import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { ReferralRewardsService } from '../src/modules/referrals/referral-rewards.service.js';
import { cleanupUsers, createStaff, createTestApp, customer, lastEmail, platformDb, staffToken, TEST_PASSWORD, testEmail, tokenFromLink } from './utils.js';

const DAY = 86_400_000;

/** Referral links: 10% of a referred customer's first paid invoice becomes credit for the referrer after 30 days. */
describe('Referrals (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  let rewards: ReferralRewardsService;
  const tag = randomUUID().slice(0, 8);
  const emails: string[] = [];
  const tenants: string[] = [];
  let admin: string;
  let agent: string;
  let seq = 0;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;
  const ago = (days: number) => new Date(Date.now() - days * DAY);

  type Customer = Awaited<ReturnType<typeof customer>>;
  const newCustomer = async (label: string) => {
    const c = await customer(app, db, label);
    emails.push(c.email);
    tenants.push(c.tenantId);
    return c;
  };
  const summary = async (c: Customer) => {
    const res = await http().get(api('referrals')).set(auth(c.token));
    expect(res.status).toBe(200);
    return res.body as { code: string; link: string; credit: { currency: string; available: string; earned: string; used: string }[]; referrals: { status: string; creditAmount: string | null; currency: string | null }[] };
  };
  const available = async (c: Customer) => (await summary(c)).credit.find((x) => x.currency === 'INR')?.available ?? '0.00';

  /** Signs up through `code` (or none) and returns the new organisation's id. */
  const signUp = async (code: string | undefined, label: string) => {
    const email = testEmail(label);
    emails.push(email);
    const res = await http().post(api('auth/register')).send({ firstName: label, lastName: 'Friend', email, password: TEST_PASSWORD, organisationName: `Friend ${label}`, acceptTerms: true, referralCode: code });
    expect(res.status).toBe(202);
    const mail = await lastEmail(db, email, 'verify-email');
    await http().post(api('auth/verify-email')).send({ token: tokenFromLink(mail!.data['link']!) });
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
    tenants.push(user.memberships[0]!.tenantId);
    return { userId: user.id, tenantId: user.memberships[0]!.tenantId };
  };

  const invoice = (tenantId: string, o: { net: number; tax?: number; paidAt?: Date; currency?: string }) => {
    const total = o.net + (o.tax ?? 0);
    return db.invoice.create({
      data: {
        tenantId, number: `R-${tag}-${++seq}`, currency: o.currency ?? 'INR', subtotal: o.net, taxTotal: o.tax ?? 0, total,
        status: o.paidAt ? 'PAID' : 'ISSUED', amountPaid: o.paidAt ? total : 0, issuedAt: o.paidAt ?? new Date(), paidAt: o.paidAt ?? null, dueAt: new Date(Date.now() + 7 * DAY),
      },
    });
  };
  /** A referrer holding `net / 10` rupees of credit. */
  const withCredit = async (label: string, net: number) => {
    const referrer = await newCustomer(label);
    const friend = await signUp((await summary(referrer)).code, `${label}f`);
    await invoice(friend.tenantId, { net, paidAt: ago(31) });
    await rewards.settle();
    return referrer;
  };
  const pay = (c: Customer, invoiceId: string, body: object = {}) => http().post(api(`invoices/${invoiceId}/pay`)).set(auth(c.token)).send(body);
  const payments = (invoiceId: string) => db.payment.findMany({ where: { invoiceId }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    rewards = app.get(ReferralRewardsService);
    const sa = await createStaff(db, 'SUPER_ADMIN', 'refsa');
    const ag = await createStaff(db, 'SUPPORT_AGENT', 'refagent');
    emails.push(sa.email, ag.email);
    [admin, agent] = await Promise.all([staffToken(app, db, sa), staffToken(app, db, ag)]);
  });

  afterAll(async () => {
    const where = { tenantId: { in: tenants } };
    await db.referral.deleteMany({ where: { OR: [{ referrerTenantId: { in: tenants } }, { referredTenantId: { in: tenants } }] } });
    await db.creditNote.deleteMany({ where });
    await db.refund.deleteMany({ where });
    await db.payment.deleteMany({ where });
    await db.invoice.deleteMany({ where });
    await cleanupUsers(db, emails);
    await db.$disconnect();
    await app.close();
  });

  it('gives each organisation one link that stays the same', async () => {
    const a = await newCustomer('ref-link');
    const first = await summary(a);
    expect(first.code).toMatch(/^[A-Z0-9]{8}$/);
    expect(first.link).toMatch(new RegExp(`/register\\?ref=${first.code}$`));
    expect((await summary(a)).code).toBe(first.code);
    expect(first.referrals).toEqual([]);
  });

  it('records a sign-up through the link, without telling the referrer who it was', async () => {
    const a = await newCustomer('ref-rec');
    await signUp((await summary(a)).code.toLowerCase(), 'ref-recf');

    const res = await http().get(api('referrals')).set(auth(a.token));

    expect(res.body.referrals).toHaveLength(1);
    expect(res.body.referrals[0]).toMatchObject({ status: 'PENDING', creditAmount: null });
    expect(JSON.stringify(res.body)).not.toContain('Friend ref-recf');
  });

  it('ignores an unknown code', async () => {
    const friend = await signUp('NOSUCHCD', 'ref-bad');
    expect(await db.referral.count({ where: { referredTenantId: friend.tenantId } })).toBe(0);
  });

  it('credits 10% of the first paid invoice before tax, only after 30 days', async () => {
    const a = await newCustomer('ref-earn');
    const code = (await summary(a)).code;
    const early = await signUp(code, 'ref-early');
    const due = await signUp(code, 'ref-due');
    await invoice(early.tenantId, { net: 5000, tax: 900, paidAt: ago(29) });
    await invoice(due.tenantId, { net: 1000, tax: 180, paidAt: ago(31) });
    await invoice(due.tenantId, { net: 9000, paidAt: ago(30.5) }); // later invoices earn nothing

    await rewards.settle();
    await rewards.settle();

    const s = await summary(a);
    expect(s.credit).toEqual([{ currency: 'INR', earned: '100.00', used: '0.00', available: '100.00' }]);
    expect(s.referrals.map((r) => r.status).sort()).toEqual(['EARNED', 'PENDING']);
    expect(await db.notification.count({ where: { userId: a.userId, type: 'referral.earned' } })).toBe(1);
  });

  it('gives nothing when the invoice was refunded, or the two organisations share a person', async () => {
    const a = await newCustomer('ref-none');
    const code = (await summary(a)).code;
    const refunded = await signUp(code, 'ref-refunded');
    const own = await signUp(code, 'ref-own');
    const paid = await invoice(refunded.tenantId, { net: 1000, paidAt: ago(31) });
    const payment = await db.payment.create({ data: { tenantId: refunded.tenantId, invoiceId: paid.id, provider: 'MANUAL', status: 'PARTIALLY_REFUNDED', amount: 1000, idempotencyKey: randomUUID() } });
    await db.refund.create({ data: { tenantId: refunded.tenantId, invoiceId: paid.id, paymentId: payment.id, amount: 1, reason: 'Test', status: 'SUCCEEDED' } });
    await invoice(own.tenantId, { net: 1000, paidAt: ago(31) });
    const role = await db.role.findUniqueOrThrow({ where: { key: 'CUSTOMER' } });
    // Someone else who works in both organisations.
    const both = await newCustomer('ref-both');
    await db.tenantMembership.createMany({ data: [a.tenantId, own.tenantId].map((tenantId) => ({ tenantId, userId: both.userId, roleId: role.id })) });

    await rewards.settle();

    expect((await summary(a)).referrals.map((r) => r.status)).toEqual(['CANCELLED', 'CANCELLED']);
    expect((await summary(a)).credit).toEqual([]);
  });

  it('takes credit off the next payment, leaving the invoice and its tax as they were', async () => {
    const a = await withCredit('ref-use', 1000);
    const bill = await invoice(a.tenantId, { net: 1000, tax: 180 });
    const shown = await http().get(api(`invoices/${bill.id}`)).set(auth(a.token));
    expect(shown.body.credit).toBe('100.00');

    const res = await pay(a, bill.id);

    expect(res.status).toBe(200);
    expect(res.body.invoice).toMatchObject({ status: 'PAID', total: '1180', taxTotal: '180' });
    expect((await payments(bill.id)).map((p) => [p.provider, p.status, p.amount.toFixed(2)])).toEqual([['CREDIT', 'SUCCEEDED', '100.00'], ['MOCK', 'SUCCEEDED', '1080.00']]);
    expect(await available(a)).toBe('0.00');
  });

  it('settles an invoice the credit covers in full, without charging anything', async () => {
    const a = await withCredit('ref-full', 5000);
    const bill = await invoice(a.tenantId, { net: 300 });

    const res = await pay(a, bill.id);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('SUCCEEDED');
    expect(res.body.invoice.status).toBe('PAID');
    expect((await payments(bill.id)).map((p) => p.provider)).toEqual(['CREDIT']);
    expect(await available(a)).toBe('200.00');
  });

  it('gives the credit back when a part-paid invoice is voided', async () => {
    const a = await withCredit('ref-void', 1000);
    const bill = await invoice(a.tenantId, { net: 500 });
    const failed = await pay(a, bill.id, { simulate: 'fail' });
    expect(failed.body.status).toBe('FAILED');
    expect((await db.invoice.findUniqueOrThrow({ where: { id: bill.id } })).status).toBe('PARTIALLY_PAID');
    expect(await available(a)).toBe('0.00');

    const res = await http().post(api(`admin/invoices/${bill.id}/void`)).set(auth(admin)).send({ reason: 'Raised by mistake' });

    expect(res.status).toBe(200);
    expect(await available(a)).toBe('100.00');
  });

  it('gives the credit back, not money, when a credit payment is refunded', async () => {
    const a = await withCredit('ref-back', 1000);
    const bill = await invoice(a.tenantId, { net: 100 });
    await pay(a, bill.id);

    const res = await http().post(api(`admin/invoices/${bill.id}/refunds`)).set(auth(admin)).send({ reason: 'Service cancelled' });

    expect(res.status).toBe(200);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: bill.id } })).status).toBe('REFUNDED');
    expect(await available(a)).toBe('100.00');
  });

  it('does not spend rupee credit on a dollar invoice', async () => {
    const a = await withCredit('ref-usd', 1000);
    const bill = await invoice(a.tenantId, { net: 50, currency: 'USD' });
    await pay(a, bill.id);
    expect((await payments(bill.id)).map((p) => p.provider)).toEqual(['MOCK']);
    expect(await available(a)).toBe('100.00');
  });

  it('lets billing staff see referrals and cancel one', async () => {
    const a = await withCredit('ref-staff', 1000);
    const list = await http().get(api('admin/referrals?pageSize=100')).set(auth(admin));
    expect(list.status).toBe(200);
    const row = (list.body.data as { id: string; referrer: { id: string }; status: string }[]).find((r) => r.referrer.id === a.tenantId)!;
    expect(row.status).toBe('EARNED');

    expect((await http().post(api(`admin/referrals/${row.id}/cancel`)).set(auth(agent)).send({ reason: 'Not allowed' })).status).toBe(403);
    expect((await http().post(api(`admin/referrals/${row.id}/cancel`)).set(auth(admin)).send({ reason: 'Same business' })).status).toBe(200);

    expect(await available(a)).toBe('0.00');
    expect(await db.auditLog.count({ where: { action: 'referral.cancel', entityId: row.id } })).toBe(1);
  });
});
