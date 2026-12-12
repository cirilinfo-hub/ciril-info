import { describe, expect, it } from 'vitest';
import { buildSitemap } from './sitemap.js';

describe('buildSitemap', () => {
  it('lists each page once, under the public address', () => {
    const xml = buildSitemap('https://cirilinfo.com/', ['/', '/pricing', '/pricing']);
    expect(xml).toContain('<loc>https://cirilinfo.com/</loc>');
    expect(xml.match(/\/pricing</g)).toHaveLength(1);
  });

  it('escapes characters that would break the XML', () => {
    expect(buildSitemap('https://cirilinfo.com', ['/help/a&b'])).toContain('/help/a&#38;b');
  });
});
