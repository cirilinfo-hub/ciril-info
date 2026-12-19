import { describe, expect, it } from 'vitest';
import { cleanPage } from './feedback-rules.js';

describe('cleanPage', () => {
  it('keeps the path and drops the query and fragment', () => expect(cleanPage('/hosting/abc?x=1#top')).toBe('/hosting/abc'));
  it('keeps the root', () => expect(cleanPage('/')).toBe('/'));
  it.each(['https://evil.example/x', '//x', 'hosting', '', null, undefined, '/a b', `/${'a'.repeat(200)}`])('stores nothing for %s', (v) => expect(cleanPage(v)).toBeNull());
});
