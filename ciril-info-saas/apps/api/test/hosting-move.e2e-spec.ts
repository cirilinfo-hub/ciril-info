import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { vi } from 'vitest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { HostingJobsService } from '../src/modules/hosting/hosting-jobs.service.js';
import { cleanupUsers, createStaff, createTestApp, customer, platformDb, purgeTestStaffNotices, staffToken } from './utils.js';
import { FakePlesk } from './support/fake-plesk.js';

vi.hoisted(() => {
  Object.assign(process.env, { HOSTING_PROVIDER: 'servers' });
});

const PORT_A = 43951;
const PORT_B = 43952;

interface Move {
  status: string;
  errorMessage: string | null;
  newUsername: string;
  oldUsername: string;
  fromServer: { id: string; name: string };
  toServer: { id: string; name: string; ipAddress: string };
}

/** Moving a hosting account to another server: create there, staff copy the data, confirm, and the app switches over. */
describe('Moving hosting between servers (e2e)', () => {
  const fakes = { a: new FakePlesk(PORT_A, 'move-key-a'), b: new FakePlesk(PORT_B, 'move-key-b') };
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  let jobs: HostingJobsService;
  let alice: Awaited<ReturnType<typeof customer>>;
  let admin: string;
  let reader: string;
  let plan: string;
  let pricing: string;
  const tag = randomUUID().slice(0, 8);
  const emails: string[] = [];
  const ids = { a: '', b: '' };
  type Key = keyof typeof ids;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;
  const dom = (n: string) => `${n}-${tag}.example.com`;
  const start = (accountId: string, serverId: string, token = admin) => http().post(api(`admin/hosting/${accountId}/move`)).set(auth(token)).send({ serverId });
  const step = (accountId: string, action: 'retry' | 'confirm' | 'cancel', token = admin) => http().post(api(`admin/hosting/${accountId}/move/${action}`)).set(auth(token)).send({});
  const moveOf = (res: { body: { move: Move } }) => res.body.move;
  const rowOf = (id: string) => db.hostingAccount.findUniqueOrThrow({ where: { id } });

  /** An active account on server `on`, with where it can move to. */
  async function hosted(name: string, on: Key = 'a') {
    const other: Key = on === 'a' ? 'b' : 'a';
    await db.hostingServer.update({ where: { id: ids[other] }, data: { status: 'MAINTENANCE' } });
    const sub = await db.subscription.create({
      data: {
        tenantId: alice.tenantId, status: 'ACTIVE', billingCycle: 'YEARLY', currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 365 * 86_400_000),
        items: { create: { tenantId: alice.tenantId, planId: plan, pricingVersionId: pricing, description: 'Hosting', unitPrice: '1000', renewalPrice: '1000' } },
      },
    });
    const r = await http().post(api('hosting')).set(auth(alice.token)).send({ subscriptionId: sub.id, domain: dom(name) }).expect(201);
    await jobs.runDue(20);
    await db.hostingServer.update({ where: { id: ids[other] }, data: { status: 'ACTIVE' } });
    const account = await rowOf(r.body.id);
    expect(account).toMatchObject({ status: 'ACTIVE', serverId: ids[on] });
    return { id: account.id, domain: account.primaryDomain, username: account.panelUsername!, from: fakes[on], to: fakes[other], toId: ids[other], fromId: ids[on] };
  }

  beforeAll(async () => {
    await Promise.all([fakes.a.start(), fakes.b.start()]);
    app = await createTestApp();
    db = platformDb();
    jobs = app.get(HostingJobsService);
    alice = await customer(app, db, `mv-${tag}`);
    const sa = await createStaff(db, 'SUPER_ADMIN', 'mvsa');
    const agent = await createStaff(db, 'SUPPORT_AGENT', 'mvagent');
    emails.push(alice.email, sa.email, agent.email);
    [admin, reader] = await Promise.all([staffToken(app, db, sa), staffToken(app, db, agent)]);
    const category = await db.productCategory.upsert({ where: { slug: 'hosting' }, update: {}, create: { slug: 'hosting', name: 'Hosting' } });
    const product = await db.product.create({ data: { categoryId: category.id, slug: `t-mv-${tag}`, name: `Mv ${tag}`, type: 'WEB_HOSTING', status: 'PUBLISHED' } });
    plan = (await db.plan.create({ data: { productId: product.id, slug: `mv-${tag}`, name: 'Plan mv', status: 'PUBLISHED', isSample: true, panelPackage: 'Basic' } })).id;
    pricing = (await db.pricingVersion.create({ data: { planId: plan, billingCycle: 'YEARLY', price: '1000', renewalPrice: '1000' } })).id;
    for (const [key, hostname, port, ip] of [['a', '127.0.0.1', PORT_A, '203.0.113.21'], ['b', 'localhost', PORT_B, '203.0.113.22']] as const) {
      const res = await http().post(api('admin/hosting-servers')).set(auth(admin))
        .send({ name: `Move ${key}`, hostname, ipAddress: ip, panel: 'PLESK', port, tls: 'off', maxAccounts: 50, secret: `move-key-${key}` }).expect(201);
      ids[key] = res.body.id;
    }
  });

  afterAll(async () => {
    await db.hostingMove.deleteMany({ where: { tenantId: alice.tenantId } });
    await db.provisioningJob.deleteMany({ where: { tenantId: alice.tenantId } });
    await db.hostingAccount.deleteMany({ where: { tenantId: alice.tenantId } });
    await db.subscription.deleteMany({ where: { tenantId: alice.tenantId } });
    await db.hostingServer.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await db.pricingVersion.deleteMany({ where: { planId: plan } });
    await db.plan.deleteMany({ where: { id: plan } });
    await db.product.deleteMany({ where: { slug: `t-mv-${tag}` } });
    await cleanupUsers(db, emails);
    await purgeTestStaffNotices(db);
    await app.close();
    fakes.a.stop();
    fakes.b.stop();
  });

  it('creates the account on the other server and leaves the old one serving', async () => {
    const h = await hosted('start');

    const res = await start(h.id, h.toId).expect(200);

    const move = moveOf(res);
    expect(move).toMatchObject({ status: 'COPYING', errorMessage: null, oldUsername: h.username, toServer: { id: h.toId, ipAddress: expect.any(String) }, fromServer: { id: h.fromId } });
    expect(move.newUsername).not.toBe(h.username);
    expect(h.to.subscriptions.get(h.domain)).toMatchObject({ owner: move.newUsername, plan: 'Basic', active: true });
    expect(h.from.subscriptions.get(h.domain)!.active).toBe(true);
    expect(await rowOf(h.id)).toMatchObject({ serverId: h.fromId, panelUsername: h.username, status: 'ACTIVE' });
    expect(await db.auditLog.count({ where: { action: 'hosting.move_started', entityId: h.id } })).toBe(1);
  });

  it('needs hosting:write, another server that is in service and has room, and one move at a time', async () => {
    const h = await hosted('rules');
    await start(h.id, h.toId, reader).expect(403);
    expect((await start(h.id, h.fromId).expect(409)).body.error.code).toBe('SAME_SERVER');
    await start(h.id, randomUUID()).expect(404);

    await db.hostingServer.update({ where: { id: h.toId }, data: { status: 'MAINTENANCE' } });
    expect((await start(h.id, h.toId).expect(409)).body.error.code).toBe('SERVER_NOT_AVAILABLE');
    await db.hostingServer.update({ where: { id: h.toId }, data: { status: 'ACTIVE', maxAccounts: 1 } });
    await db.hostingAccount.create({ data: { tenantId: alice.tenantId, planId: plan, serverId: h.toId, primaryDomain: dom('filler'), status: 'ACTIVE' } });
    expect((await start(h.id, h.toId).expect(409)).body.error.code).toBe('SERVER_FULL');
    await db.hostingServer.update({ where: { id: h.toId }, data: { maxAccounts: 50 } });

    const both = await Promise.all([start(h.id, h.toId), start(h.id, h.toId)]);
    expect(both.map((r) => r.status).sort((x: number, y: number) => x - y)).toEqual([200, 409]);
    expect(await db.hostingMove.count({ where: { hostingAccountId: h.id } })).toBe(1);
  });

  it('switches over on confirm, suspends the old account and tells the customer', async () => {
    const h = await hosted('confirm');
    const newUsername = moveOf(await start(h.id, h.toId).expect(200)).newUsername;

    const res = await step(h.id, 'confirm').expect(200);

    expect(moveOf(res)).toMatchObject({ status: 'COMPLETED', errorMessage: null });
    expect(await rowOf(h.id)).toMatchObject({ serverId: h.toId, panelUsername: newUsername, status: 'ACTIVE' });
    expect(h.from.subscriptions.get(h.domain)!.active).toBe(false);
    expect(h.to.subscriptions.get(h.domain)!.active).toBe(true);
    expect(await db.notification.count({ where: { userId: alice.userId, type: 'hosting.moved' } })).toBeGreaterThan(0);
    expect((await step(h.id, 'confirm').expect(409)).body.error.code).toBe('NO_MOVE');

    // Later work goes to the new server.
    await http().post(api(`admin/hosting/${h.id}/suspend`)).set(auth(admin)).send({ reason: 'Testing' }).expect(200);
    await jobs.runDue(20);
    expect(h.to.subscriptions.get(h.domain)!.active).toBe(false);
  });

  it('can be cancelled before confirming, which removes the new account only', async () => {
    const h = await hosted('cancel');
    await start(h.id, h.toId).expect(200);

    const res = await step(h.id, 'cancel').expect(200);

    expect(moveOf(res)).toMatchObject({ status: 'CANCELLED', errorMessage: null });
    expect(h.to.subscriptions.has(h.domain)).toBe(false);
    expect(h.from.subscriptions.get(h.domain)!.active).toBe(true);
    expect(await rowOf(h.id)).toMatchObject({ serverId: h.fromId, panelUsername: h.username });
    await start(h.id, h.toId).expect(200); // and it can be tried again
  });

  it('keeps a failed creation so it can be tried again', async () => {
    const h = await hosted('retry');
    h.to.busy = 1;

    const failed = moveOf(await start(h.id, h.toId).expect(200));

    expect(failed.status).toBe('CREATING');
    expect(failed.errorMessage).toContain('not available');
    expect((await step(h.id, 'confirm').expect(409)).body.error.code).toBe('MOVE_NOT_READY');
    expect(moveOf(await step(h.id, 'retry').expect(200))).toMatchObject({ status: 'COPYING', errorMessage: null });
    expect(h.to.subscriptions.has(h.domain)).toBe(true);
  });

  it('never removes something it did not create', async () => {
    const h = await hosted('mine');
    h.to.subscriptions.set(h.domain, { owner: 'someoneelse', plan: 'Basic', ip: '203.0.113.99', login: 'someoneelse', active: true });

    expect(moveOf(await start(h.id, h.toId).expect(200)).status).toBe('CREATING');
    const res = await step(h.id, 'cancel').expect(200);

    expect(moveOf(res).status).toBe('CANCELLED');
    expect(moveOf(res).errorMessage).toContain('by hand');
    expect(h.to.subscriptions.get(h.domain)!.owner).toBe('someoneelse');
  });

  it('will not switch an account that stopped being active while the data was copied', async () => {
    const h = await hosted('changed');
    await start(h.id, h.toId).expect(200);
    await db.hostingAccount.update({ where: { id: h.id }, data: { status: 'SUSPENDED' } });

    expect((await step(h.id, 'confirm').expect(409)).body.error.code).toBe('ACCOUNT_CHANGED');

    expect(await rowOf(h.id)).toMatchObject({ serverId: h.fromId });
    await step(h.id, 'cancel').expect(200);
  });

  it('still switches when the old server cannot suspend, and says what to do by hand', async () => {
    const h = await hosted('dead');
    await start(h.id, h.toId).expect(200);
    h.from.busy = 1;

    const res = await step(h.id, 'confirm').expect(200);

    expect(moveOf(res).status).toBe('COMPLETED');
    expect(moveOf(res).errorMessage).toContain('by hand');
    expect(await rowOf(h.id)).toMatchObject({ serverId: h.toId });
  });
});
