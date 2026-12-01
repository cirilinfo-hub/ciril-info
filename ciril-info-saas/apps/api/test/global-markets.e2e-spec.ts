import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { TEST_PASSWORD, cleanupUsers, createStaff, createTestApp, customer, lastEmail, platformDb, staffToken, testEmail, tokenFromLink } from './utils.js';

/** Selling outside India: country and currency per customer, local addresses, prices per currency, export invoices. */
describe('Global markets (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const tag = randomUUID().slice(0, 8);
  const emails: string[] = [];
  let admin: string;
  let planId: string;
  let india: Awaited<ReturnType<typeof customer>>;
  let profileBackup: unknown;
  const auTaxCode = `T${tag.slice(0, 6)}`;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;

  /** Signs up a customer in a country and returns their token and tenant. */
  async function signUp(label: string, country: string) {
    const email = testEmail(label);
    emails.push(email);
    await http().post(api('auth/register')).send({ firstName: label, lastName: 'Buyer', email, password: TEST_PASSWORD, organisationName: `Org ${label}`, acceptTerms: true, country }).expect(202);
    const mail = await lastEmail(db, email, 'verify-email');
    await http().post(api('auth/verify-email')).send({ token: tokenFromLink(mail!.data['link']!) });
    const login = await http().post(api('auth/login')).send({ email, password: TEST_PASSWORD, portal: 'customer' });
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
    return { email, tenantId: user.memberships[0]!.tenantId, token: login.body.accessToken as string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    const sa = await createStaff(db, 'SUPER_ADMIN', 'globalsa');
    emails.push(sa.email);
    admin = await staffToken(app, db, sa);
    india = await customer(app, db, 'global-in');
    emails.push(india.email);
    const category = await db.productCategory.upsert({ where: { slug: 'hosting' }, update: {}, create: { slug: 'hosting', name: 'Hosting' } });
    const product = await db.product.create({ data: { categoryId: category.id, slug: `t-glob-${tag}`, name: `Glob ${tag}`, type: 'WEB_HOSTING', status: 'PUBLISHED' } });
    const plan = await db.plan.create({ data: { productId: product.id, slug: `p-${tag}`, name: `Plan ${tag}`, status: 'PUBLISHED', isSample: true } });
    await db.pricingVersion.create({ data: { planId: plan.id, billingCycle: 'YEARLY', price: '1000.00', renewalPrice: '1000.00' } });
    planId = plan.id;
    const profile = await db.systemSetting.findUnique({ where: { key: 'company.profile' } });
    profileBackup = profile?.value ?? null;
  });

  afterAll(async () => {
    const tenants = await db.tenantMembership.findMany({ where: { user: { email: { in: emails } } }, select: { tenantId: true } });
    const ids = tenants.map((t) => t.tenantId);
    await db.quote.deleteMany({ where: { tenantId: { in: ids } } });
    await db.payment.deleteMany({ where: { tenantId: { in: ids } } });
    await db.invoice.deleteMany({ where: { tenantId: { in: ids } } });
    await db.subscription.deleteMany({ where: { tenantId: { in: ids } } });
    await db.outboxEvent.deleteMany({ where: { tenantId: { in: ids } } });
    await db.pricingVersion.deleteMany({ where: { planId } });
    await db.plan.deleteMany({ where: { id: planId } });
    await db.product.deleteMany({ where: { slug: `t-glob-${tag}` } });
    await db.taxRate.deleteMany({ where: { code: auTaxCode } });
    if (profileBackup) await db.systemSetting.update({ where: { key: 'company.profile' }, data: { value: profileBackup as object } });
    else await db.systemSetting.deleteMany({ where: { key: 'company.profile' } });
    await cleanupUsers(db, emails);
    await app.close();
  });

  it('publishes the markets we serve', async () => {
    const m = (await http().get(api('public/markets')).expect(200)).body as { country: string; currency: string; regions: { code: string }[] }[];
    expect(m.map((x) => `${x.country}:${x.currency}`)).toEqual(['IN:INR', 'US:USD', 'CA:CAD', 'AU:AUD']);
    expect(m.find((x) => x.country === 'CA')!.regions.map((r) => r.code)).toContain('ON');
  });

  it('a customer signs up in their country and is billed in its currency; addresses follow that country', async () => {
    const us = await signUp('glob-us', 'US');
    const org = (await http().get(api('organisation')).set(auth(us.token)).expect(200)).body;
    expect(org.customerAccount).toMatchObject({ country: 'US', currency: 'USD' });
    await http().post(api('auth/register')).send({ firstName: 'x', lastName: 'y', email: testEmail('glob-bad'), password: TEST_PASSWORD, organisationName: 'Bad', acceptTerms: true, country: 'FR' }).expect(400);

    // An Indian state code or PIN is not a US address.
    const bad = await http().post(api('organisation/addresses')).set(auth(us.token)).send({ line1: '1 Market St', city: 'San Francisco', stateCode: '27', postalCode: '411001' }).expect(400);
    expect(bad.body.error.message).toMatch(/state in United States/);
    expect(bad.body.error.message).toMatch(/ZIP code/);
    const ok = (await http().post(api('organisation/addresses')).set(auth(us.token)).send({ line1: '1 Market St', city: 'San Francisco', stateCode: 'ca', postalCode: '94105' }).expect(201)).body;
    expect(ok).toMatchObject({ country: 'US', stateCode: 'CA', state: 'California' });
    const states = (await http().get(api('organisation/addresses/states')).set(auth(us.token)).expect(200)).body as { code: string }[];
    expect(states.map((s) => s.code)).toContain('NY');

    // A Canadian postal code is tidied to "K1A 0B1".
    const ca = await signUp('glob-ca', 'CA');
    const caAddr = (await http().post(api('organisation/addresses')).set(auth(ca.token)).send({ line1: '24 Sussex Dr', city: 'Ottawa', stateCode: 'ON', postalCode: 'k1a0b1' }).expect(201)).body;
    expect(caAddr.postalCode).toBe('K1A 0B1');
  });

  it('prices are per currency: a plan sold only in INR is refused in USD until a USD price is added', async () => {
    const us = await signUp('glob-us2', 'US');
    await http().post(api('organisation/addresses')).set(auth(us.token)).send({ line1: '5 Main St', city: 'Austin', stateCode: 'TX', postalCode: '73301' }).expect(201);
    const refused = await http().post(api('orders/quote')).set(auth(us.token)).send({ planId, billingCycle: 'YEARLY' }).expect(409);
    expect(refused.body.error.code).toBe('NO_PRICE_IN_CURRENCY');

    await http().post(api(`admin/catalog/plans/${planId}/prices`)).set(auth(admin)).send({ billingCycle: 'YEARLY', currency: 'USD', price: 24, renewalPrice: 30 }).expect(201);
    await http().post(api(`admin/catalog/plans/${planId}/prices`)).set(auth(admin)).send({ billingCycle: 'YEARLY', currency: 'EUR', price: 24, renewalPrice: 30 }).expect(400);
    // The rupee price is still there: a new price replaces only its own currency.
    const current = await db.pricingVersion.findMany({ where: { planId, effectiveTo: null }, select: { currency: true } });
    expect(current.map((c) => c.currency).sort()).toEqual(['INR', 'USD']);
    const catalog = (await http().get(api('public/catalog')).expect(200)).body.data as { plans: { slug: string; prices: { currency: string }[] }[] }[];
    const plan = catalog.flatMap((p) => p.plans).find((p) => p.slug === `p-${tag}`);
    expect(plan?.prices.map((p) => p.currency).sort()).toEqual(['INR', 'USD']);

    // India still orders in rupees with GST.
    const inQuote = (await http().post(api('orders/quote')).set(auth(india.token)).send({ planId, billingCycle: 'YEARLY' }).expect(200)).body;
    expect(inQuote).toMatchObject({ currency: 'INR', subtotal: '1000.00', exportSale: false });
  });

  it('an order from abroad is an export: in USD, no Indian GST, and the LUT is printed', async () => {
    await db.systemSetting.upsert({
      where: { key: 'company.profile' },
      update: { value: { ...((profileBackup as object) ?? {}), brandName: 'Ciril Info', lut: { arn: 'AD330000000000X', validFrom: '2026-04-01', validTo: '2027-03-31' } } },
      create: { key: 'company.profile', value: { brandName: 'Ciril Info', lut: { arn: 'AD330000000000X', validFrom: '2026-04-01', validTo: '2027-03-31' } } },
    });
    const us = await signUp('glob-us3', 'US');
    await http().post(api('organisation/addresses')).set(auth(us.token)).send({ line1: '9 Elm St', city: 'Boston', stateCode: 'MA', postalCode: '02108' }).expect(201);
    await http().patch(api('organisation')).set(auth(us.token)).send({ taxId: 'not-an-ein' }).expect(400);
    await http().patch(api('organisation')).set(auth(us.token)).send({ taxId: '12-3456789' }).expect(200);
    const o = (await http().post(api('orders')).set(auth(us.token)).send({ planId, billingCycle: 'YEARLY' }).expect(201)).body;
    const inv = await db.invoice.findUniqueOrThrow({ where: { id: o.invoice.id } });
    expect(inv.currency).toBe('USD');
    expect(Number(inv.total)).toBe(24);
    expect(Number(inv.taxTotal)).toBe(0);
    const snap = inv.billingSnapshot as { tax: { export: boolean; lut: string; country: string }; buyer: { country: string; taxId: string; gstin: null } };
    expect(snap.tax).toMatchObject({ export: true, lut: 'AD330000000000X', country: 'US' });
    expect(snap.buyer).toMatchObject({ country: 'US', taxId: '12-3456789', gstin: null });

    // A card cannot be saved for a USD invoice (Razorpay saves cards in rupees only).
    const pay = await http().post(api(`invoices/${inv.id}/pay`)).set(auth(us.token)).send({ saveCard: true });
    expect([409]).toContain(pay.status);
    // Online domain orders stay in rupees for now.
    expect((await http().get(api(`domains/quote?domain=glob${tag}.com&years=1`)).set(auth(us.token))).body.error?.code).toBe('DOMAINS_INR_ONLY');

    // Now that it has an invoice, the country (and so the currency) is locked.
    expect((await http().patch(api('organisation')).set(auth(us.token)).send({ country: 'CA' }).expect(409)).body.error.code).toBe('COUNTRY_LOCKED');

    const checks = (await http().get(api('admin/readiness')).set(auth(admin)).expect(200)).body.checks as { key: string; status: string }[];
    expect(checks.find((c) => c.key === 'lut')?.status).toBe('ok');
  });

  it("charges the buyer's own tax once we are registered there (Australian GST)", async () => {
    const au = await signUp('glob-au', 'AU');
    // Before the first invoice the customer may still change country: the currency follows.
    await http().patch(api('organisation')).set(auth(au.token)).send({ country: 'CA' }).expect(200);
    await http().patch(api('organisation')).set(auth(au.token)).send({ country: 'AU' }).expect(200);
    expect((await db.customerAccount.findUniqueOrThrow({ where: { tenantId: au.tenantId } })).currency).toBe('AUD');
    await http().post(api('organisation/addresses')).set(auth(au.token)).send({ line1: '1 George St', city: 'Sydney', stateCode: 'NSW', postalCode: '2000' }).expect(201);
    await http().post(api(`admin/catalog/plans/${planId}/prices`)).set(auth(admin)).send({ billingCycle: 'YEARLY', currency: 'AUD', price: 40, renewalPrice: 45 }).expect(201);

    const before = (await http().post(api('orders/quote')).set(auth(au.token)).send({ planId, billingCycle: 'YEARLY' }).expect(200)).body;
    expect(before).toMatchObject({ currency: 'AUD', taxTotal: '0.00', exportSale: true });
    await db.taxRate.create({ data: { name: 'GST (Australia)', code: auTaxCode, rate: '10.000', country: 'AU', isDefault: true } });
    const after = (await http().post(api('orders/quote')).set(auth(au.token)).send({ planId, billingCycle: 'YEARLY' }).expect(200)).body;
    expect(after).toMatchObject({ currency: 'AUD', taxTotal: '4.00', total: '44.00', taxName: 'GST (Australia)' });
  });

  it('quotes are written in the customer currency and taxed by their country', async () => {
    const ca = await signUp('glob-ca2', 'CA');
    await http().post(api('organisation/addresses')).set(auth(ca.token)).send({ line1: '1 Bay St', city: 'Toronto', stateCode: 'ON', postalCode: 'M5J 2N1' }).expect(201);
    const q = (await http().post(api('admin/quotes')).set(auth(admin)).send({
      tenantId: ca.tenantId, title: 'Website', validUntil: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), billingCycle: null,
      items: [{ description: 'Website build', quantity: 1, unitPrice: 2000, recurring: false }],
    }).expect(201)).body;
    expect(q).toMatchObject({ currency: 'CAD', exportSale: true });
    expect(q.totals.first.total).toBe('2000.00');
    const preview = (await http().get(api(`admin/quotes/tax?tenantId=${ca.tenantId}`)).set(auth(admin)).expect(200)).body;
    expect(preview).toMatchObject({ currency: 'CAD', percent: 0, exportSale: true });
  });
});
