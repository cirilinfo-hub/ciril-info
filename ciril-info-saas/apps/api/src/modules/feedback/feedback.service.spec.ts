import { HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubmitFeedbackDto } from './feedback.dto.js';
import { FeedbackService } from './feedback.service.js';

const ctx = { tenantId: 't1', userId: 'u1', roleKey: 'TENANT_OWNER', permissions: new Set() } as never;
const NOW = new Date('2026-12-20T12:00:00Z');
const body = { rating: 4, category: 'HOSTING', message: 'Great panel but SSL was confusing', page: '/hosting/abc?x=1', contactOk: true } as never;

function setup(recent = 0) {
  const db = {
    feedback: {
      count: vi.fn(async (_a: unknown) => recent),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'f1', ...data })),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === 'f1' ? { id: 'f1' } : null)),
      update: vi.fn(async (_a: unknown) => undefined),
      findMany: vi.fn(async (_a: unknown) => [{ id: 'f1', rating: 4, user: { firstName: 'Asha', lastName: 'Rao', email: 'a@x.test' }, tenant: { name: 'Acme' } }]),
      aggregate: vi.fn(async () => ({ _avg: { rating: 4.3333 }, _count: { _all: 3 } })),
    },
  };
  const staff = { notify: vi.fn(async () => 1) };
  return { svc: new FeedbackService(db as never, staff as never), db, staff };
}

describe('FeedbackService.submit', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => { s = setup(); });

  it('stores it for the signed-in person and organisation, ignoring identity in the body', async () => {
    await s.svc.submit(ctx, { ...(body as object), tenantId: 'evil', userId: 'evil', status: 'READ' } as never, NOW);
    expect(s.db.feedback.create.mock.calls[0]?.[0].data).toEqual({ tenantId: 't1', userId: 'u1', rating: 4, category: 'HOSTING', message: 'Great panel but SSL was confusing', page: '/hosting/abc', contactOk: true });
  });
  it('stores a foreign page as nothing', async () => {
    await s.svc.submit(ctx, { ...(body as object), page: 'https://evil.example' } as never, NOW);
    expect(s.db.feedback.create.mock.calls[0]?.[0].data.page).toBeNull();
  });
  it('counts only the last 24 hours for that person', async () => {
    await s.svc.submit(ctx, body, NOW);
    expect(s.db.feedback.count).toHaveBeenCalledWith({ where: { userId: 'u1', createdAt: { gt: new Date('2026-12-19T12:00:00Z') } } });
  });
  it('refuses the sixth in a day', async () => {
    const t = setup(5);
    const err = await t.svc.submit(ctx, body, NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
    expect((err as HttpException).getResponse()).toMatchObject({ code: 'FEEDBACK_LIMIT' });
    expect(t.db.feedback.create).not.toHaveBeenCalled();
  });
  it('allows the fifth', async () => {
    await expect(setup(4).svc.submit(ctx, body, NOW)).resolves.toEqual({ received: true });
  });
  it('tells staff without the customer’s words', async () => {
    await s.svc.submit(ctx, body, NOW);
    const [perm, notice] = s.staff.notify.mock.calls[0] as unknown as [string, { body: string; title: string; link: string }];
    expect(perm).toBe('support:read');
    expect(notice.link).toBe('/feedback');
    expect(JSON.stringify(notice)).not.toContain('SSL was confusing');
    expect(notice.body).toBe('Rating 4 of 5, Hosting');
  });
});

describe('FeedbackService staff side', () => {
  it('lists with the person’s full name, asking only for columns that exist', async () => {
    const t = setup();
    const out = await t.svc.list({ page: 1, pageSize: 20 } as never);
    expect(t.db.feedback.findMany.mock.calls[0]?.[0]).toMatchObject({ select: { user: { select: { firstName: true, lastName: true, email: true } } } });
    expect(out.data[0]).toMatchObject({ user: { name: 'Asha Rao', email: 'a@x.test' }, tenant: { name: 'Acme' } });
  });
  it('averages to one decimal', async () => {
    expect(await setup().svc.summary(NOW)).toEqual({ last30Days: { count: 3, average: 4.3 }, unread: 0 });
  });
  it('has no average without ratings', async () => {
    const t = setup();
    t.db.feedback.aggregate.mockResolvedValueOnce({ _avg: { rating: null as unknown as number }, _count: { _all: 0 } });
    expect((await t.svc.summary(NOW)).last30Days).toEqual({ count: 0, average: null });
  });
  it('marks read with who and when, and 404s a missing one', async () => {
    const t = setup();
    await t.svc.markRead({ id: 'staff1' } as never, 'f1');
    expect(t.db.feedback.update.mock.calls[0]?.[0]).toMatchObject({ where: { id: 'f1' }, data: { status: 'READ', readById: 'staff1' } });
    await expect(t.svc.markRead({ id: 'staff1' } as never, 'nope')).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
  });
});

describe('SubmitFeedbackDto', () => {
  const check = (o: object) => validate(plainToInstance(SubmitFeedbackDto, { rating: 4, category: 'OTHER', message: 'ok', ...o }));
  it('accepts a good one', async () => expect(await check({})).toHaveLength(0));
  it.each([{ message: '   ' }, { message: 'x'.repeat(2001) }, { rating: 0 }, { rating: 6 }, { rating: 3.5 }, { category: 'NOPE' }])('refuses %o', async (o) => {
    expect((await check(o)).length).toBeGreaterThan(0);
  });
});
