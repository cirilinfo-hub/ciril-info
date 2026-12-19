import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromotionsService } from './promotions.service.js';

const user = { id: 'staff-1' } as never;
const meta = {} as never;
const T0 = '2026-12-20T00:00:00.000Z';
const T1 = '2026-12-31T00:00:00.000Z';

function setup(existing: Record<string, unknown> | null = null) {
  const row = (data: Record<string, unknown>) => ({
    id: 'p1', description: null, couponId: null, bannerText: null, popupTitle: null, popupBody: null, ctaLabel: null, ctaUrl: null,
    showBanner: false, showPopup: false, isActive: true, createdAt: new Date(T0), updatedAt: new Date(T0), endsAt: null, ...data,
  });
  const db = {
    promotion: {
      findUnique: vi.fn(async () => (existing ? row(existing) : null)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => row(data)),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => row({ ...existing, ...data })),
      delete: vi.fn(async () => undefined),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
    },
    coupon: { findUnique: vi.fn(async ({ where }: { where: { code?: string; id?: string } }) => (where.code === 'DIWALI' || where.id === 'c1' ? { id: 'c1', code: 'DIWALI' } : null)) },
  };
  const audit = { record: vi.fn(async () => undefined) };
  return { svc: new PromotionsService(db as never, audit as never), db, audit };
}

const valid = { title: 'Year-end sale', showBanner: true, bannerText: '20% off hosting', startsAt: T0 };

describe('PromotionsService admin rules', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => { s = setup(); });
  const refused = (p: Promise<unknown>, message: string) => expect(p).rejects.toMatchObject({ response: { code: 'PROMOTION_INVALID', message } });

  it('needs banner text for a banner', () => refused(s.svc.create(user, { ...valid, bannerText: null } as never, meta), 'Write the banner text.'));
  it('needs a title for a popup', () => refused(s.svc.create(user, { ...valid, showBanner: false, showPopup: true } as never, meta), 'Write the popup title.'));
  it('needs a banner or a popup', () => refused(s.svc.create(user, { ...valid, showBanner: false } as never, meta), 'Choose a banner, a popup, or both.'));
  it('needs the end after the start', () => refused(s.svc.create(user, { ...valid, endsAt: T0 } as never, meta), 'The end must be after the start.'));
  it('refuses a javascript: link', () => refused(s.svc.create(user, { ...valid, ctaLabel: 'Go', ctaUrl: 'javascript:alert(1)' } as never, meta), 'Use a page on this site, like /pricing, or an https:// address.'));
  it('needs a label with a link', () => refused(s.svc.create(user, { ...valid, ctaUrl: '/pricing' } as never, meta), 'Write the button text.'));
  it('refuses an unknown coupon', () => refused(s.svc.create(user, { ...valid, couponCode: 'NOPE' } as never, meta), 'No coupon has that code.'));

  it('creates, resolves the coupon and audits', async () => {
    const out = await s.svc.create(user, { ...valid, ctaLabel: 'See plans', ctaUrl: '/pricing', couponCode: 'DIWALI', endsAt: T1 } as never, meta);
    expect(s.db.promotion.create.mock.calls[0]?.[0].data).toMatchObject({ couponId: 'c1', ctaUrl: '/pricing', showBanner: true });
    expect(out).toMatchObject({ id: 'p1', couponCode: 'DIWALI' });
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'promotion.create', entityType: 'promotion' }));
  });

  it('checks the merged result on update', async () => {
    const t = setup({ title: 'x', showBanner: false, showPopup: true, popupTitle: 'Hi', startsAt: new Date(T0) });
    await expect(t.svc.update(user, 'p1', { showBanner: true } as never, meta)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('404s a missing promotion on remove', async () => {
    await expect(s.svc.remove(user, 'p1', meta)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PromotionsService.active', () => {
  const NOW = new Date('2026-12-20T12:00:00Z');
  const p = (o: Record<string, unknown>) => ({
    id: 'x', title: 't', description: 'private note', couponId: null, bannerText: null, popupTitle: null, popupBody: null, ctaLabel: null, ctaUrl: null,
    showBanner: false, showPopup: false, isActive: true, startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-02T00:00:00Z'), ...o,
  });
  function withRows(rows: ReturnType<typeof p>[], coupons: { id: string; code: string }[] = []) {
    const db = { promotion: { findMany: vi.fn(async () => rows) }, coupon: { findMany: vi.fn(async () => coupons) } };
    return new PromotionsService(db as never, { record: vi.fn() } as never);
  }

  it('gives nothing when nothing is live', async () => {
    expect(await withRows([]).active(NOW)).toEqual({ banner: null, popup: null });
  });
  it('ignores rows that are off, not started or ended, even if the query returned them', async () => {
    const svc = withRows([
      p({ id: 'off', isActive: false, showBanner: true, bannerText: 'a' }),
      p({ id: 'later', startsAt: new Date('2026-12-25T00:00:00Z'), showBanner: true, bannerText: 'b' }),
      p({ id: 'over', endsAt: new Date('2026-12-10T00:00:00Z'), showBanner: true, bannerText: 'c' }),
    ]);
    expect(await svc.active(NOW)).toEqual({ banner: null, popup: null });
  });
  it('uses only banner rows for the banner and popup rows for the popup', async () => {
    const out = await withRows([p({ id: 'b', showBanner: true, bannerText: 'Sale' }), p({ id: 'q', showPopup: true, popupTitle: 'Hello' })]).active(NOW);
    expect(out.banner?.id).toBe('b');
    expect(out.popup?.id).toBe('q');
  });
  it('lets one promotion be both, and the newest win', async () => {
    const out = await withRows([
      p({ id: 'old', showBanner: true, bannerText: 'old' }),
      p({ id: 'new', showBanner: true, bannerText: 'new', showPopup: true, popupTitle: 'new', startsAt: new Date('2026-12-15T00:00:00Z') }),
    ]).active(NOW);
    expect(out.banner?.id).toBe('new');
    expect(out.popup?.id).toBe('new');
  });
  it('exposes no staff or coupon id fields', async () => {
    const out = await withRows([p({ showBanner: true, bannerText: 'Sale', couponId: 'c1' })], [{ id: 'c1', code: 'DIWALI' }]).active(NOW);
    expect(Object.keys(out.banner as object).sort()).toEqual(['couponCode', 'ctaLabel', 'ctaUrl', 'id', 'text']);
    expect(out.banner?.couponCode).toBe('DIWALI');
  });
  it('shows no code when the coupon is not usable now', async () => {
    const out = await withRows([p({ showBanner: true, bannerText: 'Sale', couponId: 'c1' })], []).active(NOW);
    expect(out.banner?.couponCode).toBeNull();
  });
  it('drops an unsafe stored link', async () => {
    const out = await withRows([p({ showBanner: true, bannerText: 'Sale', ctaLabel: 'Go', ctaUrl: 'javascript:alert(1)' })]).active(NOW);
    expect(out.banner).toMatchObject({ ctaLabel: null, ctaUrl: null });
  });
  it('versions the popup by when it was last edited', async () => {
    const out = await withRows([p({ showPopup: true, popupTitle: 'Hi' })]).active(NOW);
    expect(out.popup?.version).toBe(new Date('2026-12-02T00:00:00Z').getTime());
  });
});
