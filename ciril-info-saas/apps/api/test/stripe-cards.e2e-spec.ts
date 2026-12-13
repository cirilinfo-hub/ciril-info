import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { vi } from 'vitest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { BillingLifecycleService } from '../src/modules/billing/billing-lifecycle.service.js';
import { cleanupUsers, createTestApp, customer, lastEmail, platformDb } from './utils.js';
import { FakeStripe, stripeSignature } from './support/fake-stripe.js';

/** Cards saved at Stripe (international cards), with the main provider in test mode. Set before any import reads it. */
const { SECRET_KEY, WEBHOOK_SECRET, PORT } = vi.hoisted(() => {
  const c = { SECRET_KEY: 'sk_test_cards', WEBHOOK_SECRET: 'whsec_cards', PORT: 43931 };
  Object.assign(process.env, { PAYMENT_PROVIDER: 'mock', STRIPE_SECRET_KEY: c.SECRET_KEY, STRIPE_WEBHOOK_SECRET: c.WEBHOOK_SECRET, STRIPE_API_BASE: `http://127.0.0.1:${c.PORT}`, CARD_AUTOPAY_MAX_AMOUNT: '15000' });
  return c;
});
const DAY = 86_400_000;

type Who = Awaited<ReturnType<typeof customer>>;

describe('Saved cards through Stripe (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  let lifecycle: BillingLifecycleService;
  const fake = new FakeStripe(PORT, SECRET_KEY);
  const tag = randomUUID().slice(0, 8);
  const people: Who[] = [];
  let planId: string;

  const http = () => request(app.getHttpServer());
  const auth = (w: Who) => ({ Authorization: `Bearer ${w.token}` });
  const api = (p: string) => `/api/v1/${p}`;

  async function newCustomer(label: string) {
    const w = await customer(app, db, `${label}-${tag}`);
    people.push(w);
    await http().post(api('organisation/addresses')).set(auth(w)).send({ line1: '1 Card Street', city: 'Pune', stateCode: '27', postalCode: '411001' }).expect(201);
    return w;
  }
  async function order(w: Who) {
    const o = await http().post(api('orders')).set(auth(w)).send({ planId, billingCycle: 'YEARLY' }).expect(201);
    const inv = await db.invoice.findUniqueOrThrow({ where: { id: o.body.invoice.id } });
    return { invoiceId: inv.id, subscriptionId: o.body.subscriptionId as string, paise: Math.round(Number(inv.total.toString()) * 100) };
  }
  const sessionAt = (url: string) => [...fake.sessions.values()].find((s) => s.url === url)!;
  const view = async (w: Who) => (await http().get(api('billing/saved-card')).set(auth(w)).expect(200)).body as { available: boolean; stripe: boolean; card: Record<string, unknown> | null };
  const cardRow = (w: Who) => db.savedCard.findFirstOrThrow({ where: { tenantId: w.tenantId, status: 'ACTIVE' } });
  /** Pays an invoice on Stripe's page with "save this card" ticked, and comes back. */
  async function payAndSave(w: Who, invoiceId: string) {
    const r = await http().post(api(`invoices/${invoiceId}/pay`)).set(auth(w)).send({ gateway: 'STRIPE', saveCard: true }).expect(200);
    const s = fake.pay(sessionAt(r.body.redirectUrl as string).id);
    const back = await http().post(api(`invoices/${invoiceId}/confirm-stripe`)).set(auth(w)).send({ sessionId: s.id }).expect(200);
    expect(back.body.status).toBe('SUCCEEDED');
    return s;
  }
  const startSetup = async (w: Who) => sessionAt((await http().post(api('billing/saved-card/setup')).set(auth(w)).expect(200)).body.redirectUrl as string);
  const confirmSetup = (w: Who, sessionId: string) => http().post(api('billing/saved-card/confirm')).set(auth(w)).send({ sessionId });
  async function saveWithoutPaying(w: Who, card?: { last4: string; brand?: string }) {
    const s = await startSetup(w);
    const { method } = fake.completeSetup(s.id, card);
    await confirmSetup(w, s.id).expect(200);
    return method;
  }
  function webhook(type: string, object: object) {
    const raw = JSON.stringify({ id: `evt_sc_${randomUUID().slice(0, 10)}`, type, data: { object } });
    return http().post('/api/v1/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', stripeSignature(WEBHOOK_SECRET, raw)).send(raw);
  }
  /** An organisation with an active service and a card saved at Stripe, its renewal invoice issued at t0, due three days later. */
  async function renewingWithCard(label: string) {
    const w = await newCustomer(label);
    const first = await order(w);
    await payAndSave(w, first.invoiceId);
    const t0 = new Date();
    await db.subscription.update({ where: { id: first.subscriptionId }, data: { currentPeriodEnd: new Date(t0.getTime() + 3 * DAY) } });
    await lifecycle.run(t0);
    const renewal = await db.invoice.findFirstOrThrow({ where: { subscriptionId: first.subscriptionId, id: { not: first.invoiceId } } });
    return { w, t0, renewal, paise: Math.round(Number(renewal.total.toString()) * 100), card: await cardRow(w) };
  }
  const at = (t0: Date, days: number, minutes = 1) => new Date(t0.getTime() + days * DAY + minutes * 60_000);
  const chargesFor = (invoiceId: string) => db.payment.findMany({ where: { invoiceId, savedCardId: { not: null } }, orderBy: { createdAt: 'asc' } });
  const invoiceStatus = async (id: string) => (await db.invoice.findUniqueOrThrow({ where: { id } })).status;
  const intentFor = (ref: string) => [...fake.intents.values()].find((i) => i.metadata['orderRef'] === ref)!;

  beforeAll(async () => {
    await fake.start();
    app = await createTestApp();
    db = platformDb();
    lifecycle = app.get(BillingLifecycleService);
    const category = await db.productCategory.upsert({ where: { slug: 'hosting' }, update: {}, create: { slug: 'hosting', name: 'Hosting' } });
    const product = await db.product.create({ data: { categoryId: category.id, slug: `t-scard-prod-${tag}`, name: `Stripe cards ${tag}`, type: 'WEB_HOSTING', status: 'PUBLISHED' } });
    const plan = await db.plan.create({ data: { productId: product.id, slug: `t-scard-plan-${tag}`, name: `Stripe card plan ${tag}`, status: 'PUBLISHED', isSample: true } });
    planId = plan.id;
    await db.pricingVersion.create({ data: { planId, billingCycle: 'YEARLY', price: '1000.00', renewalPrice: '1000.00' } });
  });

  afterAll(async () => {
    const tenantIds = people.map((p) => p.tenantId);
    await db.payment.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.savedCard.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.invoice.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.subscription.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.paymentWebhook.deleteMany({ where: { eventId: { startsWith: 'evt_sc_' } } });
    await db.outboxEvent.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.pricingVersion.deleteMany({ where: { planId } });
    await db.plan.deleteMany({ where: { id: planId } });
    await db.product.deleteMany({ where: { slug: `t-scard-prod-${tag}` } });
    await cleanupUsers(db, people.map((p) => p.email));
    await app.close();
    fake.stop();
  });

  describe('saving a card', () => {
    it('paying with “save this card” keeps the card at Stripe for later, and we keep only what names it', async () => {
      const w = await newCustomer('pay');
      const o = await order(w);
      const r = await http().post(api(`invoices/${o.invoiceId}/pay`)).set(auth(w)).send({ gateway: 'STRIPE', saveCard: true }).expect(200);
      const s = sessionAt(r.body.redirectUrl as string);
      expect(s.form.get('payment_intent_data[setup_future_usage]')).toBe('off_session');
      expect(s.form.get('customer')).toMatch(/^cus_/);
      expect(s.form.get('customer_email')).toBeNull(); // Stripe refuses both
      expect(fake.customers.get(s.customer!)!.get('email')).toBe(w.email);

      fake.pay(s.id, { brand: 'mastercard', last4: '5555' });
      await http().post(api(`invoices/${o.invoiceId}/confirm-stripe`)).set(auth(w)).send({ sessionId: s.id }).expect(200);
      const v = await view(w);
      expect(v).toMatchObject({ stripe: true, card: { status: 'ACTIVE', network: 'Mastercard', last4: '5555', expiryMonth: 12, expiryYear: 2032, autoPay: true, maxAmount: '15000' } });
      expect(JSON.stringify(v)).not.toContain('pm_');
      expect(await cardRow(w)).toMatchObject({ provider: 'STRIPE', providerCustomerId: s.customer });
      // Stripe's customer is remembered apart from the main provider's.
      expect(await db.customerAccount.findUniqueOrThrow({ where: { tenantId: w.tenantId } })).toMatchObject({ stripeCustomerId: s.customer, paymentCustomerId: null });
    });

    it('paying without ticking it saves nothing', async () => {
      const w = await newCustomer('nosave');
      const o = await order(w);
      const r = await http().post(api(`invoices/${o.invoiceId}/pay`)).set(auth(w)).send({ gateway: 'STRIPE' }).expect(200);
      const s = fake.pay(sessionAt(r.body.redirectUrl as string).id);
      await http().post(api(`invoices/${o.invoiceId}/confirm-stripe`)).set(auth(w)).send({ sessionId: s.id }).expect(200);
      expect((await view(w)).card).toBeNull();
    });

    it('a card can be saved without paying anything, and counts only once Stripe says it was entered', async () => {
      const w = await newCustomer('setup');
      const other = await newCustomer('setup-other');
      const s = await startSetup(w);
      expect(s.mode).toBe('setup');
      expect(s.customer).toMatch(/^cus_/);
      expect(s.form.get('success_url')).toMatch(/\/invoices\?card=success&session=\{CHECKOUT_SESSION_ID\}$/);
      expect((await confirmSetup(w, s.id).expect(200)).body.card).toBeNull();

      fake.completeSetup(s.id);
      await confirmSetup(other, s.id).expect(404); // another organisation's page is not theirs to claim
      expect((await view(other)).card).toBeNull();
      expect((await confirmSetup(w, s.id).expect(200)).body.card).toMatchObject({ status: 'ACTIVE', network: 'Visa', last4: '4242' });
      expect(await db.notification.count({ where: { userId: w.userId, type: 'card.saved' } })).toBe(1);
      expect(await db.payment.count({ where: { tenantId: w.tenantId } })).toBe(0);
    });

    it('Stripe’s webhook saves the card even if the customer never comes back', async () => {
      const w = await newCustomer('hook');
      const s = await startSetup(w);
      fake.completeSetup(s.id);
      await webhook('checkout.session.completed', { id: s.id, mode: 'setup', status: 'complete', payment_status: 'no_payment_required', customer: s.customer, setup_intent: s.setup_intent }).expect(200);
      expect((await view(w)).card).toMatchObject({ status: 'ACTIVE', last4: '4242' });
    });

    it('a new card replaces the old one, and removing it detaches it at Stripe', async () => {
      const w = await newCustomer('replace');
      const first = await saveWithoutPaying(w, { last4: '1111' });
      const second = await saveWithoutPaying(w, { last4: '2222' });
      expect((await view(w)).card).toMatchObject({ last4: '2222' });
      expect(fake.methods.get(first.id)!.customer).toBeNull();
      expect(await db.savedCard.findFirstOrThrow({ where: { providerTokenId: first.id } })).toMatchObject({ status: 'REMOVED' });

      expect((await http().delete(api('billing/saved-card')).set(auth(w)).expect(200)).body.card).toBeNull();
      expect(fake.methods.get(second.id)!.customer).toBeNull();
    });

    it('outside India a card has no rupee limit', async () => {
      const w = await newCustomer('abroad');
      await db.customerAccount.update({ where: { tenantId: w.tenantId }, data: { country: 'US', currency: 'USD' } });
      await saveWithoutPaying(w);
      expect((await view(w)).card).toMatchObject({ status: 'ACTIVE', maxAmount: null });
    });
  });

  describe('automatic renewal payments', () => {
    it('charges the card at Stripe without the customer, once, and renews the service', async () => {
      const r = await renewingWithCard('auto');
      expect((await lastEmail(db, r.w.email, 'renewal-invoice'))?.data['autoPay']).toMatchObject({ card: 'Visa ending 4242' });
      await lifecycle.run(at(r.t0, 2));
      const [charge] = await chargesFor(r.renewal.id);
      expect(charge).toMatchObject({ provider: 'STRIPE', status: 'SUCCEEDED' });
      const intent = intentFor(charge!.providerOrderId!);
      expect(Object.fromEntries(intent.form)).toMatchObject({ amount: String(r.paise), currency: 'inr', customer: r.card.providerCustomerId, payment_method: r.card.providerTokenId, off_session: 'true', confirm: 'true' });
      expect(charge!.providerPaymentId).toBe(intent.id);
      expect(await invoiceStatus(r.renewal.id)).toBe('PAID');
      await lifecycle.run(at(r.t0, 2, 5));
      expect(await chargesFor(r.renewal.id)).toHaveLength(1);
      expect((await lastEmail(db, r.w.email, 'autopay-succeeded'))?.data).toMatchObject({ number: r.renewal.number, card: 'Visa ending 4242' });
    });

    it('when the bank wants the customer to confirm, nothing is taken and they are asked to pay it', async () => {
      const r = await renewingWithCard('confirmme');
      fake.needsConfirmation.add(r.card.providerTokenId);
      await lifecycle.run(at(r.t0, 2));
      const [charge] = await chargesFor(r.renewal.id);
      expect(charge).toMatchObject({ status: 'FAILED', failureReason: expect.stringContaining('confirm') });
      expect(await invoiceStatus(r.renewal.id)).not.toBe('PAID');
      expect(await db.notification.count({ where: { userId: r.w.userId, type: 'autopay.failed' } })).toBe(1);
    });

    it('a charge still processing is finished by the webhook; other payment intents are left alone', async () => {
      const r = await renewingWithCard('processing');
      fake.processingNext = true;
      await lifecycle.run(at(r.t0, 2));
      const [charge] = await chargesFor(r.renewal.id);
      expect(charge).toMatchObject({ status: 'PENDING' });
      const intent = intentFor(charge!.providerOrderId!);
      const object = { id: intent.id, status: 'succeeded', amount: r.paise, amount_received: r.paise, currency: 'inr' };
      await webhook('payment_intent.succeeded', { ...object, metadata: {} }).expect(200);
      expect(await invoiceStatus(r.renewal.id)).not.toBe('PAID');
      await webhook('payment_intent.succeeded', { ...object, metadata: intent.metadata }).expect(200);
      expect(await invoiceStatus(r.renewal.id)).toBe('PAID');
    });

    it('a charge whose answer was lost is found again and settled, not repeated', async () => {
      const r = await renewingWithCard('lost');
      fake.loseNextAnswer = true;
      // The job's lookup of open payments runs after the charging, and the clock here is days ahead: one run does both.
      await lifecycle.run(at(r.t0, 2));
      expect(fake.loseNextAnswer).toBe(false); // the answer really was lost
      const charges = await chargesFor(r.renewal.id);
      expect(charges).toHaveLength(1);
      expect(charges[0]).toMatchObject({ status: 'SUCCEEDED', providerPaymentId: intentFor(charges[0]!.providerOrderId!).id });
      expect(await invoiceStatus(r.renewal.id)).toBe('PAID');
      await lifecycle.run(at(r.t0, 3, 2));
      expect([...fake.intents.values()].filter((i) => i.metadata['orderRef'] === charges[0]!.providerOrderId)).toHaveLength(1);
    });
  });
});
