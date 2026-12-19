# Portal experience: navigation, public promotions, feedback, walkthrough

Date: 2026-12-19. Status: awaiting approval. Analytics is deliberately not in this design (see Non-goals).

## Intent and the why

The owner asked for five things. They want the client portal to feel like Hostinger's hPanel, new customers to be guided
through it, customers to be able to tell us what they think, and marketing promotions to be controlled from the admin portal
instead of being edited in code. This design covers four of the five, as independent slices built in this order:

1. **Navigation** like Hostinger's sidebar (both portals share the shell).
2. **Public-site promotions** set in admin: a popup on the landing page and a flashing banner.
3. **Customer feedback form**, with an admin inbox.
4. **Walkthrough** of the client portal and of the admin portal, for new users and replayable on demand.

The owner's own words: "newly added customer, the option whenever required they enable and check" (the tour can be replayed),
"landing page popup display promotions and it is controlled through admin portal", "flashing promotions controlled through
admin", "flash banner for public website", "walkthrough for clients and admin portal".

## Goals

- A customer can find every area in two clicks, with grouped, collapsible navigation and a pinned feedback button.
- Staff change a promotion (text, link, dates, banner/popup/both, on/off) without a deploy; it appears and disappears by itself.
- A new user is shown around once, automatically, and can replay the tour from the profile menu at any time.
- A customer can send feedback from any portal page in under 20 seconds; staff see it in the admin portal and are told.

## Non-goals and anti-goals

- **Analytics** (site traffic or portal usage) is not designed here. The owner has not yet said whose site it covers. Reading
  a hosted website's web logs and counting our own pages' visitors are different projects. Decide before designing.
- No third-party tour library, no ad or A/B tools, no promotion scheduling by audience or country.
- No "Ask Agent" button in the sidebar yet (the AI assistant already has its own widget; moving it is a separate change).
- Anti-goals: a banner that is a seizure risk or cannot be dismissed; a popup that returns on every page view; a tour that
  pops up unprompted for people who have used the portal for months; a tour step that points at something the user cannot see.

## Constraints

- Angular 21 front end, NestJS 12 / Prisma 7 API, Postgres. Customer and admin portals share one shell
  (`layouts/portal-shell/portal-shell.ts`); menus come from `CUSTOMER_NAV` and `ADMIN_NAV` in `features/portal-routes.ts` and
  are filtered by permission.
- The public site has a strict CSP (`style-src 'self' https: 'unsafe-inline'`, no inline scripts). Everything here is plain
  Angular and CSS; nothing loads from another origin.
- Real data only: no placeholder promotions, no sample feedback in production (project rule).
- Accessibility is required: keyboard use, screen readers, and `prefers-reduced-motion`.

## Approaches considered

**Promotions on the public site.** (a) A slow, gentle pulse on the banner, with a close button and reduced-motion support.
(b) A hard blink. *Chosen: (a).* A hard blink fails basic accessibility guidance for flashing content and looks cheap.
Both can still be called "flashing" in the admin.

**Walkthrough.** (A) Our own small tour component. (B) A ready-made library. *Chosen: A (the owner picked it).* It adds no
dependency and can skip steps by permission and by what is on screen; the trade-off is that we write and test it ourselves.

**Where the "seen the tour" flag lives.** Browser storage (simple, per device) versus a flag on the user (follows them across
devices). *Chosen: on the user,* because a customer who signs in on a phone after the laptop should not see it twice.

## The design

### 1. Navigation (shared shell)

- Groups become **collapsible** with a chevron (as "Hostinger apps" and "Marketing" are in the reference). Open/closed state and
  the existing rail mode are remembered in the browser. The group holding the current page is always open.
- `NavItem` gains optional `children` for an expandable parent with indented sub-items (as "Websites" has WordPress, PHP/HTML…).
  Customer menu: **Hosting** gets sub-items only where real routes exist, so none are invented. Billing, Help and Account stay as
  groups. A parent is highlighted when any child is current.
- Top of the sidebar: a **Refer and earn** pill (links to `/referrals`). Bottom, pinned and always visible: **Take the tour** and
  **Give feedback**.
- Applies to both portals (admin keeps its denser style). Permission filtering is unchanged: the API still enforces everything.

### 2. Public-site promotions

- **Data:** extend the existing `Promotion` table (it already has title, description, coupon, banner text, start/end, active)
  with `showBanner`, `showPopup`, `popupTitle`, `popupBody`, `ctaLabel`, `ctaUrl` (an internal path or an https address; nothing
  else is accepted). One new migration; no existing rows are lost.
- **Admin:** a "Promotions" page under Website content (list, create, edit, switch on/off, delete) with a live preview of the
  banner and popup. Uses the existing `pricing:write` permission for viewing and changing (no read-only permission for promotions exists, and adding one is not worth it for this).
- **Public API:** `GET /public/promotions/active`, cached for a minute, returning only what the site needs, at most one banner
  and one popup (the one that started most recently wins). Nothing internal, no coupon id, is exposed. A coupon code is shown only if the promotion links one.
- **Banner:** a thin bar above the public header on every public page, with a slow pulse (about one cycle every 2 seconds, never
  faster than 3 flashes a second), a call-to-action link and a close button. Closing hides it for the browser session. Under
  `prefers-reduced-motion` it does not pulse.
- **Popup:** the landing page only, shown about 3 seconds after the page loads, never over a cookie or sign-in dialog. It is an
  accessible dialog (focus moves in and is trapped, Escape closes, focus returns). Once closed, the same promotion (same id and
  last-edited time) is not shown again in that browser; editing a promotion makes it new again.
- **Never:** inside the signed-in portals, and never a promotion past its end date or switched off.

### 3. Customer feedback

- **Form** (dialog from the pinned button): a 1–5 rating, a category (Portal, Hosting, Domains, Billing, Support, Other), a message
  (required, up to 2000 characters), and a "you may contact me about this" tick (on by default). The page the customer was on is
  attached automatically.
- **Storage:** a new `feedback` table (organisation, user, rating, category, message, page, contact-ok, status NEW/READ, created).
  Customers can send but cannot read others' feedback; rate limit of 5 a day per user.
- **Admin:** a "Feedback" page under Operations: newest first, filter by category and rating, mark as read, and an average
  rating for the last 30 days. Staff who can read support are notified of new feedback through the existing staff-notifier.
- **Not** a public-website form, and no email to the customer.

### 4. Walkthrough

- **Component:** `ci-tour` in the design system: dims the page, highlights one target at a time, and shows a card with a title,
  a sentence or two, step count, Back, Next and Skip. Keyboard: arrows, Escape. It is a dialog for screen readers and announces
  each step. On narrow screens it becomes a bottom sheet with no spotlight. Motion respects `prefers-reduced-motion`.
- **Steps** are data next to each portal's navigation: `{ target, title, body, permission? }`. A step whose target is not on
  screen, or whose permission the user lacks, is skipped silently, so the tour never describes something the user cannot see.
  Targets are marked `data-tour="..."` in the shell and pages (menu groups, notification bell, organisation switcher, the Order
  button, feedback, profile menu).
- **Customer tour** (about 7 steps): dashboard, services and hosting, ordering, invoices, support, notifications, profile and
  security, feedback. **Admin tour** (about 8): dashboard, customers, sales, catalogue, operations, website content, settings.
- **When it runs:** automatically once, on a user's first visit to a portal after the feature is live **only for accounts created
  after the release**; existing users are marked as having seen it, so no one with months of use is interrupted. Anyone can start
  it again from **Take the tour** (sidebar and profile menu). Skipping or finishing records it.
- **Storage:** `users.tours_seen` (text array: `customer`, `admin`), set through `POST /auth/me/tours`. The migration backfills
  existing users.

### Testing

API unit tests for the promotion window and exposure rules, the URL allow-list, feedback validation and limits, and the tour
flag. Component tests for the banner, popup dismissal, the tour's skipping and keyboard behaviour, and the collapsible groups.
Browser tests (the project's Playwright suite) for: a promotion created in admin appears on the public site and disappears
when switched off; the tour runs once and replays; feedback reaches the admin inbox.

### Delivery

Four slices, each its own change that can ship alone, in the order above, each deployed and checked before the next. The
migrations (promotions fields, `feedback`, `users.tours_seen`) are additive and safe to deploy ahead of the code.

## Left to the builder

Exact wording of tour steps (draft, then the owner reads it), the look of the pulse and the feedback dialog (follow the existing
design system), the sizes of popup and banner, and which Hosting sub-items are worth showing once the menu is built.

## Calls made without asking (please check)

1. Existing promotions permission (`pricing:write`) controls the admin page rather than a new permission.
2. Popup only on the landing page; the banner on all public pages.
3. Existing users are marked as having seen the tour; only new accounts get it automatically.
4. Feedback is customer to staff only; the customer gets no reply email.
5. Tour flag is stored on the user, not in the browser.
6. Analytics is parked until the owner says whose site it covers.
