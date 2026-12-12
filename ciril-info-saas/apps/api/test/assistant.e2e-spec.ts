import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { cleanupUsers, createStaff, createTestApp, customer, platformDb, staffToken } from './utils.js';

/** The AI assistant: ES256 tokens for a signed-in customer, the public keys, what the tokens may do, and the API description. */
describe('AI assistant (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const emails: string[] = [];
  let alice: Awaited<ReturnType<typeof customer>>;
  let bob: Awaited<ReturnType<typeof customer>>;
  let token: string;

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const api = (p: string) => `/api/v1/${p}`;
  const decode = (t: string) => t.split('.').slice(0, 2).map((p) => JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>);

  beforeAll(async () => {
    app = await createTestApp({ apiDocs: true });
    db = platformDb();
    alice = await customer(app, db, 'asst-a');
    bob = await customer(app, db, 'asst-b');
    emails.push(alice.email, bob.email);
    const r = await http().post(api('auth/assistant-token')).set(auth(alice.token)).expect(200);
    token = r.body.token;
    expect(r.body.expiresIn).toBe(600);
  });

  afterAll(async () => {
    const tenantIds = [alice?.tenantId, bob?.tenantId].filter(Boolean) as string[];
    await db.supportTicket.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await db.outboxEvent.deleteMany({ where: { tenantId: { in: tenantIds }, type: 'email.send' } });
    await cleanupUsers(db, emails);
    await db.$disconnect();
    await app.close();
  });

  it('publishes the public key, and signs assistant tokens with it (ES256, one organisation, this session)', async () => {
    const jwks = (await http().get('/.well-known/jwks.json').expect(200)).body;
    expect(jwks.keys).toHaveLength(1);
    const key = jwks.keys[0];
    expect(key).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' });
    expect(key.d).toBeUndefined(); // never the private part

    const [header, claims] = decode(token);
    expect(header).toMatchObject({ alg: 'ES256', kid: key.kid });
    expect(claims).toMatchObject({ sub: alice.userId, tid: alice.tenantId, email: alice.email, typ: 'assistant', aud: 'cirilinfo-assistant' });
    expect(claims!['exp']).toBe((claims!['iat'] as number) + 600);
  });

  it('reads the customer’s account and writes to support, but nothing else', async () => {
    expect((await http().get(api('auth/me')).set(auth(token)).expect(200)).body.user.email).toBe(alice.email);
    await http().get(api('invoices')).set(auth(token)).expect(200);
    await http().get(api('organisation')).set(auth(token)).expect(200);

    const ticket = (await http().post(api('tickets')).set(auth(token)).send({ subject: 'Help from the assistant', category: 'OTHER', message: 'Opened by the assistant for the customer.' }).expect(201)).body;
    await http().post(api(`tickets/${ticket.id}/messages`)).set(auth(token)).send({ body: 'More detail.' }).expect(200);

    for (const [method, path] of [
      ['post', 'orders'],
      ['patch', 'organisation'],
      ['post', 'organisation/invitations'],
      ['post', 'auth/assistant-token'], // cannot get itself a new token
      ['post', 'auth/password'],
    ] as const) {
      const r = await http()[method](api(path)).set(auth(token)).send({});
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.body.error.code).toBe('ASSISTANT_NOT_ALLOWED');
    }
    // A read that returns a secret is refused too.
    const code = await http().get(api(`domains/${randomUUID()}/transfer-out/code`)).set(auth(token)).expect(403);
    expect(code.body.error.code).toBe('ASSISTANT_NOT_ALLOWED');
  });

  it('works only for the organisation it was issued in, and never in the admin portal', async () => {
    await http().get(api('invoices')).set(auth(token)).set('X-Tenant-Id', alice.tenantId).expect(200);
    const other = await http().get(api('invoices')).set(auth(token)).set('X-Tenant-Id', bob.tenantId).expect(403);
    expect(other.body.error.code).toBe('NO_TENANT_ACCESS');
    await http().get(api('admin/tenants')).set(auth(token)).expect(403);
  });

  it('refuses tokens it did not sign, HS256 look-alikes, and staff asking for one', async () => {
    const jwt = new JwtService();
    const [, claims] = decode(token);
    const { sub, sid, tid, email, name } = claims as Record<string, string>;
    const payload = { sid, tid, email, name, typ: 'assistant' };
    const opts = { subject: sub, issuer: claims!['iss'] as string, audience: 'cirilinfo-assistant', expiresIn: 600 };

    const stranger = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    await http().get(api('auth/me')).set(auth(jwt.sign(payload, { ...opts, privateKey: stranger, algorithm: 'ES256' }))).expect(401);
    await http().get(api('auth/me')).set(auth(jwt.sign(payload, { ...opts, secret: process.env['JWT_ACCESS_SECRET']!, algorithm: 'HS256' }))).expect(401);

    const sa = await createStaff(db, 'SUPER_ADMIN', 'asst-sa');
    emails.push(sa.email);
    await http().post(api('auth/assistant-token')).set(auth(await staffToken(app, db, sa))).expect(403);
  });

  it('describes only what the assistant may call', async () => {
    const doc = (await http().get(api('assistant/openapi.json')).expect(200)).body;
    const paths = Object.keys(doc.paths);
    expect(paths).toContain('/api/v1/invoices');
    expect(doc.paths['/api/v1/tickets'].post).toBeDefined();
    expect(doc.paths['/api/v1/auth/me'].get).toBeDefined();
    expect(paths.filter((p) => p.startsWith('/api/v1/admin') || p.startsWith('/api/v1/webhooks'))).toEqual([]);
    expect(paths.filter((p) => p.startsWith('/api/v1/auth/'))).toEqual(['/api/v1/auth/me']);
    expect(doc.paths['/api/v1/orders']?.post).toBeUndefined();
    expect(doc.paths['/api/v1/domains/{id}/transfer-out/code']).toBeUndefined();
    expect(Object.keys(doc.components.schemas).filter((n) => n.startsWith('Admin'))).toEqual([]);
  });

  it('ends with the customer’s session', async () => {
    const [, claims] = decode(token);
    await db.userSession.update({ where: { id: claims!['sid'] as string }, data: { revokedAt: new Date() } });
    const r = await http().get(api('auth/me')).set(auth(token)).expect(401);
    expect(r.body.error.code).toBe('SESSION_ENDED');
  });
});
