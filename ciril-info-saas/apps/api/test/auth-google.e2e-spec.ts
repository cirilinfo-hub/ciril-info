/**
 * "Continue with Google" against PostgreSQL. Google itself is replaced by a stand-in for its token endpoint.
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PlatformPrisma } from '../src/database/prisma-clients.js';
import { TEST_PASSWORD, cleanupUsers, cookies, createStaff, createTestApp, lastEmail, platformDb, testEmail, tokenFromLink } from './utils.js';

const PORTAL = process.env['CUSTOMER_PORTAL_URL']!.replace(/\/$/, '');

/** What Google would answer: an ID token. It comes straight from Google over TLS, so its signature is not checked. */
function idToken(claims: object) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

describe('Sign in with Google (e2e)', () => {
  let app: NestExpressApplication;
  let db: PlatformPrisma;
  const emails: string[] = [];
  const http = () => request(app.getHttpServer());
  const realFetch = globalThis.fetch;
  let claims: Record<string, unknown> = {};

  beforeAll(async () => {
    app = await createTestApp();
    db = platformDb();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
      String(input).startsWith('https://oauth2.googleapis.com/token') ? new Response(JSON.stringify({ id_token: idToken(claims) }), { status: 200 }) : realFetch(input, init),
    );
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanupUsers(db, emails);
    await db.$disconnect();
    await app.close();
  });

  function fresh(label: string) {
    const email = testEmail(label);
    emails.push(email);
    return email;
  }

  /** The whole round trip: our start address, "Google", then our callback. `who` is what Google says about the person. */
  async function google(who: Record<string, unknown>, returnUrl?: string) {
    const start = await http().get('/api/v1/auth/google/start').query(returnUrl ? { returnUrl } : {}).expect(302);
    const to = new URL(start.headers['location']!);
    claims = { iss: 'https://accounts.google.com', aud: 'test-google-client', exp: Math.floor(Date.now() / 1000) + 300, nonce: to.searchParams.get('nonce'), email_verified: true, given_name: 'Asha', family_name: 'Rao', ...who };
    const res = await http()
      .get('/api/v1/auth/google/callback')
      .query({ code: 'code-from-google', state: to.searchParams.get('state')! })
      .set('Cookie', `ci_google=${cookies(start.headers['set-cookie'])['ci_google']!.value}`)
      .expect(302);
    return { start: to, location: res.headers['location']!, session: cookies(res.headers['set-cookie'])['ci_rt_customer']?.value };
  }

  const register = async (email: string) => {
    await http().post('/api/v1/auth/register').send({ firstName: 'Asha', lastName: 'Rao', email, password: TEST_PASSWORD, organisationName: 'Asha Traders', acceptTerms: true }).expect(202);
  };
  const verify = async (email: string) => {
    const mail = await lastEmail(db, email, 'verify-email');
    await http().post('/api/v1/auth/verify-email').send({ token: tokenFromLink(mail!.data['link']!) }).expect(200);
  };
  const login = (email: string) => http().post('/api/v1/auth/login').send({ email, password: TEST_PASSWORD, portal: 'customer' });

  it('is offered, and sends the customer to Google with a one-time state', async () => {
    expect((await http().get('/api/v1/auth/providers').expect(200)).body).toEqual({ google: true });
    const { start } = await google({ sub: 'g-look', email: fresh('g-look'), hd: 'example.test' });
    expect(start.origin + start.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(start.searchParams.get('client_id')).toBe('test-google-client');
    expect(start.searchParams.get('redirect_uri')).toBe(`${process.env['API_URL']}/api/v1/auth/google/callback`);
    expect(start.searchParams.get('scope')).toBe('openid email profile');
    expect(start.searchParams.get('state')).toBeTruthy();
    expect(start.searchParams.get('nonce')).toBeTruthy();
  });

  it('refuses an answer that did not start in this browser', async () => {
    const res = await http().get('/api/v1/auth/google/callback').query({ code: 'x', state: 'made-up' }).expect(302);
    expect(res.headers['location']).toBe(`${PORTAL}/login?google=failed`);
    expect(cookies(res.headers['set-cookie'])['ci_rt_customer']).toBeUndefined();
  });

  it('a new person finishes on the sign-up page and can then sign in with Google, without a password', async () => {
    const email = fresh('g-new');
    const first = await google({ sub: 'g-new', email });
    expect(first.location.startsWith(`${PORTAL}/register#google=`)).toBe(true);
    expect(first.session).toBeUndefined();
    const googleToken = first.location.split('#google=')[1]!;

    const body = { firstName: 'Asha', lastName: 'Rao', email: 'someone-else@example.test', organisationName: 'Asha Traders', acceptTerms: true };
    await http().post('/api/v1/auth/register').send({ ...body, googleToken: 'not-a-token' }).expect(400);
    const made = await http().post('/api/v1/auth/register').send({ ...body, googleToken }).expect(202);
    expect(made.body.status).toBe('CREATED');
    // The address Google vouched for is used, whatever the form said.
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ passwordHash: null, googleSub: 'g-new' });
    expect(user.emailVerifiedAt).not.toBeNull();

    const next = await google({ sub: 'g-new', email }, '/order?plan=hosting/starter');
    expect(next.location).toBe(new URL('/order?plan=hosting/starter', PORTAL).href);
    await http().post('/api/v1/auth/refresh?portal=customer').set('X-Requested-With', 'cirilinfo').set('Cookie', `ci_rt_customer=${next.session}`).expect(200);
  });

  it('an existing customer with a Google-run mailbox is linked and keeps their password', async () => {
    const email = fresh('g-old');
    await register(email);
    await verify(email);
    const r = await google({ sub: 'g-old', email, hd: 'example.test' });
    expect(r.location).toBe(PORTAL);
    expect(r.session).toBeTruthy();
    await login(email).expect(200);
  });

  it('an account someone else started for that address loses their password', async () => {
    const email = fresh('g-squat');
    await register(email); // never verified: whoever did this may not own the address
    const r = await google({ sub: 'g-squat', email, hd: 'example.test' });
    expect(r.session).toBeTruthy();
    await login(email).expect(401);
    expect(await db.user.findUniqueOrThrow({ where: { email } })).toMatchObject({ passwordHash: null, googleSub: 'g-squat' });
  });

  it('does not take over an account when Google does not run the mailbox, or has not verified it', async () => {
    const email = fresh('g-other');
    await register(email);
    await verify(email);
    expect((await google({ sub: 'g-other', email })).location).toBe(`${PORTAL}/login?google=use_password`);
    expect((await google({ sub: 'g-other', email, hd: 'example.test', email_verified: false })).location).toBe(`${PORTAL}/login?google=email_unverified`);
    expect((await db.user.findUniqueOrThrow({ where: { email } })).googleSub).toBeNull();
  });

  it('never signs staff in', async () => {
    const staff = await createStaff(db, 'SUPER_ADMIN', 'g-staff');
    emails.push(staff.email);
    const r = await google({ sub: 'g-staff', email: staff.email, hd: 'example.test' });
    expect(r.location).toBe(`${PORTAL}/login?google=use_password`);
    expect(r.session).toBeUndefined();
  });

  it('still asks for the two-step code when the customer has it on', async () => {
    const email = fresh('g-mfa');
    await register(email);
    await verify(email);
    await db.user.update({ where: { email }, data: { mfaEnabled: true } });
    const r = await google({ sub: 'g-mfa', email, hd: 'example.test' });
    expect(r.location.startsWith(`${PORTAL}/login#mfa=`)).toBe(true);
    expect(r.session).toBeUndefined();
  });

  it('never sends the customer to another website afterwards', async () => {
    const email = fresh('g-redirect');
    await register(email);
    await verify(email);
    for (const bad of ['//evil.example', 'https://evil.example/x', '/\\evil.example']) {
      expect((await google({ sub: 'g-redirect', email, hd: 'example.test' }, bad)).location).toBe(PORTAL);
    }
  });
});
