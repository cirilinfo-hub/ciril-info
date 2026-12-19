import { bestMatch, isGroupOpen, readCollapsed, writeCollapsed } from './nav-groups';

const nav = [
  { label: 'Overview', items: [{ path: '/', label: 'Dashboard' }] },
  { label: 'My services', items: [{ path: '/hosting', label: 'Hosting' }, { path: '/hosting/plans', label: 'Hosting plans' }] },
  { label: 'Billing', items: [{ path: '/invoices', label: 'Invoices' }, { path: '/quotes', label: 'Quotes' }] },
];

describe('bestMatch', () => {
  it('finds the section and page for a path, including a page below a menu entry', () => {
    expect(bestMatch(nav, '/invoices/abc')).toMatchObject({ section: 'Billing', item: 'Invoices' });
    expect(bestMatch(nav, '/quotes')).toMatchObject({ section: 'Billing', item: 'Quotes' });
  });

  it('the home entry matches only the home path', () => {
    expect(bestMatch(nav, '/')).toMatchObject({ section: 'Overview', item: 'Dashboard' });
    expect(bestMatch(nav, '/elsewhere')).toBeNull();
  });

  it('does not match a path that only starts with the same letters', () => {
    expect(bestMatch(nav, '/invoices-old')).toBeNull();
  });

  it('the longest matching entry wins', () => {
    expect(bestMatch(nav, '/hosting/plans/x')).toMatchObject({ item: 'Hosting plans' });
    expect(bestMatch(nav, '/hosting/abc')).toMatchObject({ item: 'Hosting' });
  });
});

describe('readCollapsed', () => {
  const store = (value: string | null) => ({ getItem: () => value });

  it('is empty without storage, when storage throws, or when the value is junk', () => {
    expect(readCollapsed(null, 'k').size).toBe(0);
    expect(readCollapsed({ getItem: () => { throw new Error('blocked'); } }, 'k').size).toBe(0);
    expect(readCollapsed(store(null), 'k').size).toBe(0);
    expect(readCollapsed(store('not json'), 'k').size).toBe(0);
    expect(readCollapsed(store('{"a":1}'), 'k').size).toBe(0);
  });

  it('reads the saved labels and drops anything that is not text', () => {
    expect([...readCollapsed(store('["Billing","Help"]'), 'k')]).toEqual(['Billing', 'Help']);
    expect([...readCollapsed(store('[1,"Billing",null]'), 'k')]).toEqual(['Billing']);
  });

  it('asks storage for the key it was given', () => {
    const getItem = vi.fn(() => '["Billing"]');
    readCollapsed({ getItem }, 'ci.portal.nav.customer');
    expect(getItem).toHaveBeenCalledWith('ci.portal.nav.customer');
  });
});

describe('writeCollapsed', () => {
  it('saves the labels as a list', () => {
    const setItem = vi.fn();
    writeCollapsed({ setItem }, 'k', new Set(['Billing']));
    expect(setItem).toHaveBeenCalledWith('k', '["Billing"]');
  });

  it('never throws when storage is missing or blocked', () => {
    expect(() => writeCollapsed(null, 'k', new Set(['Billing']))).not.toThrow();
    expect(() => writeCollapsed({ setItem: () => { throw new Error('full'); } }, 'k', new Set())).not.toThrow();
  });
});

describe('isGroupOpen', () => {
  it('is open unless the user closed it', () => {
    expect(isGroupOpen('Billing', new Set(), null, false)).toBe(true);
    expect(isGroupOpen('Billing', new Set(['Billing']), null, false)).toBe(false);
  });

  it('the group holding the current page stays open even if it was closed', () => {
    expect(isGroupOpen('Billing', new Set(['Billing']), 'Billing', false)).toBe(true);
    expect(isGroupOpen('Help', new Set(['Help']), 'Billing', false)).toBe(false);
  });

  it('in the icon rail every group shows its items', () => {
    expect(isGroupOpen('Billing', new Set(['Billing']), null, true)).toBe(true);
  });

  it('a saved label that matches no group is harmless', () => {
    expect(isGroupOpen('Billing', new Set(['Gone']), null, false)).toBe(true);
  });
});
