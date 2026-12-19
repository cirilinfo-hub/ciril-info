export type PromoWindow = { isActive: boolean; startsAt: Date; endsAt: Date | null };

/** A promotion shows only while it is switched on and inside its dates. */
export function isLive(p: PromoWindow, now: Date): boolean {
  return p.isActive && p.startsAt <= now && (p.endsAt === null || now < p.endsAt);
}

/** A button may lead to a page on this site ("/pricing") or an https:// address; nothing else. */
export function isSafeLink(url: string): boolean {
  if (url.length < 1 || url.length > 500) return false;
  if (/\s/.test(url) || [...url].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return false;
  if (url.startsWith('/')) return url[1] !== '/' && url[1] !== '\\';
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** The promotion that started last wins; on a tie, the one made last. */
export function newest<T extends { startsAt: Date; createdAt: Date }>(rows: readonly T[]): T | null {
  let best: T | null = null;
  for (const r of rows) {
    if (!best || r.startsAt > best.startsAt || (r.startsAt.getTime() === best.startsAt.getTime() && r.createdAt > best.createdAt)) best = r;
  }
  return best;
}
