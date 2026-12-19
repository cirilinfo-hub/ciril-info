import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POPUP_DELAY_MS, PromoPopup } from './promo-popup';
import { type ActivePromotions, PromotionsService } from './promotions';

@Component({ template: '' })
class Blank {}

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const popup = (o: Record<string, unknown> = {}): ActivePromotions => ({
  banner: null,
  popup: { id: 'p1', version: 1, title: 'Year-end sale', body: 'Save big', ctaLabel: 'See plans', ctaUrl: '/pricing', couponCode: 'DIWALI', ...o } as never,
});

async function create(active: ActivePromotions | null, url = '/') {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', component: Blank }]), { provide: PromotionsService, useValue: { active: signal(active), load: vi.fn(async () => undefined) } }],
  });
  await TestBed.inject(Router).navigateByUrl(url);
  const f = TestBed.createComponent(PromoPopup);
  f.detectChanges();
  return f;
}
// The dialog moves itself to <body> once rendered, so look there.
const dialog = (_f?: unknown) => document.body.querySelector('[role="dialog"]');
const notNow = () => document.body.querySelector<HTMLButtonElement>('.cf-dialog-foot button')!;

describe('PromoPopup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', store());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.querySelectorAll('.cf-dialog').forEach((d) => d.remove());
  });

  it('opens on the landing page only after the delay, with title, body, code and button', async () => {
    const f = await create(popup());
    expect(dialog(f)).toBeNull();
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    f.detectChanges();
    const el = document.body;
    expect(dialog(f)).not.toBeNull();
    expect(el.textContent).toContain('Year-end sale');
    expect(el.textContent).toContain('Save big');
    expect(el.textContent).toContain('DIWALI');
    expect(el.querySelector('[role="dialog"] a')?.getAttribute('href')).toBe('/pricing');
  });
  it('does not open on other pages', async () => {
    const f = await create(popup(), '/pricing');
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS * 2);
    f.detectChanges();
    expect(dialog(f)).toBeNull();
  });
  it('closing marks it seen, so it does not come back for that version', async () => {
    const f = await create(popup());
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    f.detectChanges();
    notNow().click();
    f.detectChanges();
    expect(dialog(f)).toBeNull();
    TestBed.resetTestingModule();
    const g = await create(popup());
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS * 2);
    g.detectChanges();
    expect(dialog(g)).toBeNull();
  });
  it('comes back as new when the promotion was edited', async () => {
    const f = await create(popup());
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    f.detectChanges();
    notNow().click();
    TestBed.resetTestingModule();
    const g = await create(popup({ version: 2 }));
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    g.detectChanges();
    expect(dialog(g)).not.toBeNull();
  });
  it('does not open over another dialog', async () => {
    const other = document.createElement('div');
    other.className = 'cf-dialog';
    document.body.append(other);
    const f = await create(popup());
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    f.detectChanges();
    expect(dialog(f)).toBeNull();
  });
  it('with blocked storage it opens once and does not reopen after closing', async () => {
    vi.stubGlobal('localStorage', undefined);
    const f = await create(popup());
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    f.detectChanges();
    expect(dialog(f)).not.toBeNull();
    notNow().click();
    f.detectChanges();
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS * 3);
    f.detectChanges();
    expect(dialog(f)).toBeNull();
  });
  it('shows admin text as plain text', async () => {
    const f = await create(popup({ body: '<b>Hi</b>' }));
    await vi.advanceTimersByTimeAsync(POPUP_DELAY_MS + 10);
    f.detectChanges();
    expect(document.body.querySelector('[role="dialog"] b')).toBeNull();
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('<b>Hi</b>');
  });
});
