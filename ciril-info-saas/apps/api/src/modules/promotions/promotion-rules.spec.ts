import { describe, expect, it } from 'vitest';
import { isLive, isSafeLink, newest } from './promotion-rules.js';

const at = (s: string) => new Date(s);
const now = at('2026-12-20T00:00:00Z');

describe('isLive', () => {
  const base = { isActive: true, startsAt: at('2026-12-19T00:00:00Z'), endsAt: null as Date | null };
  it('is off when switched off', () => expect(isLive({ ...base, isActive: false }, now)).toBe(false));
  it('is off before it starts', () => expect(isLive({ ...base, startsAt: at('2026-12-21T00:00:00Z') }, now)).toBe(false));
  it('is on at the exact start', () => expect(isLive({ ...base, startsAt: now }, now)).toBe(true));
  it('has no end when endsAt is empty', () => expect(isLive(base, now)).toBe(true));
  it('is off at the exact end', () => expect(isLive({ ...base, endsAt: now }, now)).toBe(false));
  it('is on just before the end', () => expect(isLive({ ...base, endsAt: at('2026-12-20T00:00:01Z') }, now)).toBe(true));
});

describe('isSafeLink', () => {
  it.each(['/pricing', '/portal/register?ref=A1', 'https://example.com/x'])('accepts %s', (u) => expect(isSafeLink(u)).toBe(true));
  it.each([
    '//evil.example',
    '/\\evil.example',
    'http://example.com',
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,x',
    '/ path with space',
    '',
    `/${'a'.repeat(500)}`,
  ])('refuses %s', (u) => expect(isSafeLink(u)).toBe(false));
});

describe('newest', () => {
  const row = (id: string, startsAt: string, createdAt: string) => ({ id, startsAt: at(startsAt), createdAt: at(createdAt) });
  it('takes the later start', () => {
    expect(newest([row('a', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'), row('b', '2026-12-05T00:00:00Z', '2026-11-01T00:00:00Z')])?.id).toBe('b');
  });
  it('breaks a tie by creation time', () => {
    expect(newest([row('a', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'), row('b', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')])?.id).toBe('b');
  });
  it('is null for none', () => expect(newest([])).toBeNull());
});
