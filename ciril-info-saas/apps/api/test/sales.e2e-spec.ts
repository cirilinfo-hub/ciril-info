import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { BillingLifecycleService } from '../src/modules/billing/billing-lifecycle.service.js';
import { AdminQuotesService } from '../src/modules/sales/admin-quotes.service.js';
import { FollowUpRemindersService } from '../src/modules/sales/follow-up-reminders.service.js';
import { cleanupUsers, createStaff, createTestApp, customer, lastEmail, platformDb, staffToken, testEmail } from './utils.js';

const DAY = 86_400_000;
const istDay = (at: Date) => new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** From a website enquiry to paid work: follow-up, converting to a customer, and quotes that become invoices. */
describe('Enquiry follow-up and quotes (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const tag = randomUUID().slice(0, 8);
  const emails: string[] = [];
  const inquiryEmails: string[] = [];
  const createdTenants: string[] = [];
  let alice: Awaited<ReturnType<typeof customer>>;
  let bob: Awaited<ReturnType<typeof customer>>;
  let admin: string;
  let finance: string;
  let agent: string;
  let agentId: string;
  let financeId: string;
  let taxPercent = 0;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;
  const inquiry = (over: object = {}) => {
    const email = `enq-${tag}-${inquiryEmails.length}@example.test`;
    inquiryEmails.push(email);
    return db.contactInquiry.create({ data: { name: 'Asha Rao', email, company: 'Rao Textiles', service: 'Web design', message: 'We need a new website.', ...over } });
  };
  const validUntil = () => istDay(new Date(Date.now() + 14 * DAY));
  const quoteBody = (over: object = {}) => ({
    tenantId: alice.tenantId, title: `Website and SEO ${tag}`, notes: 'Five pages, two rounds of changes.', validUntil: validUntil(), billingCycle: 'MONTHLY',
    items: [
      { description: 'Website design and build', sacCode: '998314', quantity: 1, unitPrice: 25000, recurring: false },
      { description: 'SEO retainer', quantity: 1, unitPrice: 8000, recurring: true },
    ],
    ...over,
  });
  const withTax = (rupees: number) => (rupees + Math.round(rupees * taxPercent) / 100).toFixed(2);

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    alice = await customer(app, db, 'sales-a');
    bob = await customer(app, db, 'sales-b');
    const sa = await createStaff(db, 'SUPER_ADMIN', 'salessa');
    const fin = await createStaff(db, 'FINANCE_ADMIN', 'salesfin');
    const ag = await createStaff(db, 'SUPPORT_AGENT', 'salesagent');
    agentId = ag.id;
    financeId = fin.id;
    emails.push(alice.email, bob.email, sa.email, fin.email, ag.email);
    [admin, finance, agent] = await Promise.all([staffToken(app, db, sa), staffToken(app, db, fin), staffToken(app, db, ag)]);
    await http().post(api('organisation/addresses')).set(auth(alice.token)).send({ line1: '1 Test Street', city: 'Chennai', stateCode: '33', postalCode: '600001' }).expect(201);
    const tax = await db.taxRate.findFirst({ where: { isActive: true, isDefault: true, country: 'IN' }, orderBy: { createdAt: 'desc' } });
    taxPercent = tax ? Number(tax.rate.toString()) : 0;
  });

  afterAll(async () => {
    const tenantIds = [alice?.tenantId, bob?.tenantId, ...createdTenants].filter(Boolean) as string[];
    await db.quote.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.payment.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.invoice.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.subscription.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.outboxEvent.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.contactInquiry.deleteMany({ where: { email: { in: inquiryEmails } } });
    await db.notification.deleteMany({ where: { type: { in: ['inquiry.follow_up', 'inquiry.assigned', 'quote.accepted', 'quote.declined', 'quote.expired'] }, userId: { in: [agentId, financeId] } } });
    await db.tenant.deleteMany({ where: { id: { in: createdTenants } } });
    await cleanupUsers(db, emails);
    await app.close();
  });

  describe('enquiry follow-up', () => {
    it('assigns, schedules a follow-up and keeps notes, and lists due follow-ups first', async () => {
      const q = await inquiry();
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({ assignedToId: agentId, nextFollowUpOn: istDay(new Date()) }).expect(204);
      // Someone who cannot see enquiries cannot be given one.
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({ assignedToId: financeId }).expect(400);
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({ nextFollowUpOn: '2026-02-31' }).expect(400);
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({}).expect(400);

      const note = await http().post(api(`admin/inquiries/${q.id}/notes`)).set(auth(agent)).send({ body: 'Called. Wants a quote by Friday.' }).expect(201);
      expect(note.body.author.id).toBe(agentId);
      await http().post(api(`admin/inquiries/${q.id}/notes`)).set(auth(agent)).send({ body: '   ' }).expect(400);

      const detail = (await http().get(api(`admin/inquiries/${q.id}`)).set(auth(agent)).expect(200)).body;
      expect(detail).not.toHaveProperty('ipAddress');
      expect(detail.status).toBe('CONTACTED'); // a first note means someone was in touch
      expect(detail.assignedTo.id).toBe(agentId);
      expect(detail.nextFollowUpOn).toBe(istDay(new Date()));
      expect(detail.notes).toHaveLength(1);

      const mine = (await http().get(api(`admin/inquiries?assigned=me&due=true&search=${q.email}`)).set(auth(agent)).expect(200)).body;
      expect(mine.data.map((r: { id: string }) => r.id)).toEqual([q.id]);
      expect(mine.due).toBeGreaterThanOrEqual(1);
      const assignees = (await http().get(api('admin/inquiries/assignees')).set(auth(agent)).expect(200)).body as { id: string }[];
      expect(assignees.map((a) => a.id)).toContain(agentId);
      expect(assignees.map((a) => a.id)).not.toContain(financeId);
    });

    it('still accepts the old status-only change', async () => {
      const q = await inquiry();
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({ status: 'SPAM' }).expect(204);
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({ status: 'DELETED' }).expect(400);
      expect((await db.contactInquiry.findUniqueOrThrow({ where: { id: q.id } })).status).toBe('SPAM');
    });

    it('reminds the assignee once on the day, and again only when the date changes', async () => {
      const q = await inquiry({ assignedToId: agentId, nextFollowUpAt: new Date(Date.now() - 60_000) });
      const closed = await inquiry({ status: 'CLOSED', assignedToId: agentId, nextFollowUpAt: new Date(Date.now() - 60_000) });
      const reminders = app.get(FollowUpRemindersService);
      const count = () => db.notification.count({ where: { userId: agentId, type: 'inquiry.follow_up', link: `/inquiries?open=${q.id}` } });
      await reminders.run();
      await reminders.run();
      expect(await count()).toBe(1);
      expect(await db.notification.count({ where: { type: 'inquiry.follow_up', link: `/inquiries?open=${closed.id}` } })).toBe(0);
      // A new date re-arms it; when that day comes there is one more reminder.
      const tomorrow = istDay(new Date(Date.now() + DAY));
      await http().patch(api(`admin/inquiries/${q.id}`)).set(auth(agent)).send({ nextFollowUpOn: tomorrow }).expect(204);
      await reminders.run();
      expect(await count()).toBe(1);
      await reminders.run(new Date(Date.now() + 2 * DAY));
      expect(await count()).toBe(2);
    });
  });

  describe('converting an enquiry to a customer', () => {
    it('needs customer-management rights', async () => {
      const q = await inquiry();
      await http().post(api(`admin/inquiries/${q.id}/convert`)).set(auth(agent)).send({ organisationName: 'Rao Textiles', owner: { email: q.email, firstName: 'Asha', lastName: 'Rao' } }).expect(403);
    });

    it('creates the organisation, invites its owner and links the enquiry, once', async () => {
      const q = await inquiry();
      const owner = testEmail('sales-owner');
      emails.push(owner);
      const r = (await http().post(api(`admin/inquiries/${q.id}/convert`)).set(auth(admin)).send({ organisationName: `Rao Textiles ${tag}`, owner: { email: owner, firstName: 'Asha', lastName: 'Rao' }, phone: '+91 98400 00000' }).expect(200)).body;
      createdTenants.push(r.tenantId);
      expect(r.ownerInvited).toBe(true);
      expect(await lastEmail(db, owner, 'invitation')).toBeTruthy();
      const after = await db.contactInquiry.findUniqueOrThrow({ where: { id: q.id } });
      expect(after).toMatchObject({ tenantId: r.tenantId, status: 'QUALIFIED' });
      await http().post(api(`admin/inquiries/${q.id}/convert`)).set(auth(admin)).send({ tenantId: alice.tenantId }).expect(409);
    });

    it('suggests and links an existing customer with the same email', async () => {
      const q = await inquiry({ email: alice.email });
      const detail = (await http().get(api(`admin/inquiries/${q.id}`)).set(auth(admin)).expect(200)).body;
      expect(detail.matches.map((m: { id: string }) => m.id)).toContain(alice.tenantId);
      await http().post(api(`admin/inquiries/${q.id}/convert`)).set(auth(admin)).send({ tenantId: alice.tenantId }).expect(200);
      expect((await db.contactInquiry.findUniqueOrThrow({ where: { id: q.id } })).tenantId).toBe(alice.tenantId);
      expect((await http().get(api(`admin/inquiries/${q.id}`)).set(auth(admin)).expect(200)).body.matches).toEqual([]);
    });
  });

  describe('quotes', () => {
    const create = (body: object, token = finance) => http().post(api('admin/quotes')).set(auth(token)).send(body);

    it('only billing staff write quotes, and the lines must make sense', async () => {
      await create(quoteBody(), agent).expect(403);
      await create(quoteBody(), alice.token).expect(403);
      expect((await create(quoteBody({ billingCycle: null })).expect(400)).body.error.message).toMatch(/how often/);
      await create(quoteBody({ items: [] })).expect(400);
      await create(quoteBody({ validUntil: '2020-01-01' })).expect(400);
      await create(quoteBody({ items: [{ description: 'x', quantity: 1, unitPrice: 12.345, recurring: false }], billingCycle: null })).expect(400);
      await create(quoteBody({ tenantId: randomUUID() })).expect(404);
    });

    it('keeps drafts from the customer, then sends with an email and a notice', async () => {
      const q = (await create(quoteBody()).expect(201)).body;
      expect(q.number).toMatch(/^QT-\d{4}-\d{2}-\d{6}$/);
      expect(q.status).toBe('DRAFT');
      expect(q.totals.first.total).toBe(withTax(33000));
      expect(q.totals.recurring.total).toBe(withTax(8000));
      await http().get(api(`quotes/${q.id}`)).set(auth(alice.token)).expect(404);

      // A draft can be changed; a sent quote cannot.
      const edited = (await http().put(api(`admin/quotes/${q.id}`)).set(auth(finance)).send({ ...quoteBody({ tenantId: undefined }), title: `Website, SEO ${tag}` }).expect(200)).body;
      expect(edited.title).toBe(`Website, SEO ${tag}`);
      const sent = (await http().post(api(`admin/quotes/${q.id}/send`)).set(auth(finance)).expect(200)).body;
      expect(sent.status).toBe('SENT');
      await http().post(api(`admin/quotes/${q.id}/send`)).set(auth(finance)).expect(409);
      await http().put(api(`admin/quotes/${q.id}`)).set(auth(finance)).send(quoteBody({ tenantId: undefined })).expect(409);
      await http().delete(api(`admin/quotes/${q.id}`)).set(auth(finance)).expect(409);

      const mail = await lastEmail(db, alice.email, 'quote-sent');
      expect(mail?.data['number']).toBe(q.number);
      expect(mail?.data['link']).toContain(`/quotes/${q.id}`);
      expect(await db.notification.count({ where: { userId: alice.userId, type: 'quote.sent' } })).toBeGreaterThanOrEqual(1);

      const mine = (await http().get(api(`quotes/${q.id}`)).set(auth(alice.token)).expect(200)).body;
      expect(mine.totals.first.total).toBe(withTax(33000));
      expect(mine.items).toHaveLength(2);
      // Another organisation cannot see or accept it.
      await http().get(api(`quotes/${q.id}`)).set(auth(bob.token)).expect(404);
      await http().post(api(`quotes/${q.id}/accept`)).set(auth(bob.token)).expect(404);
    });

    it('accepting issues one GST invoice and a subscription for the recurring line, which pays, activates and renews', async () => {
      const q = (await create(quoteBody()).expect(201)).body;
      await http().post(api(`admin/quotes/${q.id}/send`)).set(auth(finance)).expect(200);
      const [a, b] = await Promise.all([
        http().post(api(`quotes/${q.id}/accept`)).set(auth(alice.token)),
        http().post(api(`quotes/${q.id}/accept`)).set(auth(alice.token)),
      ]);
      expect([a.status, b.status].sort((a: number, b: number) => a - b)).toEqual([200, 409]); // a double click issues one invoice
      const ok = a.status === 200 ? a.body : b.body;

      const invoice = await db.invoice.findUniqueOrThrow({ where: { id: ok.invoice.id }, include: { items: true } });
      expect(invoice).toMatchObject({ status: 'ISSUED', subscriptionId: ok.subscriptionId });
      expect(Number(invoice.total).toFixed(2)).toBe(withTax(33000));
      expect(invoice.items.map((i) => i.description)).toEqual(['Website design and build', 'SEO retainer (monthly)']);
      expect(invoice.items[0]!.sacCode).toBe('998314');
      expect((invoice.billingSnapshot as { quote: { number: string } }).quote.number).toBe(q.number);
      expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe('ACCEPTED');

      const sub = await db.subscription.findUniqueOrThrow({ where: { id: ok.subscriptionId }, include: { items: true } });
      expect(sub).toMatchObject({ status: 'PENDING', billingCycle: 'MONTHLY' });
      expect(sub.items).toHaveLength(1);
      expect(sub.items[0]).toMatchObject({ planId: null, pricingVersionId: null, description: 'SEO retainer (monthly)' });
      expect(Number(sub.items[0]!.renewalPrice)).toBe(8000);
      expect(await db.notification.count({ where: { userId: financeId, type: 'quote.accepted' } })).toBeGreaterThanOrEqual(1);

      // Paid by bank transfer, recorded by finance: the service starts like any order.
      await http().post(api(`admin/invoices/${invoice.id}/payments`)).set(auth(finance)).send({ method: 'BANK_TRANSFER', reference: `UTR${tag}`, receivedOn: istDay(new Date()) }).expect(200);
      const active = await db.subscription.findUniqueOrThrow({ where: { id: sub.id } });
      expect(active.status).toBe('ACTIVE');

      // Renewals invoice only the recurring line, at its quoted price.
      await app.get(BillingLifecycleService).run(new Date(active.currentPeriodEnd!.getTime() - 5 * DAY));
      const renewal = await db.invoice.findFirstOrThrow({ where: { subscriptionId: sub.id, id: { not: invoice.id } }, include: { items: true } });
      expect(renewal.items.map((i) => i.description)).toEqual(['SEO retainer (monthly) (renewal)']);
      expect(Number(renewal.subtotal)).toBe(8000);

      // There is no other plan to change custom work to.
      await http().get(api(`subscriptions/${sub.id}/plan-options`)).set(auth(alice.token)).expect((r) => expect([404, 409]).toContain(r.status));
    });

    it('one-time work is invoiced without a subscription', async () => {
      const q = (await create(quoteBody({ billingCycle: null, items: [{ description: 'Logo design', quantity: 2, unitPrice: 4000, recurring: false }] })).expect(201)).body;
      await http().post(api(`admin/quotes/${q.id}/send`)).set(auth(finance)).expect(200);
      const ok = (await http().post(api(`quotes/${q.id}/accept`)).set(auth(alice.token)).expect(200)).body;
      expect(ok.subscriptionId).toBeNull();
      expect(Number((await db.invoice.findUniqueOrThrow({ where: { id: ok.invoice.id } })).total).toFixed(2)).toBe(withTax(8000));
    });

    it('needs a billing address to accept', async () => {
      const q = (await create(quoteBody({ tenantId: bob.tenantId })).expect(201)).body;
      await http().post(api(`admin/quotes/${q.id}/send`)).set(auth(finance)).expect(200);
      expect((await http().post(api(`quotes/${q.id}/accept`)).set(auth(bob.token)).expect(409)).body.error.code).toBe('NO_BILLING_ADDRESS');
    });

    it('the customer can decline; staff can withdraw; unanswered quotes expire', async () => {
      const declined = (await create(quoteBody()).expect(201)).body;
      await http().post(api(`admin/quotes/${declined.id}/send`)).set(auth(finance)).expect(200);
      await http().post(api(`quotes/${declined.id}/decline`)).set(auth(alice.token)).send({ reason: 'Over budget' }).expect(204);
      expect(await db.quote.findUniqueOrThrow({ where: { id: declined.id } })).toMatchObject({ status: 'DECLINED', declineReason: 'Over budget' });
      await http().post(api(`quotes/${declined.id}/accept`)).set(auth(alice.token)).expect(409);
      expect(await db.notification.count({ where: { userId: financeId, type: 'quote.declined' } })).toBeGreaterThanOrEqual(1);

      const withdrawn = (await create(quoteBody()).expect(201)).body;
      await http().post(api(`admin/quotes/${withdrawn.id}/send`)).set(auth(finance)).expect(200);
      await http().post(api(`admin/quotes/${withdrawn.id}/withdraw`)).set(auth(finance)).send({ reason: 'Scope changed' }).expect(200);
      expect((await http().post(api(`quotes/${withdrawn.id}/accept`)).set(auth(alice.token)).expect(409)).body.error.code).toBe('QUOTE_NOT_OPEN');

      const draft = (await create(quoteBody()).expect(201)).body;
      await http().delete(api(`admin/quotes/${draft.id}`)).set(auth(finance)).expect(204);
      expect(await db.quote.count({ where: { id: draft.id } })).toBe(0);

      const old = (await create(quoteBody()).expect(201)).body;
      await http().post(api(`admin/quotes/${old.id}/send`)).set(auth(finance)).expect(200);
      expect(await app.get(AdminQuotesService).expire(new Date(Date.now() + 30 * DAY))).toBeGreaterThanOrEqual(1);
      expect((await db.quote.findUniqueOrThrow({ where: { id: old.id } })).status).toBe('EXPIRED');
      expect((await http().post(api(`quotes/${old.id}/accept`)).set(auth(alice.token)).expect(409)).body.error.message).toMatch(/expired/);
    });

    it('lists quotes for staff with totals and counts, and for the customer without drafts', async () => {
      await create(quoteBody()).expect(201); // a draft
      const staffList = (await http().get(api(`admin/quotes?tenantId=${alice.tenantId}`)).set(auth(agent)).expect(200)).body;
      expect(staffList.data.length).toBeGreaterThan(0);
      expect(staffList.data[0]).toHaveProperty('total');
      expect(staffList.counts.DRAFT).toBeGreaterThanOrEqual(1);
      const mine = (await http().get(api('quotes')).set(auth(alice.token)).expect(200)).body;
      expect(mine.data.every((q: { status: string }) => q.status !== 'DRAFT')).toBe(true);
    });

    it('a quote from an enquiry must be for the customer the enquiry became', async () => {
      const q = await inquiry();
      await create(quoteBody({ inquiryId: q.id })).expect(409);
      await http().post(api(`admin/inquiries/${q.id}/convert`)).set(auth(admin)).send({ tenantId: alice.tenantId }).expect(200);
      const quote = (await create(quoteBody({ inquiryId: q.id })).expect(201)).body;
      await http().post(api(`admin/quotes/${quote.id}/send`)).set(auth(finance)).expect(200);
      const detail = (await http().get(api(`admin/inquiries/${q.id}`)).set(auth(agent)).expect(200)).body;
      expect(detail.quotes.map((x: { id: string }) => x.id)).toContain(quote.id);
    });
  });
});
