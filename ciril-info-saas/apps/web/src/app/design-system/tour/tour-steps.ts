export interface TourStep {
  /** A CSS selector for what the step points at. */
  target: string;
  title: string;
  body: string;
  /** The permission the person needs for the step to make sense; steps they cannot use are left out. */
  permission?: string;
}

/** The steps that can be shown now: permitted, and pointing at something that is on screen. Order is kept. */
export function visibleSteps(steps: readonly TourStep[], env: { can: (permission: string) => boolean; present: (selector: string) => boolean }): TourStep[] {
  return steps.filter((s) => (!s.permission || env.can(s.permission)) && env.present(s.target));
}

export function clampIndex(i: number, length: number): number {
  return Math.max(0, Math.min(i, length - 1));
}
