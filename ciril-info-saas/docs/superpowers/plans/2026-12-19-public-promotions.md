# Public promotions (slice 2 of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff create promotions in the admin portal; the public website shows them as a gently pulsing banner and a landing-page popup, and stops showing them by itself when they end or are switched off.

**Architecture:** Extend the existing `Promotion` table. A new API module holds pure rules (is it live, which one wins, is the link safe), an admin CRUD controller, and one public read endpoint. The web app gets an admin page, and two public components (banner, popup) fed by one small service. Visitors' "closed it" choices live in browser storage.

**Tech Stack:** NestJS 12 / Prisma 7 / class-validator / Vitest (API); Angular 21 signals, existing `ci-dialog` (web); SCSS.

**Spec:** `docs/superpowers/specs/2026-12-19-portal-experience-design.md`, section "2. Public-site promotions".

## Global Constraints

- Permission: the existing `pricing:write` for every admin call (view and change); no new permission.
- A promotion is shown only when `isActive` and `startsAt <= now` and (`endsAt` is null or `now < endsAt`). Never otherwise, never to anyone.
- At most one banner and one popup are returned: the live one with the latest `startsAt` wins; ties break by latest `createdAt`.
- A link (`ctaUrl`) is either an internal path starting with a single `/`, or an `https://` address. `javascript:`, `data:`, `http:`, protocol-relative `//x` and anything with whitespace are refused.
- Public endpoint returns only what the site needs: no ids of coupons, no staff data, no inactive rows. `Cache-Control: public, max-age=60`.
- The banner pulses no faster than one cycle per 2 seconds (far under 3 flashes a second) and not at all under `prefers-reduced-motion: reduce`. It always has a close button.
- The popup: landing page only (`/`), about 3 seconds after load, an accessible dialog (reuse `ci-dialog`), once per promotion version per browser.
- Text from admin is rendered as text only, never as HTML.
- Real data only: no sample promotions are created, in production or by the migration.
- Web imports are extensionless; API relative imports end in `.js`.

## Review Focus

- A promotion that has not started, has ended, or is switched off never appears (API, Task 2 and 4).
- A `javascript:` / `//evil.example` / `http:` link is refused at save time and ignored again at display time (Tasks 2, 3, 6).
- Closing the popup hides that promotion in that browser for good; editing it (new `updatedAt`) makes it new again (Task 6).
- Blocked browser storage: the banner can still be closed for the page, and the popup shows at most once per page load, never in a loop (Task 6).
- Two live promotions: the newest wins, deterministically (Task 2).
- Admin text containing `<script>` or `<b>` shows as plain text (Task 6).
- A linked coupon that is inactive or expired shows no code (Task 4).
- The popup never opens inside the signed-in portals or on pages other than the landing page; it does not open over another open dialog (Task 6).

---

### Task 1: Database fields

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (model `Promotion`, ~line 680)
- Create: `apps/api/prisma/migrations/20261219000000_promotion_display/migration.sql`

**Interfaces:** Produces new `Promotion` columns: `showBanner Boolean @default(false)`, `showPopup Boolean @default(false)`, `popupTitle String? @db.VarChar(160)`, `popupBody String? @db.VarChar(600)`, `ctaLabel String? @db.VarChar(60)`, `ctaUrl String? @db.VarChar(500)`. Existing `bannerText` (255), `title`, `description`, `couponId`, `startsAt`, `endsAt`, `isActive` stay.

- [ ] **Step 1:** Add the six fields to the model with `@map` snake_case names (`show_banner`, `show_popup`, `popup_title`, `popup_body`, `cta_label`, `cta_url`).
- [ ] **Step 2:** Write the migration SQL: six `ALTER TABLE "promotions" ADD COLUMN …` statements (booleans `NOT NULL DEFAULT false`). No data changes.
- [ ] **Step 3:** Apply and regenerate: `cd apps/api && npx prisma migrate deploy && npx prisma generate`. Expected: migration applied, client generated.
- [ ] **Step 4:** Commit: `git commit -am "Promotions: fields for banner, popup and link"` (with the new migration file added).

### Task 2: Promotion rules (pure)

**Files:**
- Create: `apps/api/src/modules/promotions/promotion-rules.ts`
- Test: `apps/api/src/modules/promotions/promotion-rules.spec.ts`

**Interfaces:**
- Produces (exported):
  - `type PromoWindow = { isActive: boolean; startsAt: Date; endsAt: Date | null }`
  - `isLive(p: PromoWindow, now: Date): boolean`
  - `isSafeLink(url: string): boolean`
  - `newest<T extends { startsAt: Date; createdAt: Date }>(rows: readonly T[]): T | null` (latest `startsAt`, then latest `createdAt`)

- [ ] **Step 1: Write the failing tests:** `isLive`: false when inactive; false before `startsAt`; true at `startsAt` exactly; true with null `endsAt`; false at `endsAt` exactly; true just before it. `isSafeLink`: true for `/pricing`, `/portal/register?ref=A1`, `https://example.com/x`; false for `//evil.example`, `http://example.com`, `javascript:alert(1)`, `JAVASCRIPT:alert(1)`, `data:text/html,x`, `/ path with space`, `''`, a 501-character path. `newest`: returns the later `startsAt`; on equal `startsAt` the later `createdAt`; `null` for an empty list.
- [ ] **Step 2:** Run `cd apps/api && npx vitest run src/modules/promotions/promotion-rules` (from an upper-case `D:\` path on Windows). Expected: fails, module missing.
- [ ] **Step 3:** Implement the three functions with the signatures above. `isSafeLink`: length 1 to 500, no whitespace or control characters, and either `/` not followed by `/` or `\`, or a URL that parses with protocol `https:`.
- [ ] **Step 4:** Run the tests; all pass. **Step 5:** Commit `Promotions: rules for when one is live and which links are safe`.

### Task 3: Admin API

**Files:**
- Create: `apps/api/src/modules/promotions/promotions.dto.ts`, `promotions.service.ts`, `promotions.controller.ts` (admin part), `promotions.module.ts`
- Modify: the module list where `AnnouncementsModule` is registered (find with `grep -rn AnnouncementsModule apps/api/src`)
- Test: `apps/api/src/modules/promotions/promotions.service.spec.ts`

**Interfaces:**
- Consumes: `isSafeLink` (Task 2); `PlatformPrisma`, `AuditService.record`, `RequirePlatform`, `ListQueryDto`/`page`/`skipTake` as in `announcements.*`.
- Produces: routes `GET/POST /admin/promotions`, `GET/PATCH/DELETE /admin/promotions/:id`, all `@RequirePlatform('pricing:write')`. `PromotionsService`: `list(q: ListQueryDto)`, `get(id)`, `create(user, dto, meta)`, `update(user, id, dto, meta)`, `remove(user, id, meta)`. Body (`PromotionDto`, patch version all-optional): `title` (1–160), `description?`, `showBanner`, `bannerText?` (≤255), `showPopup`, `popupTitle?` (≤160), `popupBody?` (≤600), `ctaLabel?` (≤60), `ctaUrl?`, `couponCode?` (an existing coupon's code, resolved to `couponId`), `startsAt` (ISO), `endsAt?` (ISO or null), `isActive`. Responses add `couponCode: string | null`. Audit actions `promotion.create|update|delete`.

- [ ] **Step 1: Write the failing service tests** (mock `PlatformPrisma` with `vi.fn`, like other service specs): creating with `showBanner` but no `bannerText` is refused (`PROMOTION_INVALID`, message "Write the banner text."); `showPopup` without `popupTitle` refused; neither banner nor popup refused ("Choose a banner, a popup, or both."); `endsAt` not after `startsAt` refused; `ctaUrl` `javascript:alert(1)` refused ("Use a page on this site, like /pricing, or an https:// address."); a `ctaUrl` without a `ctaLabel` refused; unknown `couponCode` refused; a valid body creates the row, stores `couponId`, and writes an audit entry `promotion.create`; update re-validates the merged result (patching only `showBanner: true` on a row with no banner text is refused); `remove` of a missing id gives 404.
- [ ] **Step 2:** Run the spec; fails, module missing.
- [ ] **Step 3:** Implement DTOs (class-validator, trimming and blank-to-null as in `announcements.dto.ts`), the service (one private `check(merged)` used by create and update), the admin controller, and the module; register it.
- [ ] **Step 4:** Run the spec; passes. `npx tsc --noEmit` clean. **Step 5:** Commit `Promotions: admin API`.

### Task 4: Public API

**Files:**
- Modify: `apps/api/src/modules/promotions/promotions.service.ts` (add `active(now?: Date)`), `promotions.controller.ts` (add the public controller class), `promotions.module.ts`
- Test: `apps/api/src/modules/promotions/promotions.service.spec.ts` (new `describe`)

**Interfaces:**
- Consumes: `isLive`, `newest`, `isSafeLink`.
- Produces: `GET /public/promotions/active` (`@Public()`, `Cache-Control: public, max-age=60`) → `{ banner: { id, text, ctaLabel, ctaUrl, couponCode } | null, popup: { id, version, title, body, ctaLabel, ctaUrl, couponCode } | null }` where `version` is `updatedAt` as epoch milliseconds (a number), `couponCode` is null unless the coupon is active and inside its own dates, and `ctaLabel`/`ctaUrl` are null unless both are set and the link is safe.

- [ ] **Step 1: Write the failing tests:** only live rows count (not started, ended, inactive are never returned); only `showBanner` rows can be the banner and only `showPopup` rows the popup; the newest live one wins for each; a row can be both; none live gives `{ banner: null, popup: null }`; response contains no `couponId`, `description`, or staff fields; a coupon that is inactive or expired gives `couponCode: null`; an unsafe stored link (inserted directly) is dropped, leaving the promotion without a button; the controller sets `Cache-Control: public, max-age=60`.
- [ ] **Step 2:** Run; fails. **Step 3:** Implement `active` (one query for candidate rows, then the pure rules) and the public controller. **Step 4:** Run; passes. **Step 5:** Commit `Promotions: public endpoint for the live banner and popup`.

### Task 5: Admin page

**Files:**
- Create: `apps/web/src/app/features/admin/admin-promotions.api.ts`, `apps/web/src/app/features/admin/content/promotion-form.ts`, `promotions.page.ts`
- Modify: `apps/web/src/app/features/portal-routes.ts` (provider list near line 197; a route near line 218; an `ADMIN_NAV` item in "Website content": `{ path: '/promotions', label: 'Promotions', icon: 'tag', permission: 'pricing:write' }`)
- Test: `apps/web/src/app/features/admin/content/promotion-form.spec.ts`

**Interfaces:**
- Produces: `AdminPromotionsApi` (`list`, `create`, `update`, `remove`, same shape as `AdminAnnouncementsApi`); in `promotion-form.ts`: `type PromotionForm`, `emptyForm(now: Date): PromotionForm`, `formFromPromotion(p: Promotion): PromotionForm`, `toPayload(f: PromotionForm): object` (blank strings become null, date-times converted from the browser's `datetime-local` value to ISO), `promotionStatus(p: Pick<Promotion,'isActive'|'startsAt'|'endsAt'>, now: Date): 'Scheduled' | 'Live' | 'Ended' | 'Off'`.

- [ ] **Step 1: Write the failing tests** for `toPayload` (blank link, label and coupon become null; `endsAt` empty becomes null; both ISO), `formFromPromotion` round trip, and `promotionStatus` (Off when inactive whatever the dates; Scheduled before start; Live inside; Ended after `endsAt`).
- [ ] **Step 2:** Run `cd apps/web && npx ng test --watch=false --include='**/promotion-form.spec.ts'`; fails. **Step 3:** Implement `promotion-form.ts`, the API service, and the page (table with status badge, New/Edit/Delete using the `announcements.page.ts` structure; the form has the banner and popup parts each with a switch, link, coupon code, dates and an On/Off switch, and a preview of the banner and popup below it using the same CSS classes as Task 6). Add the route, provider and nav item.
- [ ] **Step 4:** Run the spec; `npx ng build` succeeds. **Step 5:** Commit `Promotions: admin page`.

### Task 6: Public banner and popup

**Files:**
- Create: `apps/web/src/app/layouts/public-layout/promotions.ts` (service + dismissal helpers), `promo-banner.ts`, `promo-popup.ts`
- Modify: `apps/web/src/app/layouts/public-layout/public-layout.ts` (banner above `<ci-site-header />`, popup after the footer), `apps/web/src/styles/_extensions.scss` (pulse and popup styles)
- Test: `promotions.spec.ts`, `promo-banner.spec.ts`, `promo-popup.spec.ts` beside the sources

**Interfaces:**
- Produces in `promotions.ts`: `interface ActivePromotions { banner: …; popup: … }` (the shape from Task 4), `PromotionsService.active: Signal<ActivePromotions | null>` (fetched once, `null` on error or before it arrives; an error never breaks the page), and pure helpers: `bannerClosed(storage: Pick<Storage,'getItem'> | null, id: string): boolean`, `closeBanner(storage: Pick<Storage,'setItem'> | null, id: string): void` (session storage, key `ci.promo.banner.<id>`), `popupSeen(storage, id: string, version: number): boolean`, `markPopupSeen(storage, id: string, version: number): void` (local storage, key `ci.promo.popup.<id>.<version>`), `safeHref(url: string | null): string | null` (same rule as the API's `isSafeLink`, returning the url or null).

- [ ] **Step 1: Write the failing tests.** Helpers: `popupSeen` is false until `markPopupSeen`; a different `version` of the same id is unseen again; unreadable or missing storage gives `false` for both seen and closed and never throws on write; `safeHref` accepts `/pricing` and `https://x.test`, returns null for `javascript:alert(1)`, `//x.test`, `http://x.test`, `null`. Banner (component test, stubbing the service signal): renders the text and link; the text `<b>Sale</b>` appears as literal characters, not bold; the close button hides it and `closeBanner` is called; nothing renders when closed before or when `banner` is null; an unsafe link renders no button. Popup: not shown on `/pricing` or `/portal/...`; on `/` shown only after 3 seconds (fake timers) as a dialog with the title, body, button and coupon code; closing marks it seen; not shown again when already seen for that version; shown again for a new `version`; not shown while another `.cf-dialog` is open; with blocked storage it shows once and does not reopen after closing within the same page load.
- [ ] **Step 2:** Run the three specs; fail. **Step 3:** Implement the service (inject `HttpClient`, call `${RUNTIME_CONFIG.apiUrl}/public/promotions/active`; check `public-api.ts` for how the base URL is built and follow it), the banner (a thin bar, `role="region"` `aria-label="Promotion"`, text, optional link button, close button with `aria-label="Close promotion"`, class `ci-promo-banner`, pulse via `@media (prefers-reduced-motion: no-preference)` keyframes on opacity from 1 to .78 and back over 2.4 s, `ease-in-out`, infinite), and the popup (reuse `ci-dialog`, `size="md"`, shown through a signal set by a 3 000 ms timer started after the first render on the landing route, cleared on destroy). Wire both into `PublicLayout`.
- [ ] **Step 4:** Run all web tests (`npx ng test --watch=false`) and `npx ng build`; both pass. **Step 5:** Commit `Promotions: banner and popup on the public website`.

### Task 7: Check it end to end

- [ ] **Step 1:** Add `e2e/tests/promotions.spec.ts` (desktop project only): sign in as staff (see `admin-content.spec.ts` for how), create a banner-and-popup promotion through the admin page, open the public landing page in a fresh context and see the banner and (after the delay) the popup; close both and reload to see neither; switch the promotion off in admin and see neither in a fresh context. Clean up the row it made.
- [ ] **Step 2:** Run it with the dev stack as in the navigation slice (`cd e2e && npx playwright test promotions --project=desktop`); expected pass. If the stack cannot be started, say so.
- [ ] **Step 3:** Run all API tests, lint, all web tests and builds; view the banner and popup in a browser at desktop and phone width and with reduced motion on; commit and report.
