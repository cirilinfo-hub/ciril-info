# Portal navigation (slice 1 of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the signed-in sidebar work like Hostinger's: collapsible groups that remember their state, and a Refer and earn pill at the top.

**Architecture:** Pure helper functions (testable without Angular) decide which group is open and remember it in browser storage. `portal-shell.ts` uses them to render each group header as a toggle button. Styles go in the existing `_portal.scss`. Both portals share the shell, so both get the change.

**Tech Stack:** Angular 21 (signals, OnPush), Vitest through `ng test`, SCSS, Playwright e2e in `e2e/tests`.

**Spec:** `docs/superpowers/specs/2026-12-19-portal-experience-design.md`, section "1. Navigation". Slices 2 to 4 (promotions, feedback, walkthrough) get their own plans.

**Deviation from the spec (flag to the owner):** the spec allowed expandable parent items (`children`). No sub-routes exist in the portals today (hosting accounts open as `/hosting/:id`, there is no list of sections to show), so adding `children` now would be code nothing uses. Collapsible groups give the Hostinger feel. Add `children` when a real parent with sub-pages exists. "Take the tour" and "Give feedback" are pinned at the bottom by slices 3 and 4, not here, so there are no dead buttons.

## Global Constraints

- Accessibility: group headers are real `<button>`s with `aria-expanded` and `aria-controls`; keyboard operable; visible focus.
- Browser storage may be blocked or hold junk: never throw, fall back to "all groups open".
- Permission filtering (`visibleNav`) is unchanged; the API still enforces permissions.
- Rail (icon-only) mode and the mobile drawer must keep working: in rail mode every item shows regardless of collapse.
- Imports in the web app are extensionless (follow the neighbouring files).
- No placeholder content.

## Review Focus

- The group containing the current page can never be collapsed out of sight (the user would lose their place). Pinned in Task 1 (`isGroupOpen`) and Task 2 (e2e).
- Storage unavailable or holding invalid JSON or a non-array: all groups open, no error. Task 1.
- A saved label that no longer exists (a section renamed in a later release) is ignored and does not break anything. Task 1.
- Rail mode with a collapsed group still shows every icon. Task 1 (`isGroupOpen` with `rail`) and Task 2.
- A customer without `billing:read` does not get the Refer and earn pill (the page would refuse them). Task 3.
- Two sections with the same label would share state: labels are unique today; the helper keys by label and the spec for `bestMatch` documents it.

---

### Task 1: Navigation state helpers

**Files:**
- Create: `apps/web/src/app/layouts/portal-shell/nav-groups.ts`
- Test: `apps/web/src/app/layouts/portal-shell/nav-groups.spec.ts`

**Interfaces:**
- Produces (all exported from `nav-groups.ts`):
  - `type NavLike = { label: string; items: { path: string; label: string }[] }`
  - `bestMatch(sections: NavLike[], path: string): { section: string; item: string; len: number } | null`: moved out of `PortalShell.here`, same rule (home `/` matches only `/`; otherwise equal or prefix followed by `/`; longest path wins). `path` is already normalised.
  - `readCollapsed(storage: Pick<Storage, 'getItem'> | null, key: string): Set<string>`
  - `writeCollapsed(storage: Pick<Storage, 'setItem'> | null, key: string, collapsed: ReadonlySet<string>): void`
  - `isGroupOpen(label: string, collapsed: ReadonlySet<string>, activeLabel: string | null, rail: boolean): boolean`

- [ ] **Step 1: Write the failing tests** in `nav-groups.spec.ts`. Cases, with these assertions:
  - `bestMatch`: with sections `Overview` (items: `/`) and `Billing` (items: `/invoices`, `/quotes`), path `/invoices/abc` gives `{ section: 'Billing', item: 'Invoices' }`; `/` matches only Home; `/invoices-old` does not match `/invoices`; a longer path wins (`/hosting/x` over `/hosting`); no match returns `null`.
  - `readCollapsed`: returns an empty set for `null` storage, for a `getItem` that throws, for `'not json'`, for `'{"a":1}'` (not an array), and for `'[1,"Billing",null]'` returns `Set{'Billing'}` (non-strings dropped); `'["Billing","Help"]'` returns both.
  - `writeCollapsed`: calls `setItem(key, '["Billing"]')`; does not throw when `setItem` throws or storage is `null`.
  - `isGroupOpen`: open when not in `collapsed`; closed when in `collapsed`; open when in `collapsed` but equals `activeLabel`; open when in `collapsed` but `rail` is true; a label in `collapsed` that matches no section is simply never asked about (no error).

- [ ] **Step 2: Run to verify they fail** — `cd apps/web && npx ng test --watch=false --include='**/nav-groups.spec.ts'`. Expected: fails because `./nav-groups` does not exist.

- [ ] **Step 3: Implement** the four functions in `nav-groups.ts` with the signatures above. `readCollapsed` JSON-parses and keeps only string array members, catching every error; `writeCollapsed` stores `JSON.stringify([...collapsed])` inside try/catch.

- [ ] **Step 4: Run to verify they pass** — same command. Expected: all pass.

- [ ] **Step 5: Commit** — `git add apps/web/src/app/layouts/portal-shell/nav-groups*.ts && git commit -m "Portal nav: helpers for collapsible groups"`.

### Task 2: Collapsible groups in the shell

**Files:**
- Modify: `apps/web/src/app/layouts/portal-shell/portal-shell.ts` (nav template at the `@for (section of visibleNav()...` block; `here` computed; new state)
- Modify: `apps/web/src/styles/_portal.scss` (near `.hx-side .cf-side-label`, line ~75, the rail block ~88 to 100, the dense block ~104 to 106)
- Test: `e2e/tests/customer-portal.spec.ts` (add cases; read the file first and reuse its sign-in helper)

**Interfaces:**
- Consumes: `bestMatch`, `readCollapsed`, `writeCollapsed`, `isGroupOpen` from Task 1.
- Produces: in `PortalShell`, `protected readonly collapsed = signal<Set<string>>(...)` (storage key `ci.portal.nav.<portal>` so customer and admin do not share), `protected isOpen(label: string): boolean`, `protected toggleGroup(label: string): void`.

- [ ] **Step 1: Write the failing e2e cases** in `customer-portal.spec.ts`: (a) clicking the "Billing" group header hides its items and sets `aria-expanded="false"`; a reload keeps it hidden; clicking again shows them. (b) the group containing the current page (go to `/invoices`, collapse "Billing") stays open, so "Invoices" remains visible and the header reports `aria-expanded="true"`. (c) with the sidebar in rail mode (click the collapse-sidebar button) a collapsed group's icons are all still present.

- [ ] **Step 2: Run them to verify they fail** — see `e2e/package.json` for the command and prerequisites (the stack must be running); expected: fail, no toggle exists. If the stack cannot be started here, say so and rely on the unit tests plus a manual check.

- [ ] **Step 3: Implement.** Replace the `<div class="cf-side-label">` with a `<button type="button" class="cf-side-label cf-side-toggle" [attr.aria-expanded]="isOpen(section.label)" [attr.aria-controls]="'nav-g-' + $index" (click)="toggleGroup(section.label)">` containing the label and a `chevron-down`/`chevron-right` icon; wrap the items in `<div [id]="'nav-g-' + $index" [hidden]="!isOpen(section.label)">`. `isOpen` calls `isGroupOpen(label, collapsed(), here()?.section ?? null, rail())`. `toggleGroup` adds or removes the label and calls `writeCollapsed`. Refactor `here` to call `bestMatch(this.visibleNav(), path)`. In `_portal.scss`: the toggle is a full-width, borderless, transparent button keeping the label look, with a focus ring and a small chevron on the right; in rail mode the existing divider style still applies to `.cf-side-label` (hide the chevron there).

- [ ] **Step 4: Run to verify** — unit tests for Task 1 and the e2e cases pass; `cd apps/web && npx ng build` succeeds (this also checks the template).

- [ ] **Step 5: Commit** — `git commit -am "Portal nav: collapsible groups that remember their state"`.

### Task 3: Refer and earn pill

**Files:**
- Modify: `apps/web/src/app/layouts/portal-shell/portal-shell.ts` (above `<nav class="hx-side-nav">`), `apps/web/src/styles/_portal.scss`
- Test: `e2e/tests/referrals.spec.ts` (add a case; read it first)

**Interfaces:**
- Consumes: `auth.portal`, `auth.can(permission)`, `auth.link(path)`.
- Produces: `protected readonly showReferPill = computed(() => this.auth.portal === 'customer' && this.auth.can('billing:read'))`.

- [ ] **Step 1: Write the failing e2e case:** a signed-in customer with billing access sees a link named "Refer and earn" at the top of the sidebar that opens `/referrals`; a customer role without `billing:read` (the read-only support role in `rbac/permissions.ts` has none) and the admin portal do not see it.

- [ ] **Step 2: Run to verify it fails** (same note as Task 2).

- [ ] **Step 3: Implement** the `showReferPill` computed and an `<a class="ci-refer-pill" [routerLink]="auth.link('/referrals')">` with a `users` icon and the text "Refer and earn" (no amounts: the real reward is 10% account credit and the text must not promise more). Hidden in rail mode (icon-only sidebar has no room; the item stays in the Billing group). Style: pill in the logo yellow/amber on navy, like the reference's purple pill, with a visible focus ring.

- [ ] **Step 4: Run to verify** — e2e case passes; `npx ng build` succeeds.

- [ ] **Step 5: Commit and finish** — `git commit -am "Portal nav: Refer and earn pill"`; then run the full web unit suite (`npx ng test --watch=false`) and `npx ng build`, and look at the result in a browser at desktop and phone widths (drawer) and in rail mode before reporting done.

## Execution notes (2026-12-19)

- Tasks 2 and 3 were tested with component tests (`portal-shell.spec.ts`, 9 cases) instead of new Playwright cases: the sidebar logic is fully visible without the stack, and the existing e2e journeys (`referrals`, `customer-portal`) were run against the change and pass.
- The pill reads "Invite friends, earn credit" so it never matches the menu entry "Refer and earn" that `referrals.spec.ts` finds by name.
- Results: 78 web unit tests pass, `ng build` succeeds. Not yet looked at: rail mode and the phone drawer in a real browser.
