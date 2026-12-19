/** What the sidebar logic needs to know about a menu section. Sections are told apart by their label, so labels must be unique. */
export interface NavLike {
  label: string;
  items: { path: string; label: string }[];
}

/**
 * The menu entry a path belongs to: the home entry matches only "/", any other matches its own path or a page below it, and
 * the longest matching path wins. The path has no query string and no /admin or /portal prefix.
 */
export function bestMatch(sections: readonly NavLike[], path: string): { section: string; item: string; len: number } | null {
  let best: { section: string; item: string; len: number } | null = null;
  for (const s of sections) {
    for (const i of s.items) {
      const hit = i.path === '/' ? path === '/' : path === i.path || path.startsWith(i.path + '/');
      if (hit && (!best || i.path.length > best.len)) best = { section: s.label, item: i.label, len: i.path.length };
    }
  }
  return best;
}

/** The labels of the groups the user has closed, from browser storage. Anything missing, blocked or malformed means "none closed". */
export function readCollapsed(storage: Pick<Storage, 'getItem'> | null, key: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? 'null');
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Remembers the closed groups. Storage may be missing, blocked or full: then they are simply not remembered. */
export function writeCollapsed(storage: Pick<Storage, 'setItem'> | null, key: string, collapsed: ReadonlySet<string>): void {
  try {
    storage?.setItem(key, JSON.stringify([...collapsed]));
  } catch {
    /* not remembered */
  }
}

/**
 * Whether a group shows its items. A closed group still opens for the page the user is on (so they never lose their place),
 * and the icon-only rail has no group headings to open, so there every group shows.
 */
export function isGroupOpen(label: string, collapsed: ReadonlySet<string>, activeLabel: string | null, rail: boolean): boolean {
  return rail || label === activeLabel || !collapsed.has(label);
}
