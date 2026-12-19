import { describe, expect, it } from 'vitest';
import type { Promotion } from '../admin-promotions.api';
import { emptyForm, formFromPromotion, promotionStatus, toPayload } from './promotion-form';

const promo = (o: Partial<Promotion> = {}): Promotion => ({
  id: 'p', title: 'Sale', description: null, showBanner: true, bannerText: '20% off', showPopup: false, popupTitle: null, popupBody: null,
  ctaLabel: null, ctaUrl: null, couponCode: null, startsAt: '2026-12-01T00:00:00.000Z', endsAt: null, isActive: true, createdAt: '2026-12-01T00:00:00.000Z', ...o,
});

describe('toPayload', () => {
  it('turns blanks into null and dates into ISO', () => {
    const f = { ...emptyForm(new Date('2026-12-20T10:00:00')), title: ' Sale ', bannerText: '20% off', ctaLabel: ' ', ctaUrl: '', couponCode: '  ' };
    const p = toPayload(f);
    expect(p['title']).toBe('Sale');
    expect(p['ctaLabel']).toBeNull();
    expect(p['ctaUrl']).toBeNull();
    expect(p['couponCode']).toBeNull();
    expect(p['endsAt']).toBeNull();
    expect(p['startsAt']).toBe(new Date('2026-12-20T10:00:00').toISOString());
  });
  it('keeps an end date as ISO', () => {
    const p = toPayload({ ...emptyForm(new Date('2026-12-20T10:00:00')), endsAt: '2026-12-31T23:59' });
    expect(p['endsAt']).toBe(new Date('2026-12-31T23:59').toISOString());
  });
});

describe('formFromPromotion', () => {
  it('round-trips through the payload', () => {
    const p = promo({ showPopup: true, popupTitle: 'Hi', ctaLabel: 'Go', ctaUrl: '/pricing', couponCode: 'DIWALI', endsAt: '2026-12-31T00:00:00.000Z' });
    const back = toPayload(formFromPromotion(p));
    expect(back).toMatchObject({ title: 'Sale', popupTitle: 'Hi', ctaUrl: '/pricing', couponCode: 'DIWALI', startsAt: p.startsAt, endsAt: p.endsAt });
  });
});

describe('promotionStatus', () => {
  const now = new Date('2026-12-20T00:00:00Z');
  it('is Off when switched off, whatever the dates', () => expect(promotionStatus(promo({ isActive: false }), now)).toBe('Off'));
  it('is Scheduled before it starts', () => expect(promotionStatus(promo({ startsAt: '2026-12-25T00:00:00Z' }), now)).toBe('Scheduled'));
  it('is Live inside its dates', () => expect(promotionStatus(promo({ endsAt: '2026-12-30T00:00:00Z' }), now)).toBe('Live'));
  it('is Ended after its end', () => expect(promotionStatus(promo({ endsAt: '2026-12-10T00:00:00Z' }), now)).toBe('Ended'));
});
