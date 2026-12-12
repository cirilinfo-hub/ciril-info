import { describe, expect, it } from 'vitest';
import { canonicalUrl } from './seo';

describe('canonicalUrl', () => {
  it('drops the query, the fragment and any trailing slash', () => {
    expect(canonicalUrl('https://cirilinfo.com', '/pricing/?plan=a#top')).toBe('https://cirilinfo.com/pricing');
  });

  it('keeps the slash for the home page', () => {
    expect(canonicalUrl('https://cirilinfo.com/', '/')).toBe('https://cirilinfo.com/');
  });
});
