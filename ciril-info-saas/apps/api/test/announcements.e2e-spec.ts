import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { cleanupUsers, createStaff, createTestApp, customer, lastEmail, platformDb, staffToken } from './utils.js';

const DAY = 86_400_000;
const istDay = (at: Date) => new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Service notices: staff write and publish them; customers read them in the client area. */
describe('Announcements (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const tag = randomUUID().slice(0, 8);
  const emails: string[] = [];
  let alice: Awaited<ReturnType<typeof customer>>;
  let admin: string;
  let agent: string;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;
  const body = 'We will move our servers on Sunday.\n\n- Websites stay online\n- Email may be delayed';

  const create = async (name: string, over: object = {}) => {
    const res = await http().post(api('admin/announcements')).set(auth(admin)).send({ title: `${name} ${tag}`, body, ...over });
    expect(res.status).toBe(201);
    return res.body as { id: string; title: string; status: string };
  };
  const publish = (id: string, send: { bell?: boolean; email?: boolean } = {}, token = admin) =>
    http().post(api(`admin/announcements/${id}/publish`)).set(auth(token)).send(send);
  /** The titles of this run's announcements that a customer can see. */
  const visible = async () => {
    const res = await http().get(api('announcements?pageSize=100')).set(auth(alice.token));
    expect(res.status).toBe(200);
    return (res.body.data as { title: string }[]).map((a) => a.title).filter((t) => t.endsWith(tag));
  };
  const bellCount = (userId: string, title: string) => db.notification.count({ where: { userId, type: 'announcement', title } });
  const mailCount = async (to: string, title: string) => {
    const rows = await db.outboxEvent.findMany({ where: { type: 'email.send', payload: { path: ['to'], equals: to } } });
    return rows.filter((r) => {
      const p = r.payload as { template: string; data: { title?: string } };
      return p.template === 'announcement' && p.data.title === title;
    }).length;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    alice = await customer(app, db, 'news-a');
    const sa = await createStaff(db, 'SUPER_ADMIN', 'newssa');
    const ag = await createStaff(db, 'SUPPORT_AGENT', 'newsagent');
    emails.push(alice.email, sa.email, ag.email);
    [admin, agent] = await Promise.all([staffToken(app, db, sa), staffToken(app, db, ag)]);
  });

  afterAll(async () => {
    const titles = { endsWith: tag };
    await db.notification.deleteMany({ where: { type: 'announcement', title: titles } });
    await db.announcement.deleteMany({ where: { title: titles } });
    await db.outboxEvent.deleteMany({ where: { type: 'email.send', payload: { path: ['data', 'title'], string_ends_with: tag } } });
    await cleanupUsers(db, emails);
    await db.$disconnect();
    await app.close();
  });

  it('keeps a draft out of the client area and shows it once published', async () => {
    const a = await create('Server move');
    expect(a.status).toBe('DRAFT');
    expect(await visible()).not.toContain(a.title);

    expect((await publish(a.id)).status).toBe(200);

    expect(await visible()).toContain(a.title);
    const res = await http().get(api('announcements?pageSize=100')).set(auth(alice.token));
    const row = (res.body.data as { id: string; blocks: unknown[] }[]).find((r) => r.id === a.id)!;
    expect(row.blocks).toEqual([
      { type: 'paragraph', text: 'We will move our servers on Sunday.' },
      { type: 'bullets', items: ['Websites stay online', 'Email may be delayed'] },
    ]);
  });

  it('sends the bell notice and the email once, however often it is published', async () => {
    const a = await create('Price change');
    const first = await publish(a.id, { bell: true, email: true });
    expect(first.status).toBe(200);
    expect(first.body.sent.bell).toBeGreaterThanOrEqual(1);
    expect(first.body.sent.email).toBeGreaterThanOrEqual(1);
    expect(await bellCount(alice.userId, a.title)).toBe(1);
    expect(await mailCount(alice.email, a.title)).toBe(1);
    const mail = await lastEmail(db, alice.email, 'announcement');
    expect(mail!.data['link']).toMatch(/\/announcements$/);

    const bell = await http().get(api('notifications')).set(auth(alice.token));
    expect((bell.body.data as { title: string }[]).map((n) => n.title)).toContain(a.title);

    const again = await publish(a.id, { bell: true, email: true });
    expect(again.status).toBe(200);
    expect(again.body.sent).toEqual({ bell: 0, email: 0 });
    expect(await bellCount(alice.userId, a.title)).toBe(1);
    expect(await mailCount(alice.email, a.title)).toBe(1);
  });

  it('sends nothing unless asked, and can still send on a later publish', async () => {
    const a = await create('Quiet notice');
    expect((await publish(a.id)).body.sent).toEqual({ bell: 0, email: 0 });
    expect(await bellCount(alice.userId, a.title)).toBe(0);

    await publish(a.id, { bell: true });

    expect(await bellCount(alice.userId, a.title)).toBe(1);
    expect(await mailCount(alice.email, a.title)).toBe(0);
  });

  it('emails owners and admins only, but rings the bell for every member', async () => {
    const bob = await customer(app, db, 'news-b');
    emails.push(bob.email);
    const member = await db.role.findUniqueOrThrow({ where: { key: 'CUSTOMER' } });
    await db.tenantMembership.updateMany({ where: { userId: bob.userId }, data: { roleId: member.id } });
    const a = await create('Members notice');

    await publish(a.id, { bell: true, email: true });

    expect(await bellCount(bob.userId, a.title)).toBe(1);
    expect(await mailCount(bob.email, a.title)).toBe(0);
  });

  it('leaves out a suspended organisation', async () => {
    const carol = await customer(app, db, 'news-c');
    emails.push(carol.email);
    await db.tenant.update({ where: { id: carol.tenantId }, data: { status: 'SUSPENDED' } });
    const a = await create('Active only');

    await publish(a.id, { bell: true, email: true });

    expect(await bellCount(carol.userId, a.title)).toBe(0);
    expect(await mailCount(carol.email, a.title)).toBe(0);
  });

  it('hides an archived announcement and one past its last day', async () => {
    const archived = await create('Archived notice');
    await publish(archived.id);
    const res = await http().post(api(`admin/announcements/${archived.id}/archive`)).set(auth(admin));
    expect(res.status).toBe(200);
    expect(await visible()).not.toContain(archived.title);

    const today = await create('Last day today', { expiresOn: istDay(new Date()) });
    await publish(today.id);
    expect(await visible()).toContain(today.title);

    await db.announcement.update({ where: { id: today.id }, data: { expiresOn: new Date(`${istDay(new Date(Date.now() - DAY))}T00:00:00Z`) } });
    expect(await visible()).not.toContain(today.title);
  });

  it('refuses to publish when the last day has passed', async () => {
    const a = await create('Stale notice', { expiresOn: istDay(new Date(Date.now() - DAY)) });
    const res = await publish(a.id, { bell: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ANNOUNCEMENT_EXPIRED');
    expect(await bellCount(alice.userId, a.title)).toBe(0);
  });

  it('edits and deletes drafts, but a published one must be archived before deleting', async () => {
    const a = await create('Editable');
    const edited = await http().patch(api(`admin/announcements/${a.id}`)).set(auth(admin)).send({ title: `Edited ${tag}`, expiresOn: '' });
    expect(edited.status).toBe(200);
    expect(edited.body.title).toBe(`Edited ${tag}`);

    await publish(a.id);
    expect((await http().delete(api(`admin/announcements/${a.id}`)).set(auth(admin))).status).toBe(409);

    await http().post(api(`admin/announcements/${a.id}/archive`)).set(auth(admin));
    expect((await http().delete(api(`admin/announcements/${a.id}`)).set(auth(admin))).status).toBe(204);
    expect((await http().get(api(`admin/announcements/${a.id}`)).set(auth(admin))).status).toBe(404);
  });

  it('lists announcements for staff and records who published', async () => {
    const a = await create('Audited');
    await publish(a.id, { bell: true });
    const list = await http().get(api(`admin/announcements?search=${tag}&pageSize=100`)).set(auth(admin));
    expect(list.status).toBe(200);
    expect((list.body.data as { id: string }[]).map((r) => r.id)).toContain(a.id);
    const audit = await db.auditLog.findFirst({ where: { entityId: a.id, action: 'announcement.publish' } });
    expect(audit).not.toBeNull();
  });

  it('is closed to staff without the permission, to customers and to visitors', async () => {
    const a = await create('Guarded');
    expect((await http().get(api('admin/announcements')).set(auth(agent))).status).toBe(403);
    expect((await publish(a.id, {}, agent)).status).toBe(403);
    expect((await publish(a.id, {}, alice.token)).status).toBe(403);
    expect((await http().get(api('announcements'))).status).toBe(401);
  });
});
