import { describe, expect, it } from 'vitest';
import { companyProfileSchema } from './admin-content.service.js';

const base = { brandName: 'Ciril Info' };

describe('company profile: social media links', () => {
  it('are all empty when nothing is entered', () => {
    expect(companyProfileSchema.parse(base).social).toEqual({ facebook: '', instagram: '', linkedin: '', x: '', youtube: '' });
  });

  it('accepts https addresses and trims them', () => {
    const p = companyProfileSchema.parse({ ...base, social: { facebook: '  https://www.facebook.com/cirilinfo  ', youtube: 'https://youtube.com/@cirilinfo' } });
    expect(p.social.facebook).toBe('https://www.facebook.com/cirilinfo');
    expect(p.social.youtube).toBe('https://youtube.com/@cirilinfo');
    expect(p.social.instagram).toBe('');
  });

  it.each(['http://facebook.com/x', 'javascript:alert(1)', 'facebook.com/cirilinfo', 'https://', 'ftp://example.com/a', 'not a link'])('refuses %s', (bad) => {
    expect(companyProfileSchema.safeParse({ ...base, social: { facebook: bad } }).success).toBe(false);
  });

  it('refuses a network we do not know', () => {
    expect(companyProfileSchema.safeParse({ ...base, social: { myspace: 'https://myspace.com/x' } }).success).toBe(false);
  });
});
