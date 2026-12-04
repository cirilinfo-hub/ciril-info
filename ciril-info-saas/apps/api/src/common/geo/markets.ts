import { GST_STATES } from '../india/gst-states.js';

/**
 * The countries we sell in, and what each one means for a customer: the currency they are billed in, the regions an
 * address can be in, what a postal code looks like, and what their tax registration is called. Fixed facts, not
 * business data. A customer's country decides their currency; an organisation's addresses are all in that country.
 */
export type CountryCode = 'IN' | 'US' | 'CA' | 'AU';
export type CurrencyCode = 'INR' | 'USD' | 'CAD' | 'AUD';

export interface Market {
  country: CountryCode;
  name: string;
  currency: CurrencyCode;
  /** For formatting money and dates in the browser. */
  locale: string;
  regionLabel: string;
  regions: readonly { code: string; name: string }[];
  postalLabel: string;
  postal: RegExp;
  postalHint: string;
  /** The customer's own tax registration, shown on invoices. India uses the GSTIN field instead. */
  taxIdLabel: string;
  taxId: RegExp;
}

const US_STATES = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'],
  ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'],
  ['IN', 'Indiana'], ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'],
  ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'],
  ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'],
  ['ND', 'North Dakota'], ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'],
  ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'], ['PR', 'Puerto Rico'],
] as const;

const CA_PROVINCES = [
  ['AB', 'Alberta'], ['BC', 'British Columbia'], ['MB', 'Manitoba'], ['NB', 'New Brunswick'], ['NL', 'Newfoundland and Labrador'],
  ['NS', 'Nova Scotia'], ['NT', 'Northwest Territories'], ['NU', 'Nunavut'], ['ON', 'Ontario'], ['PE', 'Prince Edward Island'],
  ['QC', 'Quebec'], ['SK', 'Saskatchewan'], ['YT', 'Yukon'],
] as const;

const AU_STATES = [
  ['ACT', 'Australian Capital Territory'], ['NSW', 'New South Wales'], ['NT', 'Northern Territory'], ['QLD', 'Queensland'],
  ['SA', 'South Australia'], ['TAS', 'Tasmania'], ['VIC', 'Victoria'], ['WA', 'Western Australia'],
] as const;

const pairs = (l: readonly (readonly [string, string])[]) => l.map(([code, name]) => ({ code, name }));

export const MARKETS: Readonly<Record<CountryCode, Market>> = {
  IN: {
    country: 'IN', name: 'India', currency: 'INR', locale: 'en-IN',
    regionLabel: 'State', regions: GST_STATES, postalLabel: 'PIN code', postal: /^[1-9][0-9]{5}$/, postalHint: 'a 6-digit PIN code',
    taxIdLabel: 'GSTIN', taxId: /^[0-9]{2}[A-Z0-9]{13}$/,
  },
  US: {
    country: 'US', name: 'United States', currency: 'USD', locale: 'en-US',
    regionLabel: 'State', regions: pairs(US_STATES), postalLabel: 'ZIP code', postal: /^[0-9]{5}(-[0-9]{4})?$/, postalHint: 'a 5-digit ZIP code',
    taxIdLabel: 'EIN', taxId: /^[0-9]{2}-?[0-9]{7}$/,
  },
  CA: {
    country: 'CA', name: 'Canada', currency: 'CAD', locale: 'en-CA',
    regionLabel: 'Province or territory', regions: pairs(CA_PROVINCES), postalLabel: 'Postal code', postal: /^[A-CEGHJ-NPRSTVXY][0-9][A-CEGHJ-NPRSTV-Z] ?[0-9][A-CEGHJ-NPRSTV-Z][0-9]$/i, postalHint: 'a postal code like K1A 0B1',
    taxIdLabel: 'GST/HST number', taxId: /^[0-9]{9}( ?RT ?[0-9]{4})?$/i,
  },
  AU: {
    country: 'AU', name: 'Australia', currency: 'AUD', locale: 'en-AU',
    regionLabel: 'State or territory', regions: pairs(AU_STATES), postalLabel: 'Postcode', postal: /^[0-9]{4}$/, postalHint: 'a 4-digit postcode',
    taxIdLabel: 'ABN', taxId: /^[0-9]{2} ?[0-9]{3} ?[0-9]{3} ?[0-9]{3}$/,
  },
};

export const COUNTRY_CODES = Object.keys(MARKETS) as CountryCode[];
export const CURRENCY_CODES = COUNTRY_CODES.map((c) => MARKETS[c].currency);

export const isCountry = (c: unknown): c is CountryCode => typeof c === 'string' && c in MARKETS;
export const market = (c: string | null | undefined): Market => (isCountry(c) ? MARKETS[c] : MARKETS.IN);
export const currencyFor = (c: string | null | undefined): CurrencyCode => market(c).currency;
export const regionName = (country: string, code: string) => market(country).regions.find((r) => r.code === code)?.name;

/** "k1a0b1" → "K1A 0B1"; other countries are kept as typed. */
export function normalisePostal(country: string, postal: string): string {
  const p = postal.trim().toUpperCase();
  return country === 'CA' ? p.replace(/\s+/g, '').replace(/^(.{3})(.{3})$/, '$1 $2') : p;
}

/** The public description of each market, for forms in the browser. */
export const marketsForClient = () =>
  COUNTRY_CODES.map((c) => {
    const m = MARKETS[c];
    return { country: m.country, name: m.name, currency: m.currency, locale: m.locale, regionLabel: m.regionLabel, regions: m.regions, postalLabel: m.postalLabel, postalHint: m.postalHint, taxIdLabel: m.taxIdLabel };
  });
