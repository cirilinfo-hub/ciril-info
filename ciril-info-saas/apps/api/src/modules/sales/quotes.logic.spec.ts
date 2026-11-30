import { invoiceDescription, quoteNumber, quoteProblem, quoteTotals, type QuoteLine } from './quotes.logic.js';

const line = (over: Partial<QuoteLine> = {}): QuoteLine => ({ description: 'Website design', quantity: 1, unitPaise: 2_500_000, recurring: false, ...over });

describe('quoteProblem', () => {
  it('accepts one-time work with no billing period', () => {
    expect(quoteProblem([line()], null)).toBeNull();
  });

  it('accepts recurring work with a billing period', () => {
    expect(quoteProblem([line(), line({ description: 'SEO', unitPaise: 800_000, recurring: true })], 'MONTHLY')).toBeNull();
  });

  it('needs at least one line', () => {
    expect(quoteProblem([], null)).toMatch(/at least one line/);
  });

  it('needs a period when a line recurs, and none when nothing does', () => {
    expect(quoteProblem([line({ recurring: true })], null)).toMatch(/how often/);
    expect(quoteProblem([line()], 'MONTHLY')).toMatch(/leave the billing period empty/);
    expect(quoteProblem([line({ recurring: true })], 'ONE_TIME')).toMatch(/how often/);
  });

  it('refuses a quote of nothing', () => {
    expect(quoteProblem([line({ unitPaise: 0 })], null)).toMatch(/more than zero/);
  });
});

describe('quoteTotals', () => {
  it('bills every line first, then only the recurring ones, with tax on each', () => {
    const t = quoteTotals([line({ quantity: 2, unitPaise: 1_000_000 }), line({ description: 'SEO', unitPaise: 500_000, recurring: true })], 18);
    expect(t.first).toMatchObject({ subtotal: '25000.00', taxTotal: '4500.00', total: '29500.00' });
    expect(t.recurring).toMatchObject({ subtotal: '5000.00', taxTotal: '900.00', total: '5900.00' });
  });

  it('has no recurring total for one-time work', () => {
    expect(quoteTotals([line()], 18).recurring).toBeNull();
  });

  it('adds no tax when no rate is configured', () => {
    expect(quoteTotals([line()], 0).first.total).toBe('25000.00');
  });
});

describe('numbers and descriptions', () => {
  it('numbers quotes per financial year (IST)', () => {
    expect(quoteNumber(new Date('2026-11-30T10:00:00Z'), 7)).toBe('QT-2026-27-000007');
    // 31 March 23:00 IST is still the old year; 1 April 00:30 IST is the new one.
    expect(quoteNumber(new Date('2027-03-31T17:30:00Z'), 1)).toBe('QT-2026-27-000001');
    expect(quoteNumber(new Date('2027-03-31T19:00:00Z'), 1)).toBe('QT-2027-28-000001');
  });

  it('says how often a recurring line is billed', () => {
    expect(invoiceDescription({ description: 'SEO retainer', recurring: true }, 'MONTHLY')).toBe('SEO retainer (monthly)');
    expect(invoiceDescription({ description: 'Hosting care', recurring: true }, 'BIENNIAL')).toBe('Hosting care (every 2 years)');
    expect(invoiceDescription({ description: 'Logo', recurring: false }, 'MONTHLY')).toBe('Logo');
  });
});
