import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromoBanner } from './promo-banner';
import { type ActivePromotions, PromotionsService } from './promotions';

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

function create(active: ActivePromotions | null) {
  TestBed.configureTestingModule({ providers: [{ provide: PromotionsService, useValue: { active: signal(active), load: vi.fn(async () => undefined) } }] });
  const f = TestBed.createComponent(PromoBanner);
  f.detectChanges();
  return f;
}
const banner = (o: Partial<NonNullable<ActivePromotions['banner']>> = {}) => ({ banner: { id: 'b1', text: '20% off', ctaLabel: null, ctaUrl: null, couponCode: null, ...o }, popup: null });

describe('PromoBanner', () => {
  beforeEach(() => vi.stubGlobal('sessionStorage', store()));
  afterEach(() => vi.unstubAllGlobals());

  it('shows the text and the button', () => {
    const el: HTMLElement = create(banner({ ctaLabel: 'See plans', ctaUrl: '/pricing' })).nativeElement;
    expect(el.textContent).toContain('20% off');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/pricing');
  });
  it('shows admin text as plain text, not HTML', () => {
    const el: HTMLElement = create(banner({ text: '<b>Sale</b>' })).nativeElement;
    expect(el.querySelector('b')).toBeNull();
    expect(el.textContent).toContain('<b>Sale</b>');
  });
  it('shows no button for an unsafe link', () => {
    const el: HTMLElement = create(banner({ ctaLabel: 'Go', ctaUrl: 'javascript:alert(1)' })).nativeElement;
    expect(el.querySelector('a')).toBeNull();
  });
  it('renders nothing when there is no banner', () => {
    expect((create({ banner: null, popup: null }).nativeElement as HTMLElement).querySelector('.ci-promo-banner')).toBeNull();
  });
  it('hides after the close button and stays hidden when closed before', () => {
    const f = create(banner());
    (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.ci-promo-close')!.click();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.ci-promo-banner')).toBeNull();
    TestBed.resetTestingModule();
    expect((create(banner()).nativeElement as HTMLElement).querySelector('.ci-promo-banner')).toBeNull();
  });
  it('can still be closed for the page when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', undefined);
    const f = create(banner());
    (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.ci-promo-close')!.click();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.ci-promo-banner')).toBeNull();
  });
});
