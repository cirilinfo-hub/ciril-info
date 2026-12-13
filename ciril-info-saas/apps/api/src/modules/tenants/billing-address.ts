import { BadRequestException } from '@nestjs/common';
import { market, normalisePostal, regionName } from '../../common/geo/markets.js';
import type { PostalAddressDto } from './addresses.dto.js';

/** A state or province code and a postal code, checked against one country's list and format. */
export function checkRegion(country: string, stateCode: string | undefined, postalCode: string | undefined) {
  const m = market(country);
  const fields: { field: string; message: string }[] = [];
  const state = stateCode !== undefined ? regionName(country, stateCode) : undefined;
  if (stateCode !== undefined && !state) fields.push({ field: 'stateCode', message: `Choose a ${m.regionLabel.toLowerCase()} in ${m.name}.` });
  const postal = postalCode !== undefined ? normalisePostal(country, postalCode) : undefined;
  if (postal !== undefined && !m.postal.test(postal)) fields.push({ field: 'postalCode', message: `Enter ${m.postalHint}.` });
  if (fields.length) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: fields.map((f) => f.message).join(' '), details: fields });
  return { state, postal };
}

/** The first billing address of a new organisation (from sign-up or Add Customer), ready to save. */
export function newBillingAddress(country: string, a: PostalAddressDto) {
  const { state, postal } = checkRegion(country, a.stateCode, a.postalCode);
  return { label: 'Billing', line1: a.line1, line2: a.line2 || null, city: a.city, state: state!, stateCode: a.stateCode, postalCode: postal!, country, isDefault: true };
}
