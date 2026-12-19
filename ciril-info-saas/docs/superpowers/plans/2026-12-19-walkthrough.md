# Walkthrough (slice 4 of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New customers and new staff are shown around once, automatically; anyone can replay the tour from the sidebar or the profile menu.

**Architecture:** A flag on the user (`users.tours_seen`) says which tours they have finished or skipped; `GET /auth/me` returns it and `POST /auth/me/tours` adds to it. A small own-built `ci-tour` component (no library) shows steps defined as data next to each portal's menu. Pure helpers choose which steps can be shown.

**Tech Stack:** NestJS 12 / Prisma 7 / Vitest; Angular 21 signals; SCSS.

**Spec:** `docs/superpowers/specs/2026-12-19-portal-experience-design.md`, section "4. Walkthrough".

## Global Constraints

- Tour names: `customer` and `admin`. `users.tours_seen text[] NOT NULL DEFAULT '{}'`; the migration sets **every existing user** to `{customer,admin}` so nobody with history is interrupted; only accounts created afterwards start empty.
- `POST /auth/me/tours` body `{ tour: 'customer' | 'admin' }`: adds the name once (idempotent), for the signed-in user only; returns `{ toursSeen: string[] }`. `GET /auth/me` returns `user.toursSeen`.
- The tour starts by itself only when the signed-in portal's tour is not in `toursSeen`, the person has no pending password change or two-step setup (the normal portal is showing), and not while a dialog is open. It starts about 1 second after the page is ready.
- Skipping, finishing, or pressing Escape records it. Replay from "Take the tour" records nothing new.
- A step is shown only if its permission is held (when it has one) and its target is on screen (visible, non-zero size). Hidden steps are skipped silently; if none remain, nothing starts. The counter ("2 of 5") counts only the shown steps.
- Keyboard: Right/Left arrows = next/back, Escape = skip, Tab stays inside the card. The card is `role="dialog"` with `aria-modal`, labelled by its title; each step is announced through an `aria-live="polite"` region. Focus moves to the card's Next button and is restored to what had it before when the tour ends.
- Motion respects `prefers-reduced-motion` (no animated move of the spotlight). Under 768 px wide the card is a bottom sheet with no spotlight.
- Tour text is plain English, no marketing; copy lives in the steps files so it is easy to edit.
- Web imports extensionless; API relative imports end in `.js`.

## Review Focus

- An existing user is never auto-toured after the migration; a brand-new one is, exactly once (Tasks 1, 4).
- A step whose permission the user lacks, or whose target is not on screen (rail mode, phone, hidden menu group), is skipped and the numbering stays right (Task 2).
- If every step is skipped, no overlay appears and nothing is recorded as seen... except the auto-start case, which records nothing either (Task 2, 4).
- Escape and "Skip" end it and record it; a failed save does not trap the user in the tour (Task 4).
- The tour never starts over an open dialog, the password-change screen, or while the page is still loading (Task 4).
- Screen reader: the step is announced; focus does not escape the card (Task 3).
- Replaying while already seen works and does not call the save again (Task 4).

---

### Task 1: Flag and API

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (`User.toursSeen String[] @default([]) @map("tours_seen")`)
- Create: `apps/api/prisma/migrations/20261219200000_tours_seen/migration.sql`; `apps/api/src/modules/auth/tours.ts`, `tours.spec.ts`
- Modify: `apps/api/src/modules/auth/auth.service.ts` (`me` returns `toursSeen`; new `markTourSeen`), `auth.controller.ts` (`POST me/tours`), a DTO file next to the controller's others

**Interfaces:**
- Produces `TOURS = ['customer','admin'] as const`, `type Tour`, `addTour(seen: readonly string[], tour: Tour): string[]` (no duplicates, order kept). `AuthService.markTourSeen(user: AuthUser, tour: Tour): Promise<{ toursSeen: string[] }>`.
- Migration: `ALTER TABLE users ADD COLUMN tours_seen text[] NOT NULL DEFAULT '{}'` then `UPDATE users SET tours_seen = ARRAY['customer','admin']`.

- [ ] **Step 1: failing tests** `tours.spec.ts`: `addTour([], 'customer')` → `['customer']`; adding again → unchanged; `addTour(['customer'],'admin')` → `['customer','admin']`.
- [ ] **Step 2:** run; fail. **Step 3:** implement, schema, migration (`npx prisma migrate deploy && npx prisma generate`), service, controller (`@Post('me/tours') @HttpCode(200)`, body DTO `IsIn(TOURS)`), `me` select/return. **Step 4:** tests, `tsc`, full API suite. **Step 5:** commit `Walkthrough: tour flag and API`.

### Task 2: Step selection rules (pure)

**Files:** Create `apps/web/src/app/design-system/tour/tour-steps.ts`, `tour-steps.spec.ts`

**Interfaces:** `interface TourStep { target: string; title: string; body: string; permission?: string }` (`target` is a CSS selector); `visibleSteps(steps: readonly TourStep[], env: { can: (p: string) => boolean; present: (selector: string) => boolean }): TourStep[]`; `clampIndex(i: number, length: number): number`.

- [ ] **Step 1: failing tests:** keeps order; drops a step whose permission `can` refuses; drops a step whose target `present` refuses; a step with no permission needs none; empty result when all are dropped; `clampIndex(-1,3)=0`, `(5,3)=2`, `(0,0)=0`.
- [ ] **Step 2–5:** implement; pass; commit `Walkthrough: step selection`.

### Task 3: The `ci-tour` component

**Files:** Create `apps/web/src/app/design-system/tour/tour.ts`, `tour.spec.ts`; styles in `apps/web/src/styles/_extensions.scss`

**Interfaces:** `<ci-tour [steps]="TourStep[]" (finished)="…" />` (`steps` already filtered). Emits `finished` once, for finish, skip and Escape. Exposes nothing else.

- [ ] **Step 1: failing component tests** (steps with targets that exist in the test DOM): shows step 1 title/body and "1 of N"; Next/Back and Right/Left arrows move; Back is disabled on step 1; the last step's button reads "Done"; Escape and "Skip tour" emit `finished` once; the live region text changes with each step; the card has `role="dialog"`, `aria-modal="true"`, labelled by the title; focus starts on Next and is restored to the previously focused element after finishing; Tab from the last control returns to the first; the spotlight is positioned over the target (assert the element exists with a non-zero size) and absent below 768 px (stub `matchMedia`).
- [ ] **Step 2:** fails. **Step 3:** implement (own overlay: a fixed full-screen element with a spotlight `box-shadow: 0 0 0 9999px rgb(0 0 0 / 55%)` around the target's rect plus 8 px padding; the card placed under/over/beside the target and kept in the viewport; scroll the target into view; recompute on resize). **Step 4:** pass. **Step 5:** commit `Walkthrough: tour component`.

### Task 4: Wire into both portals

**Files:** Create `apps/web/src/app/layouts/portal-shell/tour-data.ts`, `tour-data.spec.ts`; Modify `apps/web/src/app/core/auth/auth.models.ts` (`toursSeen: string[]`), `auth.service.ts` (`markTourSeen(tour)`), `portal-shell.ts` (`data-tour` attributes, "Take the tour" in the pinned sidebar area and the profile menu, auto-start, `<ci-tour>`), `_portal.scss`, `portal-shell.spec.ts`

**Interfaces:** `CUSTOMER_TOUR: TourStep[]` and `ADMIN_TOUR: TourStep[]` in `tour-data.ts`. Targets are `[data-tour="…"]`: `nav` (the menu), `nav-/<path>` on each menu link (value is its path), `search`, `bell`, `profile`, `feedback`, `refer`, `take-tour`. Customer steps (about 7): dashboard, services and hosting, order, invoices, support, notifications, profile and security (permission-free ones plus `services:read`/`billing:read`/`support:read` where the menu link needs it), feedback. Admin steps (about 8): dashboard, customers, sales, catalogue, operations, website content, search, profile.

- [ ] **Step 1: failing tests.** `tour-data.spec.ts`: every step has a non-empty title and body; every `nav-/path` target in the customer tour is a path that exists in `CUSTOMER_NAV` and in the admin tour in `ADMIN_NAV` (import them from `features/portal-routes`). `portal-shell.spec.ts` (stub `AuthService` with `toursSeen`, `markTourSeen` spy; fake timers): a new customer (`toursSeen: []`) gets the tour after 1 s and `markTourSeen('customer')` is called when finished; a user with `['customer']` gets nothing; "Take the tour" starts it and does not call `markTourSeen` when already seen; no tour while `auth.next()` is not `'NONE'`; a failing `markTourSeen` does not reopen the tour.
- [ ] **Step 2–4:** implement; run all web tests and the build. **Step 5:** commit `Walkthrough: tour in both portals`.

### Task 5: Check it end to end, then ship

- [ ] **Step 1:** `e2e/tests/tour.spec.ts` (normal projects, desktop viewport only via `test.skip` on narrow): a newly registered customer sees the tour automatically, steps through with Next, reaches Done, reloads and sees no tour; "Take the tour" in the sidebar replays it; a second pass ends with Escape. A newly created Super Admin sees the admin tour. Also assert an old-style user (create then `UPDATE users SET tours_seen = '{customer,admin}'` through the test fixture, or the helper that makes staff/customers if one exists) sees none.
- [ ] **Step 2:** run all API and web tests, lint, builds, the new e2e and `customer-portal`/`referrals` e2e as regression; commit.
