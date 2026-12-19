import { describe, expect, it, vi } from 'vitest';
import { bannerClosed, closeBanner, markPopupSeen, popupSeen, safeHref } from './promotions';

function fakeStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('popup memory', () => {
  it('is unseen until marked, and unseen again for a new version', () => {
    const s = fakeStorage();
    expect(popupSeen(s, 'p1', 1)).toBe(false);
    markPopupSeen(s, 'p1', 1);
    expect(popupSeen(s, 'p1', 1)).toBe(true);
    expect(popupSeen(s, 'p1', 2)).toBe(false);
    expect(popupSeen(s, 'p2', 1)).toBe(false);
  });
  it('never throws without working storage', () => {
    const broken = { getItem: vi.fn(() => { throw new Error('blocked'); }), setItem: vi.fn(() => { throw new Error('blocked'); }) };
    for (const s of [null, undefined, broken]) {
      expect(popupSeen(s, 'p', 1)).toBe(false);
      expect(bannerClosed(s, 'p')).toBe(false);
      expect(() => markPopupSeen(s, 'p', 1)).not.toThrow();
      expect(() => closeBanner(s, 'p')).not.toThrow();
    }
  });
});

describe('banner memory', () => {
  it('remembers a closed banner per promotion', () => {
    const s = fakeStorage();
    closeBanner(s, 'a');
    expect(bannerClosed(s, 'a')).toBe(true);
    expect(bannerClosed(s, 'b')).toBe(false);
  });
});

describe('safeHref', () => {
  it.each(['/pricing', 'https://x.test'])('accepts %s', (u) => expect(safeHref(u)).toBe(u));
  it.each(['javascript:alert(1)', '//x.test', 'http://x.test', null, undefined, '', '/a b'])('refuses %s', (u) => expect(safeHref(u)).toBeNull());
});
