import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { DOMAIN_NAME, PENDING_PLAN_KEY } from '../auth/register.page';
import { Icon } from '../../design-system/icon/icon';
import type { IconName } from '../../design-system/icon/icon-paths';
import { PageHead } from '../../shared/components/page-head';
import { SupportApi, type TicketRow } from '../support/support.models';
import { AnnouncementsApi, type CustomerAnnouncement } from './announcements.api';
import { BillingApi, type InvoiceRow, type SubscriptionRow, money } from './billing.api';
import { type CustomerDomain, DomainsApi } from './domains.api';
import { type ActivityItem, OrganisationApi, activityLabel } from './organisation.api';

const DAY = 86_400_000;
const UNPAID = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] as const;
const OPEN_TICKET = new Set(['OPEN', 'IN_PROGRESS', 'AWAITING_CUSTOMER']);

interface ServiceRow {
  key: string;
  icon: IconName;
  name: string;
  sub: string;
  renews: string | null;
  pill: { cls: string; label: string };
  link: string;
}

/** Whole days from today to a date (negative when it has passed). */
const daysTo = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);
const due = (i: InvoiceRow) => Number(i.total) - Number(i.amountPaid);

/**
 * Customer dashboard, laid out as in the portal design: what needs attention first (an overdue invoice), then four
 * figures, the customer's services, unpaid invoices and recent activity. Every figure is the customer's own data; a
 * section the signed-in member may not see is simply left out.
 */
@Component({
  selector: 'ci-customer-overview',
  imports: [RouterLink, DatePipe, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ov-grid { display: grid; gap: 24px; grid-template-columns: minmax(0, 1fr); align-items: start; }
    @media (min-width: 1100px) { .ov-grid { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); } }
    .ov-side { display: grid; gap: 24px; }
    .ov-alert { align-items: center; }
    .ov-alert > span { flex: 1; }
    .ov-pay { background: var(--error-700); color: #fff; }
    .ov-pay:hover { background: #951C22; }
    .ov-renew { font-size: 13px; color: var(--ink-900); white-space: nowrap; }
    .ov-empty { margin: 0; padding: 24px; color: var(--ink-600); font-size: 14px; }
  `,
  template: `
    <ci-page-head [title]="greeting()" crumb="Dashboard" [sub]="subline()">
      @if (auth.can('services:order')) {
        <a class="cf-btn cf-btn-primary" [routerLink]="auth.link('/domains')"><ci-icon name="globe" [size]="16" />Buy domain</a>
        <a class="cf-btn cf-btn-secondary" [routerLink]="auth.link('/order')"><ci-icon name="server" [size]="16" />Order hosting</a>
      }
      @if (auth.can('support:read')) {
        <a class="cf-btn cf-btn-tertiary" [routerLink]="auth.link('/support')"><ci-icon name="life-buoy" [size]="16" />Raise ticket</a>
      }
    </ci-page-head>

    @if (pendingPlan(); as p) {
      <div class="cf-alert cf-alert-info" role="status"><ci-icon name="info" /><span>@if (p.query['register']; as d) { You chose {{ d }} before creating your account. <a [routerLink]="p.path" [queryParams]="p.query">Continue registering it</a> } @else { You chose a plan before creating your account. <a [routerLink]="p.path" [queryParams]="p.query">Continue your order</a> } or <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="dismissPlan()">dismiss</button></span></div>
    }

    @if (overdue(); as o) {
      <div class="cf-alert cf-alert-error ov-alert" role="alert">
        <ci-icon name="warning" />
        <span><strong>Invoice {{ o.number }} is {{ overdueDays(o) }} overdue</strong>{{ fmt(due(o), o.currency) }} is waiting to be paid.</span>
        <a class="cf-btn cf-btn-sm ov-pay" [routerLink]="auth.link('/invoices/' + o.id)">Pay {{ fmt(due(o), o.currency) }}</a>
      </div>
    }

    <div class="hx-stats-grid">
      @if (canServices) {
        <a class="hx-stat is-link" [routerLink]="auth.link('/services')">
          <div class="hx-stat-top"><span class="hx-stat-label">Active services</span><span class="hx-stat-ic"><ci-icon name="layers" /></span></div>
          <strong>{{ services() ? activeCount() : '–' }}</strong>
          <span class="hx-stat-hint">{{ activeHint() }}</span>
        </a>
        <a class="hx-stat is-link" [routerLink]="auth.link(nextRenewal()?.link ?? '/services')">
          <div class="hx-stat-top"><span class="hx-stat-label">Next renewal</span><span class="hx-stat-ic is-warning"><ci-icon name="calendar" /></span></div>
          <strong>{{ nextRenewal() ? (nextRenewal()!.renews | date: 'd MMM y') : '–' }}</strong>
          <span class="hx-stat-hint">{{ nextRenewal()?.name ?? 'Nothing renews yet' }}</span>
        </a>
      }
      @if (canBilling) {
        <a class="hx-stat is-link" [routerLink]="auth.link('/invoices')">
          <div class="hx-stat-top"><span class="hx-stat-label">Unpaid invoices</span><span class="hx-stat-ic is-error"><ci-icon name="file" /></span></div>
          <strong>{{ unpaid() ? unpaid()!.length : '–' }}</strong>
          <span class="hx-stat-hint">{{ unpaidHint() }}</span>
        </a>
      }
      @if (canSupport) {
        <a class="hx-stat is-link" [routerLink]="auth.link('/support')">
          <div class="hx-stat-top"><span class="hx-stat-label">Open tickets</span><span class="hx-stat-ic is-info"><ci-icon name="life-buoy" /></span></div>
          <strong>{{ tickets() ? openTickets().length : '–' }}</strong>
          <span class="hx-stat-hint">{{ ticketHint() }}</span>
        </a>
      }
    </div>

    @if (!auth.me()?.user?.mfaEnabled) {
      <div class="cf-alert cf-alert-info"><ci-icon name="shield" /><span>Protect your account with two-step verification. <a [routerLink]="auth.link('/security')">Turn it on</a></span></div>
    }

    <div class="ov-grid">
      @if (canServices) {
        <section class="hx-panel" aria-labelledby="svc-h">
          <div class="ci-panel-head"><h2 id="svc-h">Your services</h2><a [routerLink]="auth.link('/services')">View all services</a></div>
          @if (services(); as rows) {
            @if (rows.length) {
              <div class="cf-table-wrap">
                <table class="cf-table ci-table-flush">
                  <thead><tr><th scope="col">Service</th><th scope="col">Renews</th><th scope="col">Status</th></tr></thead>
                  <tbody>
                    @for (s of rows.slice(0, 6); track s.key) {
                      <tr>
                        <td><a class="ci-svc" [routerLink]="auth.link(s.link)"><span class="ci-tile"><ci-icon [name]="s.icon" [size]="18" /></span><span><b>{{ s.name }}</b><small>{{ s.sub }}</small></span></a></td>
                        <td class="ov-renew">{{ s.renews ? (s.renews | date: 'd MMM y') : '—' }}</td>
                        <td><span class="cf-badge" [class]="s.pill.cls">{{ s.pill.label }}</span></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="ov-empty">You have no services yet. @if (auth.can('services:order')) { <a [routerLink]="auth.link('/order')">Order hosting</a> or <a [routerLink]="auth.link('/domains')">find a domain</a>. }</p>
            }
          } @else {
            <div style="padding:24px"><span class="ci-skeleton" style="height:120px"></span></div>
          }
        </section>
      }

      <div class="ov-side">
        @if (news().length) {
          <section class="hx-panel" aria-labelledby="news-h">
            <div class="ci-panel-head"><h2 id="news-h">Announcements</h2><a [routerLink]="auth.link('/announcements')">All announcements</a></div>
            <ul class="ci-rows">
              @for (n of news(); track n.id) {
                <li><a [routerLink]="auth.link('/announcements')"><span>{{ n.title }}</span><small>{{ n.publishedAt | date: 'd MMM y' }}</small></a></li>
              }
            </ul>
          </section>
        }

        @if (canBilling) {
          <section class="hx-panel" aria-labelledby="inv-h">
            <div class="ci-panel-head"><h2 id="inv-h">Unpaid invoices</h2><a [routerLink]="auth.link('/invoices')">All invoices</a></div>
            @if (unpaid(); as list) {
              @if (list.length) {
                <ul class="ci-rows">
                  @for (i of list.slice(0, 4); track i.id) {
                    <li>
                      <a [routerLink]="auth.link('/invoices/' + i.id)"><span class="ci-mono">{{ i.number }}</span><small>{{ i.dueAt ? 'Due ' + (i.dueAt | date: 'd MMM') : 'Issued ' + (i.issuedAt | date: 'd MMM') }}</small></a>
                      <span class="ci-rows-end"><b>{{ fmt(due(i), i.currency) }}</b><span class="cf-badge" [class]="duePill(i).cls">{{ duePill(i).label }}</span></span>
                    </li>
                  }
                </ul>
                <div class="ci-panel-foot">
                  <span>Total due <b>{{ totalDue() }}</b></span>
                  @if (list.length === 1) {
                    <a class="cf-btn cf-btn-primary cf-btn-sm" [routerLink]="auth.link('/invoices/' + list[0]!.id)">Pay now</a>
                  } @else {
                    <a class="cf-btn cf-btn-primary cf-btn-sm" [routerLink]="auth.link('/invoices')">Pay invoices</a>
                  }
                </div>
              } @else {
                <p class="ov-empty">Nothing to pay. Every invoice is settled.</p>
              }
            } @else {
              <div style="padding:24px"><span class="ci-skeleton" style="height:80px"></span></div>
            }
          </section>
        }

        <section class="hx-panel" aria-labelledby="act-h">
          <div class="ci-panel-head"><h2 id="act-h">Recent activity</h2></div>
          @if (activity(); as list) {
            @if (list.length) {
              <ul class="ci-tl">
                @for (a of list; track a.id) {
                  <li>
                    <span class="ci-tl-ic" [class]="actTone(a.action)"><ci-icon [name]="actIcon(a.action)" [size]="16" /></span>
                    <p><b>{{ label(a.action) }}</b>@if (a.actor) { · {{ a.actor.firstName }} {{ a.actor.lastName }} }<time>{{ a.createdAt | date: 'd MMM y, h:mm a' }}</time></p>
                  </li>
                }
              </ul>
            } @else {
              <p class="ov-empty">No activity yet.</p>
            }
          } @else {
            <div style="padding:24px"><span class="ci-skeleton" style="height:80px"></span></div>
          }
        </section>
      </div>
    </div>
  `,
})
export class CustomerOverviewPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly org = inject(OrganisationApi);
  private readonly billing = inject(BillingApi);
  private readonly domainsApi = inject(DomainsApi);
  private readonly support = inject(SupportApi);
  private readonly announcements = inject(AnnouncementsApi);
  protected readonly news = signal<CustomerAnnouncement[]>([]);

  protected readonly canServices = this.auth.can('services:read');
  protected readonly canBilling = this.auth.can('billing:read');
  protected readonly canSupport = this.auth.can('support:read');

  private readonly subs = signal<SubscriptionRow[] | null>(null);
  private readonly domains = signal<CustomerDomain[] | null>(null);
  protected readonly unpaid = signal<InvoiceRow[] | null>(null);
  protected readonly tickets = signal<TicketRow[] | null>(null);
  protected readonly activity = signal<ActivityItem[] | null>(null);
  protected readonly pendingPlan = signal<{ path: string; query: Record<string, string> } | null>(this.readPendingPlan());
  protected readonly fmt = money;
  protected readonly due = due;

  protected readonly greeting = computed(() => {
    const name = this.auth.me()?.user?.firstName;
    return name ? `Welcome, ${name}` : 'Welcome';
  });

  /** Services and domains together, as the design's "Your services" table. */
  protected readonly services = computed<ServiceRow[] | null>(() => {
    const subs = this.subs();
    const doms = this.domains();
    if (!subs || !doms) return null;
    const rows: ServiceRow[] = [];
    for (const s of subs) {
      if (s.status === 'CANCELLED' || s.status === 'EXPIRED') continue;
      const soon = s.status === 'ACTIVE' && s.currentPeriodEnd && daysTo(s.currentPeriodEnd) <= 30;
      rows.push({
        key: 's' + s.id,
        icon: 'layers',
        name: s.items[0]?.description ?? 'Service',
        sub: `${this.cycle(s.billingCycle)}${s.autoRenew && !s.cancelAtPeriodEnd ? ' · auto-renew on' : ' · ends at term end'}`,
        renews: s.currentPeriodEnd,
        pill: soon ? { cls: 'cf-badge-warning', label: 'Renews soon' } : SUB_PILL[s.status],
        link: '/services',
      });
    }
    for (const d of doms) {
      if (['CANCELLED', 'EXPIRED', 'TRANSFERRED_OUT'].includes(d.stage)) continue;
      const soon = d.stage === 'ACTIVE' && d.expiresAt && daysTo(d.expiresAt) <= 30;
      rows.push({
        key: 'd' + d.id,
        icon: 'globe',
        name: d.name,
        sub: `Domain · auto-renew ${d.autoRenew ? 'on' : 'off'}`,
        renews: d.expiresAt,
        pill: soon ? { cls: 'cf-badge-warning', label: 'Renews soon' } : (DOMAIN_PILL[d.stage] ?? { cls: 'cf-badge-neutral', label: d.status }),
        link: '/domains',
      });
    }
    return rows.sort((a, b) => (a.renews ?? '9999').localeCompare(b.renews ?? '9999'));
  });

  protected readonly activeCount = computed(() => this.services()?.filter((s) => s.pill.cls === 'cf-badge-success' || s.pill.label === 'Renews soon').length ?? 0);
  protected readonly activeHint = computed(() => {
    const rows = this.services();
    if (!rows) return 'Loading…';
    const d = rows.filter((r) => r.icon === 'globe').length;
    const s = rows.length - d;
    return rows.length ? `${s} ${s === 1 ? 'plan' : 'plans'} · ${d} ${d === 1 ? 'domain' : 'domains'}` : 'No services yet';
  });
  protected readonly nextRenewal = computed(() => {
    const now = new Date().toISOString();
    return this.services()?.find((r) => r.renews && r.renews >= now) ?? null;
  });
  protected readonly subline = computed(() => {
    const n = this.services()?.length;
    return n ? `Here’s what needs your attention across ${n} ${n === 1 ? 'service' : 'services'}.` : 'Your Ciril Info account at a glance.';
  });

  protected readonly overdue = computed(() => this.unpaid()?.find((i) => i.status === 'OVERDUE' || (i.dueAt && daysTo(i.dueAt) < 0)) ?? null);
  protected readonly totalDue = computed(() => {
    const list = this.unpaid() ?? [];
    const cur = list[0]?.currency ?? 'INR';
    // Invoices are in one currency per customer account; mixed currencies are listed one by one instead.
    if (list.some((i) => i.currency !== cur)) return 'see each invoice';
    return money(list.reduce((t, i) => t + due(i), 0), cur);
  });
  protected readonly unpaidHint = computed(() => {
    const list = this.unpaid();
    if (!list) return 'Loading…';
    if (!list.length) return 'All settled';
    const late = list.filter((i) => i.status === 'OVERDUE' || (i.dueAt && daysTo(i.dueAt) < 0)).length;
    return `${this.totalDue()} due${late ? ` · ${late} overdue` : ''}`;
  });

  protected readonly openTickets = computed(() => (this.tickets() ?? []).filter((t) => OPEN_TICKET.has(t.status)));
  protected readonly ticketHint = computed(() => {
    if (!this.tickets()) return 'Loading…';
    const waiting = this.openTickets().find((t) => t.status === 'AWAITING_CUSTOMER');
    if (waiting) return `#${waiting.ref} · awaiting your reply`;
    return this.openTickets().length ? 'We are working on them' : 'No open tickets';
  });

  async ngOnInit() {
    const jobs: Promise<unknown>[] = [
      this.org.activity().then((r) => this.activity.set(r.data.slice(0, 6)), () => this.activity.set([])),
      this.announcements.list(1, 3).then((r) => this.news.set(r.data), () => undefined),
    ];
    if (this.canServices) {
      jobs.push(this.billing.subscriptions().then((r) => this.subs.set(r.data), () => this.subs.set([])));
      jobs.push(this.domainsApi.list().then((r) => this.domains.set(r.data), () => this.domains.set([])));
    }
    if (this.canBilling) {
      jobs.push(
        Promise.all(UNPAID.map((s) => this.billing.invoices(1, s).then((r) => r.data)))
          .then((parts) => this.unpaid.set(parts.flat().sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''))))
          .catch(() => this.unpaid.set([])),
      );
    }
    if (this.canSupport) jobs.push(this.support.list().then((r) => this.tickets.set(r.data), () => this.tickets.set([])));
    await Promise.all(jobs);
  }

  protected overdueDays(i: InvoiceRow) {
    const d = i.dueAt ? -daysTo(i.dueAt) : 0;
    return d <= 0 ? 'now' : d === 1 ? '1 day' : `${d} days`;
  }

  protected duePill(i: InvoiceRow) {
    if (!i.dueAt) return { cls: 'cf-badge-warning', label: 'Due' };
    const d = daysTo(i.dueAt);
    if (i.status === 'OVERDUE' || d < 0) return { cls: 'cf-badge-danger', label: 'Overdue' };
    if (d === 0) return { cls: 'cf-badge-warning', label: 'Due today' };
    return { cls: d <= 7 ? 'cf-badge-warning' : 'cf-badge-info', label: `Due in ${d} ${d === 1 ? 'day' : 'days'}` };
  }

  protected label(action: string) {
    return activityLabel(action);
  }

  protected actIcon(action: string): IconName {
    if (action.startsWith('invoice') || action.startsWith('payment')) return 'receipt';
    if (action.startsWith('ticket')) return 'life-buoy';
    if (action.startsWith('domain')) return 'globe';
    if (action.startsWith('member')) return 'users';
    if (action.startsWith('auth') || action.startsWith('mfa')) return 'shield';
    return 'activity';
  }

  protected actTone(action: string) {
    if (action.startsWith('payment') || action.endsWith('paid')) return 'is-ok';
    if (action.startsWith('ticket')) return 'is-warn';
    return '';
  }

  private cycle(c: string) {
    return ({ MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', SEMI_ANNUAL: 'Every 6 months', YEARLY: 'Yearly', ANNUAL: 'Yearly', BIENNIAL: 'Every 2 years', TRIENNIAL: 'Every 3 years' } as Record<string, string>)[c] ?? c;
  }

  /** A plan or domain remembered at registration (same browser, within 30 days). Only same-portal order and domain links are accepted. */
  private readPendingPlan() {
    try {
      const raw = localStorage.getItem(PENDING_PLAN_KEY);
      if (!raw) return null;
      const { url, at } = JSON.parse(raw) as { url: string; at: number };
      if (Date.now() - at > 30 * 86_400_000) return null;
      const u = new URL(url, 'https://x.invalid');
      const domain = u.searchParams.get('register');
      if (u.pathname === this.auth.link('/domains') && domain && DOMAIN_NAME.test(domain)) return { path: u.pathname, query: { register: domain } as Record<string, string> };
      const plan = u.searchParams.get('plan');
      if (u.pathname !== this.auth.link('/order') || !plan) return null;
      return { path: u.pathname, query: { plan, cycle: u.searchParams.get('cycle') ?? 'yearly' } };
    } catch {
      return null;
    }
  }

  protected dismissPlan() {
    try { localStorage.removeItem(PENDING_PLAN_KEY); } catch { /* ignore */ }
    this.pendingPlan.set(null);
  }
}

const SUB_PILL: Record<SubscriptionRow['status'], { cls: string; label: string }> = {
  PENDING: { cls: 'cf-badge-warning', label: 'Awaiting payment' },
  ACTIVE: { cls: 'cf-badge-success', label: 'Active' },
  PAST_DUE: { cls: 'cf-badge-danger', label: 'Past due' },
  SUSPENDED: { cls: 'cf-badge-danger', label: 'Suspended' },
  CANCELLED: { cls: 'cf-badge-neutral', label: 'Cancelled' },
  EXPIRED: { cls: 'cf-badge-neutral', label: 'Expired' },
};

const DOMAIN_PILL: Partial<Record<CustomerDomain['stage'], { cls: string; label: string }>> = {
  ACTIVE: { cls: 'cf-badge-success', label: 'Active' },
  AWAITING_PAYMENT: { cls: 'cf-badge-warning', label: 'Awaiting payment' },
  TRANSFER_AWAITING_PAYMENT: { cls: 'cf-badge-warning', label: 'Awaiting payment' },
  REGISTERING: { cls: 'cf-badge-info', label: 'Registering' },
  TRANSFERRING: { cls: 'cf-badge-info', label: 'Transferring' },
  FAILED: { cls: 'cf-badge-danger', label: 'Failed' },
};
