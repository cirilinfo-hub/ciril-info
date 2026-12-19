const LABELS: Record<string, string> = { PORTAL: 'Portal', HOSTING: 'Hosting', DOMAINS: 'Domains', BILLING: 'Billing', SUPPORT: 'Support', OTHER: 'Other' };

/** "★★★★☆" for a 1–5 rating. */
export function stars(rating: number): string {
  const n = Math.max(0, Math.min(5, Math.round(rating)));
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

export const categoryLabel = (key: string): string => LABELS[key] ?? key;

export const averageText = (avg: number | null): string => (avg === null ? 'No ratings yet' : `${avg.toFixed(1)} / 5`);

export const CATEGORY_OPTIONS = Object.entries(LABELS).map(([key, label]) => ({ key, label }));
