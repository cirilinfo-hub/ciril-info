/** The guided tours: one for each portal. */
export const TOURS = ['customer', 'admin'] as const;
export type Tour = (typeof TOURS)[number];

/** The tours a person has finished or skipped, with one more added. Adding twice changes nothing. */
export function addTour(seen: readonly string[], tour: Tour): string[] {
  return seen.includes(tour) ? [...seen] : [...seen, tour];
}
