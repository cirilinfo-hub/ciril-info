import { Injectable, computed, signal } from '@angular/core';

/**
 * The countries we sell in and their currencies (mirrors the API's markets). A customer's country decides the
 * currency they are billed in; a website visitor sees prices in the currency of where they appear to be, and can
 * change it.
 */
export type CountryCode = 'IN' | 'US' | 'CA' | 'AU';
export type CurrencyCode = 'INR' | 'USD' | 'CAD' | 'AUD';

export interface CountryInfo {
  code: CountryCode;
  name: string;
  currency: CurrencyCode;
  locale: string;
  regionLabel: string;
  postalLabel: string;
  postal: RegExp;
  postalHint: string;
  postalMax: number;
  /** Their tax registration on invoices (India: GSTIN, its own field). */
  taxIdLabel: string;
  taxIdHint: string;
}

export const COUNTRIES: readonly CountryInfo[] = [
  { code: 'IN', name: 'India', currency: 'INR', locale: 'en-IN', regionLabel: 'State', postalLabel: 'PIN code', postal: /^[1-9][0-9]{5}$/, postalHint: 'a 6-digit PIN code', postalMax: 6, taxIdLabel: 'GSTIN', taxIdHint: '15 characters, e.g. 29ABCDE1234F1Z5.' },
  { code: 'US', name: 'United States', currency: 'USD', locale: 'en-US', regionLabel: 'State', postalLabel: 'ZIP code', postal: /^[0-9]{5}(-[0-9]{4})?$/, postalHint: 'a 5-digit ZIP code', postalMax: 10, taxIdLabel: 'EIN', taxIdHint: 'Your Employer Identification Number, e.g. 12-3456789.' },
  { code: 'CA', name: 'Canada', currency: 'CAD', locale: 'en-CA', regionLabel: 'Province or territory', postalLabel: 'Postal code', postal: /^[A-Za-z][0-9][A-Za-z] ?[0-9][A-Za-z][0-9]$/, postalHint: 'a postal code like K1A 0B1', postalMax: 7, taxIdLabel: 'GST/HST number', taxIdHint: 'Your 9-digit business number, e.g. 123456789 RT0001.' },
  { code: 'AU', name: 'Australia', currency: 'AUD', locale: 'en-AU', regionLabel: 'State or territory', postalLabel: 'Postcode', postal: /^[0-9]{4}$/, postalHint: 'a 4-digit postcode', postalMax: 4, taxIdLabel: 'ABN', taxIdHint: 'Your 11-digit Australian Business Number.' },
];

export const CURRENCIES: readonly { code: CurrencyCode; label: string; country: CountryCode }[] = [
  { code: 'INR', label: '₹ INR', country: 'IN' },
  { code: 'USD', label: '$ USD', country: 'US' },
  { code: 'CAD', label: 'C$ CAD', country: 'CA' },
  { code: 'AUD', label: 'A$ AUD', country: 'AU' },
];

const LOCALE: Record<string, string> = { INR: 'en-IN', USD: 'en-US', CAD: 'en-CA', AUD: 'en-AU' };

/** The locale that formats a currency the way its own customers expect: ₹1,20,000 · $1,200 · CA$1,200 · A$1,200. */
export const localeFor = (currency: string) => LOCALE[currency] ?? 'en-US';
export const countryOf = (code: string | null | undefined) => COUNTRIES.find((c) => c.code === code) ?? COUNTRIES[0]!;
export const isCurrency = (c: unknown): c is CurrencyCode => typeof c === 'string' && c in LOCALE;

/** Formats an amount in its currency, in that currency's own style. */
export function formatAmount(amount: number | string, currency = 'INR', opts: { trimWhole?: boolean } = {}) {
  const n = Number(amount);
  const whole = opts.trimWhole && Math.abs(n - Math.round(n)) < 0.005;
  return new Intl.NumberFormat(localeFor(currency), { style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(n);
}

const CANADA_ZONES = /^America\/(Toronto|Montreal|Vancouver|Edmonton|Calgary|Winnipeg|Regina|Halifax|St_Johns|Moncton|Glace_Bay|Goose_Bay|Whitehorse|Yellowknife|Iqaluit|Dawson|Dawson_Creek|Fort_Nelson|Creston|Swift_Current|Rankin_Inlet|Resolute|Cambridge_Bay|Inuvik|Atikokan|Blanc-Sablon|Nipigon|Thunder_Bay|Rainy_River|Pangnirtung)$/;

/**
 * Where the visitor probably is, from the browser's time zone and language. Only a starting guess for showing prices:
 * the visitor can change it, and what a customer pays depends on the country they sign up with.
 */
export function guessCountry(timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, languages: readonly string[] = navigator.languages ?? [navigator.language]): CountryCode {
  if (/^Asia\/(Kolkata|Calcutta)$/.test(timeZone)) return 'IN';
  if (/^Australia\//.test(timeZone)) return 'AU';
  if (CANADA_ZONES.test(timeZone)) return 'CA';
  if (/^(America\/|US\/|Pacific\/Honolulu)/.test(timeZone)) {
    return languages.some((l) => /-CA$/i.test(l)) ? 'CA' : 'US';
  }
  const region = languages.map((l) => l.split('-')[1]?.toUpperCase()).find((r) => r && ['IN', 'US', 'CA', 'AU'].includes(r));
  // Anywhere else we do not have a local currency for: show US dollars.
  return (region as CountryCode | undefined) ?? 'US';
}

const KEY = 'ci.siteCurrency';

/**
 * The currency the public website shows prices in. Remembered on this device once the visitor picks one. Only
 * currencies with published prices are offered: until a currency has prices, visitors who would see it get Indian
 * rupees (or whichever currency is priced) rather than an empty pricing page.
 */
@Injectable({ providedIn: 'root' })
export class SiteCurrency {
  /** What the visitor picked, or our guess. */
  private readonly chosen = signal<CurrencyCode>(this.initial());
  /** Currencies the published catalogue has prices in; null until the catalogue has loaded. */
  readonly available = signal<CurrencyCode[] | null>(null);
  /** The currency actually shown. */
  readonly currency = computed<CurrencyCode>(() => {
    const c = this.chosen();
    const avail = this.available();
    if (!avail?.length || avail.includes(c)) return c;
    return avail.includes('INR') ? 'INR' : avail[0]!;
  });
  /** The choices for the header switcher, in our usual order. */
  readonly options = computed(() => {
    const avail = this.available();
    return avail ? CURRENCIES.filter((c) => avail.includes(c.code)) : [];
  });

  private initial(): CurrencyCode {
    try {
      const saved = localStorage.getItem(KEY);
      if (isCurrency(saved)) return saved;
    } catch {
      /* storage blocked: fall back to the guess */
    }
    return countryOf(guessCountry()).currency;
  }

  /** The country that goes with the currency shown, to preselect on sign-up. */
  country(): CountryCode {
    return CURRENCIES.find((c) => c.code === this.currency())?.country ?? 'IN';
  }

  set(c: CurrencyCode) {
    this.chosen.set(c);
    try {
      localStorage.setItem(KEY, c);
    } catch {
      /* not remembered, still applied */
    }
  }
}
