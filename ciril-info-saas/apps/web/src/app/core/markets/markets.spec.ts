import { TestBed } from '@angular/core/testing';
import { SiteCurrency, formatAmount, guessCountry } from './markets';

describe('guessCountry', () => {
  it('reads the time zone first, then the browser language', () => {
    expect(guessCountry('Asia/Kolkata', ['en-IN'])).toBe('IN');
    expect(guessCountry('Australia/Sydney', ['en-GB'])).toBe('AU');
    expect(guessCountry('America/Toronto', ['en-US'])).toBe('CA');
    expect(guessCountry('America/New_York', ['en-US'])).toBe('US');
    expect(guessCountry('America/New_York', ['fr-CA'])).toBe('CA');
    expect(guessCountry('Europe/London', ['en-GB'])).toBe('US');
  });
});

describe('formatAmount', () => {
  it('formats each currency in its own style', () => {
    expect(formatAmount(120000, 'INR', { trimWhole: true })).toBe('₹1,20,000');
    expect(formatAmount(12.5, 'USD')).toBe('$12.50');
  });
});

describe('SiteCurrency', () => {
  beforeEach(() => {
    try {
      localStorage.removeItem('ci.siteCurrency');
    } catch {
      /* no storage */
    }
  });

  it('never shows a currency nothing is priced in', () => {
    const cur = TestBed.inject(SiteCurrency);
    cur.set('USD');
    expect(cur.currency()).toBe('USD'); // catalogue not loaded yet
    cur.available.set(['INR']);
    expect(cur.currency()).toBe('INR');
    expect(cur.country()).toBe('IN');
    expect(cur.options().map((o) => o.code)).toEqual(['INR']);
    cur.available.set(['INR', 'USD']);
    expect(cur.currency()).toBe('USD'); // their choice comes back once it is priced
    cur.available.set(['AUD']);
    expect(cur.currency()).toBe('AUD');
  });
});
