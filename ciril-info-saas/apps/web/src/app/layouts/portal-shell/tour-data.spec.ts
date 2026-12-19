import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, CUSTOMER_NAV } from '../../features/portal-routes';
import { ADMIN_TOUR, CUSTOMER_TOUR, nav } from './tour-data';

const paths = (n: typeof CUSTOMER_NAV) => new Set(n.flatMap((s) => s.items.map((i) => i.path)));
const perms = (n: typeof CUSTOMER_NAV) => new Map(n.flatMap((s) => s.items.map((i) => [i.path, i.permission] as const)));

describe('tour steps', () => {
  it.each([['customer', CUSTOMER_TOUR], ['admin', ADMIN_TOUR]] as const)('%s steps all have words', (_n, steps) => {
    expect(steps.length).toBeGreaterThanOrEqual(7);
    for (const s of steps) {
      expect(s.title.trim()).not.toBe('');
      expect(s.body.trim()).not.toBe('');
    }
  });

  it.each([['customer', CUSTOMER_TOUR, CUSTOMER_NAV], ['admin', ADMIN_TOUR, ADMIN_NAV]] as const)('%s steps point at real menu links with the same permission', (_n, steps, menu) => {
    const known = paths(menu);
    const need = perms(menu);
    for (const s of steps.filter((x) => x.target.startsWith('[data-tour="nav:'))) {
      const path = /nav:([^"]+)"/.exec(s.target)![1]!;
      expect(known.has(path), `${path} is in the menu`).toBe(true);
      expect(nav(path)).toBe(s.target);
      expect(s.permission, `${path} permission`).toBe(need.get(path));
    }
  });
});
