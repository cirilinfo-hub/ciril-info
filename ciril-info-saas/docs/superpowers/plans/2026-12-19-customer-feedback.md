# Customer feedback (slice 3 of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer sends feedback from any client-portal page in under 20 seconds; staff read it in an admin inbox and are notified.

**Architecture:** A new `feedback` table (platform-only access, like `hosting_moves`). One customer endpoint writes it (organisation and user come from the session, never the request). One admin controller lists, summarises and marks it read. The sidebar gets a pinned "Give feedback" button that opens a dialog.

**Tech Stack:** NestJS 12 / Prisma 7 / class-validator / Vitest; Angular 21 signals, `ci-dialog`.

**Spec:** `docs/superpowers/specs/2026-12-19-portal-experience-design.md`, section "3. Customer feedback".

## Global Constraints

- Customer endpoint `POST /feedback` needs `@RequireTenant('account:read')` (every signed-in member); the organisation and user come from the session.
- Rating 1–5 integer; category one of `PORTAL, HOSTING, DOMAINS, BILLING, SUPPORT, OTHER`; message trimmed, 1–2000 characters; `page` is an in-app path (starts with `/`, at most 200 characters, query and fragment dropped, otherwise stored as null); `contactOk` defaults to true.
- At most 5 feedback items per user per rolling 24 hours (HTTP 429, code `FEEDBACK_LIMIT`, message "You have sent a lot of feedback today. Please try again tomorrow."). Counted from the database, so it survives restarts.
- Customers can send but never read feedback (no GET for customers).
- Admin: `GET /admin/feedback` (filters `category`, `rating`, `status`; newest first; paged), `GET /admin/feedback/summary` (average rating and count for the last 30 days, and the unread count), `POST /admin/feedback/:id/read`. All `@RequirePlatform('support:read')`; marking read is audited-free (not a sensitive change) but records `readById`/`readAt`.
- Staff notice goes through `StaffNotifier.notify('support:read', …)` with **no message text** in the notice (title "New customer feedback", body "Rating n of 5, <Category>"), link `/feedback`. A notifier failure never fails the customer's request.
- Admin responses include the sender's name, email and organisation name, and `contactOk`; they never expose anything else about the user.
- Message text is rendered as text only. No emails to the customer. No sample rows.
- Web imports extensionless; API relative imports end in `.js`.

## Review Focus

- A sixth submission within 24 hours is refused; one made 24 hours ago does not count (Task 2).
- A forged `tenantId`/`userId`/`status` in the body is ignored (Task 2).
- A `page` such as `https://evil.example/x`, `//x`, or a 5,000-character string is stored as null (Task 1).
- A message made only of spaces is refused; a 2,001-character message is refused (Task 2).
- `<script>` in a message shows as text in the inbox (Task 4).
- Staff without `support:read` cannot list; a customer cannot call the admin routes (Task 2 controller metadata, existing guards).
- The notice never contains the customer's words (Task 2).
- The dialog cannot be submitted without a rating and a message, and a failed send keeps what the customer typed (Task 3).

---

### Task 1: Table and pure rules

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (new enums `FeedbackCategory`, `FeedbackStatus`; model `Feedback` mapped to `feedback`; back-relations on `Tenant` and `User`)
- Create: `apps/api/prisma/migrations/20261219100000_feedback/migration.sql`
- Create: `apps/api/src/modules/feedback/feedback-rules.ts`, `feedback-rules.spec.ts`

**Interfaces:**
- Produces model fields: `id`, `tenantId`, `userId`, `rating Int`, `category FeedbackCategory`, `message String`, `page String? @db.VarChar(200)`, `contactOk Boolean @default(true)`, `status FeedbackStatus @default(NEW)`, `readById String?`, `readAt DateTime?`, `createdAt`; indexes `(status, createdAt)`, `(userId, createdAt)`. Foreign keys cascade on tenant and user delete.
- Produces in `feedback-rules.ts`: `FEEDBACK_CATEGORIES` (the six keys), `FEEDBACK_DAILY_LIMIT = 5`, `cleanPage(input: string | null | undefined): string | null`.
- Migration: create enums and table, foreign keys, `ENABLE`/`FORCE ROW LEVEL SECURITY` with no policy, and the `cirilinfo_platform` grant block exactly as in `20261215000000_hosting_moves`.

- [ ] **Step 1: Write the failing test** `feedback-rules.spec.ts`: `cleanPage('/hosting/abc?x=1#top')` is `/hosting/abc`; `'/'` is `/`; `'https://evil.example/x'`, `'//x'`, `'hosting'`, `''`, `null`, `undefined` are `null`; a 201-character path is `null`; a path with a space is `null`.
- [ ] **Step 2:** Run `cd apps/api && npx vitest run src/modules/feedback` (from the upper-case `D:\` path); expected fail.
- [ ] **Step 3:** Implement `cleanPage` and the constants; add the schema and migration; `npx prisma migrate deploy && npx prisma generate`.
- [ ] **Step 4:** Tests pass; `npx tsc --noEmit` clean. **Step 5:** Commit `Feedback: table and page rules`.

### Task 2: API

**Files:**
- Create: `apps/api/src/modules/feedback/feedback.dto.ts`, `feedback.service.ts`, `feedback.controller.ts`, `feedback.module.ts`, `feedback.service.spec.ts`
- Modify: `apps/api/src/app.module.ts` (register `FeedbackModule`)

**Interfaces:**
- Consumes: `cleanPage`, `FEEDBACK_DAILY_LIMIT`; `PlatformPrisma`; `StaffNotifier` (check the module that exports it and import that module, as `disputes.service.ts` does); `TenantContext` (`tenantId`, `userId`), `AuthUser`.
- Produces: `FeedbackService.submit(ctx: TenantContext, dto: SubmitFeedbackDto): Promise<{ received: true }>`, `list(q: FeedbackListQuery)`, `summary(now?: Date)`, `markRead(user: AuthUser, id: string)`. Controllers: `FeedbackController` (`POST /feedback`, `@HttpCode(201)`), `FeedbackAdminController` (`/admin/feedback`). DTO `SubmitFeedbackDto { rating: number; category: FeedbackCategory; message: string; page?: string; contactOk?: boolean }`, `FeedbackListQuery extends ListQueryDto { category?; rating?; status? }`. `summary` returns `{ last30Days: { count: number; average: number | null }, unread: number }` (average rounded to one decimal).

- [ ] **Step 1: Write the failing service tests** (mock `PlatformPrisma` and `StaffNotifier` like `promotions.service.spec.ts`): the sixth submission in 24 h throws 429 `FEEDBACK_LIMIT` (count mock returns 5) and creates nothing; count mock is asked only about rows newer than now − 24 h for that user; the created row uses `ctx.tenantId`/`ctx.userId` and ignores extra body fields (`status`, `userId` passed through `as never`); a message of only spaces is refused by the DTO (`validate(plainToInstance(...))` with the `ValidationPipe` rules: assert errors for empty-after-trim, 2001 characters, rating 0 and 6, unknown category); the notice has no message text (assert `notify` was called with `'support:read'` and a body that does not contain the message); a throwing notifier does not fail `submit`; `summary` average is `4.3` for ratings 5,4,4 and `null` with none; `markRead` sets `status READ`, `readById`, `readAt` and 404s a missing id; a page of `https://evil.example` is stored null.
- [ ] **Step 2:** Run; fails. **Step 3:** Implement DTOs (trim transform), service, controllers (`@RequireTenant('account:read')`, `@RequirePlatform('support:read')`), module; list rows include `{ id, rating, category, message, page, contactOk, status, createdAt, user: { name, email }, tenant: { name } }`. **Step 4:** Run; passes; `tsc` clean. **Step 5:** Commit `Feedback: API`.

### Task 3: Customer dialog and sidebar button

**Files:**
- Create: `apps/web/src/app/features/customer/feedback.api.ts`, `apps/web/src/app/layouts/portal-shell/feedback-dialog.ts`, `feedback-dialog.spec.ts`
- Modify: `apps/web/src/app/layouts/portal-shell/portal-shell.ts` (pinned button, only in the customer portal; opens the dialog), `apps/web/src/styles/_portal.scss`, `apps/web/src/app/features/portal-routes.ts` (provide `FeedbackApi` for the customer portal), `portal-shell.spec.ts`

**Interfaces:**
- Produces: `FeedbackApi.send(body: { rating: number; category: string; message: string; page: string; contactOk: boolean }): Promise<void>`; component `ci-feedback-dialog` with output `closed`; `CATEGORY_LABELS` (Portal, Hosting, Domains, Billing, Support, Other). The shell passes the current path (`router.url` without query) as `page`.

- [ ] **Step 1: Write the failing component tests** (stub `FeedbackApi`): Send is disabled/refused until a rating (1–5, radio group with labels "1 star" … "5 stars") and a message are set; a successful send calls `send` with the rating, category, trimmed message, `contactOk: true` by default and the page, then shows "Thank you" and a Close button; a failing send shows the error and keeps the typed message and rating; the counter shows characters left of 2000. In `portal-shell.spec.ts`: a "Give feedback" button is present in the customer shell and absent in the admin shell; clicking it opens the dialog.
- [ ] **Step 2:** Run (`npx ng test --watch=false --include='**/feedback-dialog.spec.ts'`); fails. **Step 3:** Implement with `ci-dialog` (it moves itself to `<body>`; tests look there), reactive form, radio group for the rating. **Step 4:** Run all web tests; build. **Step 5:** Commit `Feedback: dialog and sidebar button`.

### Task 4: Admin inbox

**Files:**
- Create: `apps/web/src/app/features/admin/admin-feedback.api.ts`, `apps/web/src/app/features/admin/content/feedback.page.ts`, `feedback-view.ts`, `feedback-view.spec.ts`
- Modify: `apps/web/src/app/features/portal-routes.ts` (`ADMIN_NAV` Operations item `{ path: '/feedback', label: 'Feedback', icon: 'star', permission: 'support:read' }`, route guarded by `requirePermission('support:read')`, provider)

**Interfaces:**
- Produces: `AdminFeedbackApi` (`list(filters, page)`, `summary()`, `markRead(id)`); in `feedback-view.ts`: `stars(rating: number): string` ("★★★★☆"), `categoryLabel(key: string): string`, `averageText(avg: number | null): string` ("4.3 / 5" or "No ratings yet").

- [ ] **Step 1: Write the failing tests** for the three helpers. **Step 2:** fails. **Step 3:** Implement helpers and the page: summary strip (average and count for 30 days, unread count), filters (category, rating, unread only), table (stars, category, message as text, page, who and organisation, contact-ok, date, "Mark as read"). **Step 4:** tests, build. **Step 5:** Commit `Feedback: admin inbox`.

### Task 5: Check it end to end

- [ ] **Step 1:** `e2e/tests/feedback.spec.ts` (runs in the normal projects; data prefixed "PW "): a customer opens "Give feedback", rates 4, picks Hosting, writes "PW feedback message", sends, sees "Thank you"; a Super Admin opens Feedback, sees the row with 4 stars, Hosting, and the customer's organisation, marks it read, and the unread count drops. Clean up the row via the global teardown (add `feedback` deletion there if it deletes by prefix) or by deleting rows whose message starts with "PW ".
- [ ] **Step 2:** Run it; run all API and web tests, lint, builds; commit.
