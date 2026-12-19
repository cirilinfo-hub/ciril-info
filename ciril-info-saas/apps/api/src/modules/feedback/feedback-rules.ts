export const FEEDBACK_CATEGORIES = ['PORTAL', 'HOSTING', 'DOMAINS', 'BILLING', 'SUPPORT', 'OTHER'] as const;
export type FeedbackCategoryKey = (typeof FEEDBACK_CATEGORIES)[number];

/** How many pieces of feedback one person may send in any 24 hours. */
export const FEEDBACK_DAILY_LIMIT = 5;

/** The page the customer was on: a path inside the portal, without query or fragment; anything else is dropped. */
export function cleanPage(input: string | null | undefined): string | null {
  if (!input) return null;
  const path = input.split(/[?#]/)[0] ?? '';
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  if (path.length > 200 || /\s/.test(path)) return null;
  return path;
}
