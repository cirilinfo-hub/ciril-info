import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  type OnDestroy,
  type OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { AssistantWidget } from '../../core/assistant/assistant-widget';
import { AuthService } from '../../core/auth/auth.service';
import { RUNTIME_CONFIG } from '../../core/config/runtime-config';
import { Icon } from '../../design-system/icon/icon';
import type { IconName } from '../../design-system/icon/icon-paths';
import { Tour } from '../../design-system/tour/tour';
import { type TourStep, visibleSteps } from '../../design-system/tour/tour-steps';
import { FeedbackDialog } from './feedback-dialog';
import { ADMIN_TOUR, CUSTOMER_TOUR } from './tour-data';
import { NotificationBell } from '../../features/customer/notification-bell';
import { Logo } from '../../design-system/brand/logo';
import { bestMatch, isGroupOpen, readCollapsed, writeCollapsed } from './nav-groups';

const RAIL_KEY = 'ci.portal.rail';
/** The closed menu groups, remembered on this device; one list per portal, so staff and customers on one browser do not mix. */
const GROUPS_KEY = 'ci.portal.nav.';

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  exact?: boolean;
  /** Hidden unless the user holds this permission (the API enforces it regardless). */
  permission?: string;
}
export interface NavSection {
  label: string;
  items: NavItem[];
}

/**
 * Signed-in shell for both portals, following the design reference's admin layout
 * (hx-admin / hx-side / hx-topbar). Customer portal adds an organisation switcher.
 */
@Component({
  selector: 'ci-portal-shell',
  imports: [Logo, RouterOutlet, RouterLink, RouterLinkActive, Icon, NotificationBell, FeedbackDialog, Tour],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .org-switch select { height: 40px; max-width: 220px; font-size: 14px; }
  `,
  template: `
    <div class="hx-admin" [class.is-rail]="rail()">
      <a class="cx-skip" href="#portal-main">Skip to main content</a>
      @if (navOpen()) { <div class="hx-side-scrim" (click)="navOpen.set(false)" aria-hidden="true"></div> }
      <aside class="hx-side" [class.is-open]="navOpen()" [class.is-dense]="auth.portal === 'admin'" id="portal-nav" [attr.aria-label]="title() + ' navigation'">
        <div class="hx-side-brand">
          <a [routerLink]="auth.link('/')" class="ci-side-logo" [attr.aria-label]="'Ciril Info ' + title() + ' home'"><ci-logo [onDark]="true" [mark]="rail()" /></a>
          @if (auth.portal === 'admin' && !rail()) { <span class="ci-side-tag">Admin</span> }
          <button type="button" class="hx-iconbtn ci-side-collapse" [attr.aria-label]="rail() ? 'Expand sidebar' : 'Collapse sidebar'" [attr.aria-pressed]="rail()" (click)="toggleRail()">
            <ci-icon [name]="rail() ? 'chevron-right' : 'chevron-left'" [size]="18" />
          </button>
          <button type="button" class="hx-iconbtn hx-side-close" aria-label="Close navigation" (click)="navOpen.set(false)"><ci-icon name="close" /></button>
        </div>
        @if (showReferPill() && !rail()) {
          <a class="ci-refer-pill" data-tour="refer" [routerLink]="auth.link('/referrals')" (click)="navOpen.set(false)"><ci-icon name="users" [size]="16" />Invite friends, earn credit</a>
        }
        <nav class="hx-side-nav">
          @for (section of visibleNav(); track section.label; let g = $index) {
            <div>
              <button type="button" class="cf-side-label cf-side-toggle" [attr.aria-expanded]="isOpen(section.label)" [attr.aria-controls]="'nav-group-' + g" (click)="toggleGroup(section.label)">
                <span>{{ section.label }}</span><ci-icon class="ci-side-chev" [name]="isOpen(section.label) ? 'chevron-down' : 'chevron-right'" [size]="14" />
              </button>
              <div [id]="'nav-group-' + g" [hidden]="!isOpen(section.label)">
                @for (item of section.items; track item.path) {
                  <a class="cf-side-item" [routerLink]="auth.link(item.path)" routerLinkActive #rla="routerLinkActive" [attr.data-tour]="'nav:' + item.path" [attr.title]="rail() ? item.label : null"
                    [routerLinkActiveOptions]="{ exact: !!item.exact }" [attr.aria-current]="rla.isActive ? 'page' : null" (click)="navOpen.set(false)">
                    <ci-icon [name]="item.icon" /><span class="ci-side-text">{{ item.label }}</span>
                  </a>
                }
              </div>
            </div>
          }
        </nav>
        <div class="hx-side-foot">
          <button type="button" class="ci-side-feedback" data-tour="take-tour" (click)="takeTour()" [attr.title]="rail() ? 'Take the tour' : null">
            <ci-icon name="sparkle" [size]="18" /><span class="ci-side-text">Take the tour</span>
          </button>
          @if (auth.portal === 'customer') {
            <button type="button" class="ci-side-feedback" data-tour="feedback" (click)="openFeedback()" [attr.title]="rail() ? 'Give feedback' : null">
              <ci-icon name="star" [size]="18" /><span class="ci-side-text">Give feedback</span>
            </button>
          }
          @if (footName()) {
            <a class="ci-side-who" [routerLink]="auth.link(auth.portal === 'admin' ? '/security' : '/organisation')" [attr.title]="footName()">
              <span class="ci-side-av" [class.is-coral]="auth.portal === 'admin'" aria-hidden="true">{{ footInitials() }}</span>
              <span class="ci-side-who-text"><strong>{{ footName() }}</strong><small>@if (accountNo(); as no) { Customer ID <span>{{ no }}</span> } @else { {{ footSub() }} }</small></span>
              <ci-icon class="ci-side-who-ic" name="chevron-right" [size]="16" />
            </a>
          }
        </div>
      </aside>

      <div class="hx-admin-main">
        <header class="hx-topbar">
          <button type="button" class="hx-iconbtn hx-menu-toggle" aria-label="Open navigation" aria-controls="portal-nav" [attr.aria-expanded]="navOpen()" (click)="navOpen.set(true)">
            <ci-icon name="menu" />
          </button>
          @if (here(); as h) {
            <div class="ci-top-title">
              <small>{{ h.section }}</small>
              <strong>{{ h.item }}</strong>
            </div>
          }
          @if (auth.portal === 'customer' && memberships().length > 1) {
            <div class="org-switch">
              <label class="cx-sr" for="org-select">Organisation</label>
              <select id="org-select" class="cf-input" [value]="auth.tenantId()" (change)="switchOrg($any($event.target).value)">
                @for (m of memberships(); track m.tenant.id) { <option [value]="m.tenant.id">{{ m.tenant.name }}</option> }
              </select>
            </div>
          }

          <div class="ci-search" data-tour="search" #searchRoot>
            <ci-icon name="search" [size]="18" />
            <label class="cx-sr" for="portal-search">Search</label>
            <input #searchInput id="portal-search" type="search" autocomplete="off" role="combobox" aria-controls="portal-search-list"
              [attr.aria-expanded]="searchOpen()" [attr.aria-activedescendant]="searchOpen() && hits().length ? 'ps-' + active() : null"
              [placeholder]="auth.portal === 'admin' ? 'Search customers or jump to a page' : 'Jump to a page'"
              [value]="query()" (input)="onQuery($any($event.target).value)" (focus)="searchOpen.set(!!query())" (keydown)="onSearchKey($event)" />
            <kbd aria-hidden="true">{{ isMac ? '⌘K' : 'Ctrl K' }}</kbd>
            @if (searchOpen() && hits().length) {
              <ul id="portal-search-list" class="hx-pop ci-search-list" role="listbox" aria-label="Results">
                @for (h of hits(); track h.key; let i = $index) {
                  <li [id]="'ps-' + i" role="option" [attr.aria-selected]="i === active()" [class.is-on]="i === active()" (mousedown)="$event.preventDefault(); pick(h)">
                    <ci-icon [name]="h.icon" [size]="16" /><span>{{ h.label }}</span><small>{{ h.hint }}</small>
                  </li>
                }
              </ul>
            }
          </div>

          <div class="hx-topbar-right">
            <ci-notification-bell data-tour="bell" />
            <div class="hx-hdr-pop" #menuRoot>
              <button type="button" class="hx-profile-btn" data-tour="profile" aria-haspopup="menu" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">
                <span class="cf-avatar" style="width:32px;height:32px;font-size:12px" aria-hidden="true">{{ initials() }}</span>
                <span class="hx-profile-name"><strong>{{ fullName() }}</strong><small>{{ profileSub() }}</small></span>
                <ci-icon name="chevron-down" [size]="16" />
              </button>
              @if (menuOpen()) {
                <div class="hx-pop hx-menu-list hx-profile-menu" role="menu" [attr.aria-label]="fullName()">
                  <div class="ci-pm-head">
                    <span class="cf-avatar ci-pm-avatar" aria-hidden="true">{{ initials() }}</span>
                    <span class="ci-pm-who">
                      <strong>{{ fullName() }}</strong>
                      <small [attr.title]="auth.me()?.user?.email">{{ auth.me()?.user?.email }}</small>
                      <span class="ci-pm-tags">
                        @if (roleName()) { <span class="ci-pm-tag">{{ roleName() }}</span> }
                        @if (auth.portal === 'customer' && auth.currentMembership()?.tenant?.name; as org) { <span class="ci-pm-org" [attr.title]="org">{{ org }}</span> }
                      </span>
                    </span>
                  </div>
                  <button type="button" role="menuitem" (click)="go('/security')"><ci-icon name="shield" [size]="16" /><span>Security<small>Password and two-step sign-in</small></span></button>
                  @if (auth.portal === 'customer' && auth.can('account:read')) {
                    <button type="button" role="menuitem" (click)="go('/organisation')"><ci-icon name="building" [size]="16" /><span>Organisation<small>Company details and addresses</small></span></button>
                  }
                  <button type="button" role="menuitem" (click)="go('/notifications')"><ci-icon name="bell" [size]="16" /><span>Notifications</span></button>
                  <button type="button" role="menuitem" (click)="menuOpen.set(false); takeTour()"><ci-icon name="sparkle" [size]="16" /><span>Take the tour<small>A short walk through this portal</small></span></button>
                  <a role="menuitem" [href]="site" target="_blank" rel="noopener"><ci-icon name="external" [size]="16" /><span>View website</span></a>
                  <hr class="ci-pm-sep" />
                  <button type="button" role="menuitem" class="is-danger" (click)="signOut()"><ci-icon name="logout" [size]="16" /><span>Sign out</span></button>
                </div>
              }
            </div>
          </div>
        </header>
        <main id="portal-main" tabindex="-1" class="hx-content cx-page">
          <router-outlet />
        </main>
      </div>
    </div>
    @if (tourSteps(); as steps) { <ci-tour [steps]="steps" (finished)="endTour()" /> }
    @if (feedbackOpen()) { <ci-feedback-dialog [page]="feedbackPage()" (closed)="closeFeedback()" /> }
  `,
})
export class PortalShell implements OnInit, OnDestroy {
  readonly nav = input.required<NavSection[]>();
  readonly title = input('Portal');

  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly menuRoot = viewChild<ElementRef<HTMLElement>>('menuRoot');
  private readonly searchRoot = viewChild<ElementRef<HTMLElement>>('searchRoot');
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  protected readonly site = RUNTIME_CONFIG.publicUrl;
  private readonly http = inject(HttpClient);
  private readonly assistant = inject(AssistantWidget);

  constructor() {
    // A new person is shown the tour once, when their first page is ready (see maybeStartTour).
    effect(() => {
      this.auth.me();
      this.auth.next();
      untracked(() => this.maybeStartTour());
    });
    // Customer portal: the account number of the organisation being viewed, for the sidebar card.
    effect(() => {
      if (this.auth.portal !== 'customer' || !this.auth.tenantId()) return;
      this.accountNo.set(null);
      firstValueFrom(this.http.get<{ customerAccount: { accountNo: string } | null }>(`${this.auth.api}/organisation`))
        .then((o) => this.accountNo.set(o.customerAccount?.accountNo ?? null))
        .catch(() => undefined);
    });
    // Customer portal: the AI assistant acts for the signed-in customer, in the organisation they are viewing. A new
    // organisation starts it afresh, so it never carries on with the previous one's token.
    effect((onCleanup) => {
      if (this.auth.portal !== 'customer' || !this.auth.tenantId()) return;
      this.assistant.mount(() => firstValueFrom(this.http.post<{ token: string }>(`${this.auth.api}/auth/assistant-token`, {})).then((r) => r.token));
      onCleanup(() => this.assistant.unmount());
    });
  }

  protected readonly navOpen = signal(false);
  /** Sidebar collapsed to an icon rail (desktop only), remembered on this device. */
  protected readonly rail = signal(this.readRail());
  protected readonly isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform);
  private readonly url = signal(this.router.url);
  /** The customer's account number, shown under the organisation in the sidebar. */
  protected readonly accountNo = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly searchOpen = signal(false);
  protected readonly active = signal(0);
  protected readonly menuOpen = signal(false);
  protected readonly feedbackOpen = signal(false);
  /** The steps being shown, or null when no tour is running. */
  protected readonly tourSteps = signal<TourStep[] | null>(null);
  private tourAutoTried = false;
  /** Where the customer was when they opened the feedback form: the path only, never the query. */
  protected readonly feedbackPage = signal('/');
  /** Menu groups the user has closed. The group holding the current page always shows (see isGroupOpen). */
  protected readonly collapsed = signal<Set<string>>(readCollapsed(this.storage(), GROUPS_KEY + this.auth.portal));
  /** The referral page is part of billing, so only people who can open it are pointed at it. */
  protected readonly showReferPill = computed(() => this.auth.portal === 'customer' && this.auth.can('billing:read'));
  protected readonly memberships = computed(() => this.auth.me()?.memberships ?? []);
  protected readonly fullName = computed(() => {
    const u = this.auth.me()?.user;
    return u ? `${u.firstName} ${u.lastName}` : '';
  });
  protected readonly initials = computed(() => {
    const u = this.auth.me()?.user;
    return u ? `${u.firstName[0] ?? ''}${u.lastName[0] ?? ''}`.toUpperCase() : '';
  });
  /** Sidebar footer: the organisation being viewed (customer) or the signed-in staff member (admin). */
  protected readonly footName = computed(() =>
    this.auth.portal === 'admin' ? this.fullName() : (this.auth.currentMembership()?.tenant.name ?? ''),
  );
  protected readonly footSub = computed(() =>
    this.auth.portal === 'admin' ? this.roleName() : (this.auth.currentMembership()?.role.name ?? ''),
  );
  /** Under the name in the top bar: the role, and for customers the organisation being viewed. */
  protected readonly profileSub = computed(() => {
    const org = this.auth.portal === 'customer' ? this.auth.currentMembership()?.tenant.name : null;
    return org ? `${this.roleName()} · ${org}` : this.roleName();
  });
  protected readonly footInitials = computed(() =>
    this.auth.portal === 'admin'
      ? this.initials()
      : this.footName().split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join(''),
  );
  protected readonly roleName = computed(() => this.auth.me()?.platform?.role.name ?? this.auth.currentMembership()?.role.name ?? '');
  protected readonly visibleNav = computed(() =>
    this.nav()
      .map((s) => ({ ...s, items: s.items.filter((i) => !i.permission || this.auth.can(i.permission)) }))
      .filter((s) => s.items.length),
  );

  /** Where the user is, for the top bar: the menu section and the page (longest matching menu path). */
  protected readonly here = computed(() => {
    const path = this.url().split(/[?#]/)[0]!.replace(/^\/(admin|portal)(?=\/|$)/, '') || '/';
    return bestMatch(this.visibleNav(), path);
  });

  /** Search results: pages from the menu, and for staff a customer search. */
  protected readonly hits = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return [];
    const out: { key: string; label: string; hint: string; icon: IconName; path: string; params?: Record<string, string> }[] = [];
    if (this.auth.portal === 'admin' && this.auth.can('tenants:read')) {
      out.push({ key: 'cust', label: `Search customers for “${this.query().trim()}”`, hint: 'Customers', icon: 'search', path: '/customers', params: { q: this.query().trim() } });
    }
    for (const s of this.visibleNav()) {
      for (const i of s.items) {
        if (i.label.toLowerCase().includes(q) || s.label.toLowerCase().includes(q)) out.push({ key: i.path, label: i.label, hint: s.label, icon: i.icon, path: i.path });
      }
    }
    return out.slice(0, 8);
  });

  ngOnInit() {
    this.doc.body.classList.add('hx-admin-body');
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.url.set(this.router.url);
        this.navOpen.set(false);
        this.menuOpen.set(false);
      });
  }

  ngOnDestroy() {
    this.doc.body.classList.remove('hx-admin-body');
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.menuOpen.set(false);
    this.navOpen.set(false);
    this.searchOpen.set(false);
  }

  /** Ctrl/⌘ + K puts the cursor in the search box. */
  @HostListener('document:keydown', ['$event'])
  onHotkey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.searchInput()?.nativeElement.focus();
    }
  }

  @HostListener('document:mousedown', ['$event'])
  onOutside(e: MouseEvent) {
    if (this.menuOpen() && !this.menuRoot()?.nativeElement.contains(e.target as Node)) this.menuOpen.set(false);
    if (this.searchOpen() && !this.searchRoot()?.nativeElement.contains(e.target as Node)) this.searchOpen.set(false);
  }

  protected onQuery(v: string) {
    this.query.set(v);
    this.active.set(0);
    this.searchOpen.set(!!v.trim());
  }

  protected onSearchKey(e: KeyboardEvent) {
    const n = this.hits().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.searchOpen.set(true); this.active.set((this.active() + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.active.set((this.active() - 1 + n) % n); }
    else if (e.key === 'Enter' && n) { e.preventDefault(); this.pick(this.hits()[this.active()]!); }
    else if (e.key === 'Escape') { this.searchOpen.set(false); (e.target as HTMLInputElement).blur(); }
  }

  protected pick(h: { path: string; params?: Record<string, string> }) {
    this.searchOpen.set(false);
    this.query.set('');
    void this.router.navigate([this.auth.link(h.path)], { queryParams: h.params });
  }

  protected isOpen(label: string) {
    return isGroupOpen(label, this.collapsed(), this.here()?.section ?? null, this.rail());
  }

  protected toggleGroup(label: string) {
    const next = new Set(this.collapsed());
    if (this.isOpen(label)) next.add(label);
    else next.delete(label);
    this.collapsed.set(next);
    writeCollapsed(this.storage(), GROUPS_KEY + this.auth.portal, next);
  }

  /** Browser storage, or null where it is blocked (reading it can throw). */
  private storage(): Storage | null {
    try { return localStorage; } catch { return null; }
  }

  /** The tour for this portal, cut down to what this person can use and what is on screen now. */
  private tourFor(): TourStep[] {
    const doc = this.doc;
    const present = (selector: string) => {
      const el = doc.querySelector<HTMLElement>(selector);
      if (!el || el.getClientRects().length === 0) return false;
      const r = el.getBoundingClientRect();
      // Not slid off the side (the menu on a phone) and not hidden inside a closed group.
      return r.right > 0 && r.left < (doc.defaultView?.innerWidth ?? 0);
    };
    return visibleSteps(this.auth.portal === 'admin' ? ADMIN_TOUR : CUSTOMER_TOUR, { can: (p) => this.auth.can(p as never), present });
  }

  /** Started from the menus: shown again whenever asked, and nothing new is recorded. */
  protected takeTour() {
    this.navOpen.set(false);
    const steps = this.tourFor();
    if (steps.length) this.tourSteps.set(steps);
  }

  protected endTour() {
    this.tourSteps.set(null);
    const portal = this.auth.portal;
    if (!this.auth.me()?.user.toursSeen?.includes(portal)) void this.auth.markTourSeen(portal).catch(() => undefined);
  }

  /** Once, about a second after a new person's first page is ready. Never over a dialog or an unfinished sign-in step. */
  private maybeStartTour() {
    if (this.tourAutoTried) return;
    const seen = this.auth.me()?.user.toursSeen;
    // Unknown means we cannot tell, so do not interrupt anyone.
    if (!seen || seen.includes(this.auth.portal) || this.auth.next() !== 'NONE') return;
    // Test and automation browsers are never interrupted, unless a test asks for the tour.
    const nav = this.doc.defaultView?.navigator;
    if (nav?.webdriver && this.storage()?.getItem('ci.tour.auto') !== '1') return;
    this.tourAutoTried = true;
    const timer = setTimeout(() => {
      // A step that was demanded in the meantime: try again once it is done.
      if (this.auth.next() !== 'NONE') {
        this.tourAutoTried = false;
        return;
      }
      if (this.doc.querySelector('.cf-dialog') || this.tourSteps()) return;
      const steps = this.tourFor();
      if (steps.length) this.tourSteps.set(steps);
    }, 1000);
    this.destroyRef.onDestroy(() => clearTimeout(timer));
  }

  protected openFeedback() {
    this.navOpen.set(false);
    this.feedbackPage.set(this.url().split(/[?#]/)[0] || '/');
    this.feedbackOpen.set(true);
  }
  protected closeFeedback() {
    this.feedbackOpen.set(false);
  }

  protected toggleRail() {
    this.rail.set(!this.rail());
    try { localStorage.setItem(RAIL_KEY, this.rail() ? '1' : '0'); } catch { /* storage may be blocked */ }
  }

  private readRail() {
    try { return localStorage.getItem(RAIL_KEY) === '1'; } catch { return false; }
  }

  protected go(path: string) {
    this.menuOpen.set(false);
    void this.router.navigateByUrl(this.auth.link(path));
  }

  protected switchOrg(tenantId: string) {
    this.auth.selectTenant(tenantId);
    // Reload the current screen so every query uses the newly selected organisation.
    const url = this.router.url;
    void this.router.navigateByUrl('/', { skipLocationChange: true }).then(() => this.router.navigateByUrl(url));
  }

  protected signOut() {
    this.menuOpen.set(false);
    void this.auth.logout();
  }
}
