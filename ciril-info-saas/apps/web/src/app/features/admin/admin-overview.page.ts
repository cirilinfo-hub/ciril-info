import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { type DashboardSummary, AdminOpsApi } from './admin-ops.api';
import { type AdminInvoiceRow, type BillingSummary, AdminBillingApi } from './admin-billing.api';
import { type AdminRegistration, AdminDomainsApi } from './admin-domains.api';
import { money } from '../customer/billing.api';
import { activityLabel } from '../customer/organisation.api';
import type { IconName } from '../../design-system/icon/icon-paths';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Admin landing page: real counts from the database, limited to what the signed-in role may see.
 */
@Component({
  selector: 'ci-admin-overview',
  imports: [DatePipe, Icon, PageHead, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .stats { margin-bottom: var(--space-6); }
    .ad-grid { display: grid; gap: 20px; grid-template-columns: minmax(0, 1fr); align-items: start; }
    @media (min-width: 900px) { .ad-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (min-width: 1280px) { .ad-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    .ad-num { text-align: right; white-space: nowrap; }
    .ad-days { color: var(--error-700); font-weight: 600; }
    .ad-who { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .ad-av { display: inline-grid; place-items: center; flex: none; width: 36px; height: 36px; border-radius: 50%; background: var(--violet-50); color: var(--violet-700); font: 700 13px/1 var(--font-sans); }
    .ad-who span { display: grid; min-width: 0; }
    .ad-who b { font: 600 14px/20px var(--font-sans); color: var(--ink-900); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ad-time { font: 400 12px/16px var(--font-sans); color: var(--ink-600); white-space: nowrap; }
    .ad-empty { margin: 0; padding: 24px; color: var(--ink-600); font-size: 14px; }
    .note { color: var(--ink-600); max-width: 720px; margin: var(--space-6) 0 0; font-size: 13px; }
  `,
  template: `
    <ci-page-head crumb="Dashboard" [title]="'Welcome, ' + (me()?.user?.firstName ?? '')" [sub]="today + ' · Signed in as ' + (me()?.platform?.role?.name ?? '') + '.'" />
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }

    @if (data(); as d) {
      <section class="hx-stats-grid stats ci-kpis" aria-label="Key figures">
        @if (bill(); as b) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/invoices')">
            <div class="hx-stat-top"><span class="hx-stat-label">Paid, last 30 days</span><span class="hx-stat-ic is-success"><ci-icon name="file" /></span></div>
            <strong>{{ fmt(b.paidLast30Days.total) }}</strong>
            <span class="hx-stat-hint">{{ plural(b.paidLast30Days.count, 'paid invoice') }}{{ b.includesTestPayments ? ' · includes test-mode payments' : '' }}</span>
          </a>
          <a class="hx-stat is-link" [routerLink]="auth.link('/invoices')" [queryParams]="{}">
            <div class="hx-stat-top"><span class="hx-stat-label">Unpaid invoices</span><span class="hx-stat-ic is-warning"><ci-icon name="warning" /></span></div>
            <strong>{{ fmt(b.outstanding.total) }}</strong>
            <span class="hx-stat-hint">{{ plural(b.outstanding.count, 'invoice') }} waiting for payment</span>
          </a>
          <a class="hx-stat is-link" [routerLink]="auth.link('/subscriptions')">
            <div class="hx-stat-top"><span class="hx-stat-label">Active subscriptions</span><span class="hx-stat-ic"><ci-icon name="layers" /></span></div>
            <strong>{{ b.activeSubscriptions }}</strong>
            <span class="hx-stat-hint">{{ b.pendingSubscriptions }} awaiting payment</span>
          </a>
          @if (b.openDisputes) {
            <a class="hx-stat is-link" [routerLink]="auth.link('/chargebacks')" data-testid="open-chargebacks">
              <div class="hx-stat-top"><span class="hx-stat-label">Open chargebacks</span><span class="hx-stat-ic is-error"><ci-icon name="shield" /></span></div>
              <strong>{{ b.openDisputes }}</strong>
              <span class="hx-stat-hint">Answer them in the payment provider's dashboard</span>
            </a>
          }
        }
        @if (d.enquiries?.followUpsDue) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/inquiries')" [queryParams]="{ due: 'true' }">
            <div class="hx-stat-top"><span class="hx-stat-label">Follow-ups due</span><span class="hx-stat-ic is-coral"><ci-icon name="clock" /></span></div>
            <strong>{{ d.enquiries!.followUpsDue }}</strong>
            <span class="hx-stat-hint">{{ d.enquiries!.myFollowUpsDue }} of them assigned to you</span>
          </a>
        }
        @if (d.quotes; as qt) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/quotes')">
            <div class="hx-stat-top"><span class="hx-stat-label">Open quotes</span><span class="hx-stat-ic"><ci-icon name="tag" /></span></div>
            <strong>{{ qt.awaitingAnswer }}</strong>
            <span class="hx-stat-hint">waiting for the customer · {{ qt.awaitingPayment }} accepted, not yet paid</span>
          </a>
        }
        @if (d.tickets; as t) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/support')">
            <div class="hx-stat-top"><span class="hx-stat-label">Open tickets</span><span class="hx-stat-ic is-info"><ci-icon name="life-buoy" /></span></div>
            <strong>{{ t.open }}</strong>
            <span class="hx-stat-hint">{{ t.unassigned }} not yet assigned</span>
          </a>
        }
        @if (d.hosting; as h) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/hosting')">
            <div class="hx-stat-top"><span class="hx-stat-label">Hosting tasks</span><span class="hx-stat-ic"><ci-icon name="globe" /></span></div>
            <strong>{{ h.waiting }}</strong>
            <span class="hx-stat-hint">{{ h.waiting === 1 ? 'task' : 'tasks' }} waiting for staff{{ h.failed ? ' · ' + h.failed + ' failed' : '' }}</span>
          </a>
        }
        @if (d.domains; as dm) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/domains')">
            <div class="hx-stat-top"><span class="hx-stat-label">Domain registrations</span><span class="hx-stat-ic"><ci-icon name="link" /></span></div>
            <strong>{{ dm.waiting }}</strong>
            <span class="hx-stat-hint">{{ dm.waiting === 1 ? 'paid order' : 'paid orders' }} waiting to be registered</span>
          </a>
        }
        @if (d.customers; as c) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/customers')">
            <div class="hx-stat-top"><span class="hx-stat-label">Customers</span><span class="hx-stat-ic"><ci-icon name="building" /></span></div>
            <strong>{{ c.total }}</strong>
            <span class="hx-stat-hint">{{ c.active }} active{{ c.suspended ? ', ' + c.suspended + ' suspended' : '' }} · {{ c.newLast30Days }} new in 30 days</span>
          </a>
        }
        @if (d.enquiries; as q) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/inquiries')">
            <div class="hx-stat-top"><span class="hx-stat-label">New enquiries</span><span class="hx-stat-ic"><ci-icon name="inbox" /></span></div>
            <strong>{{ q.new }}</strong>
            <span class="hx-stat-hint">{{ plural(q.last7Days, 'enquiry', 'enquiries') }} in the last 7 days</span>
          </a>
        }
        @if (d.content; as w) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/products')">
            <div class="hx-stat-top"><span class="hx-stat-label">Plans on the website</span><span class="hx-stat-ic"><ci-icon name="tag" /></span></div>
            <strong>{{ w.plans }}</strong>
            <span class="hx-stat-hint">{{ plural(w.products, 'product') }} published{{ w.draftPlans ? ' · ' + plural(w.draftPlans, 'draft plan') : '' }}</span>
          </a>
          <a class="hx-stat is-link" [routerLink]="auth.link('/projects')">
            <div class="hx-stat-top"><span class="hx-stat-label">Website content</span><span class="hx-stat-ic"><ci-icon name="layers" /></span></div>
            <strong>{{ w.projects + w.testimonials + w.faqs }}</strong>
            <span class="hx-stat-hint">{{ plural(w.projects, 'project') }}, {{ plural(w.testimonials, 'testimonial') }}, {{ plural(w.faqs, 'FAQ') }}</span>
          </a>
        }
        @if (d.staff; as s) {
          <a class="hx-stat is-link" [routerLink]="auth.link('/staff')">
            <div class="hx-stat-top"><span class="hx-stat-label">Active staff</span><span class="hx-stat-ic"><ci-icon name="users" /></span></div>
            <strong>{{ s.active }}</strong>
            <span class="hx-stat-hint">People who can sign in to this portal</span>
          </a>
        }
      </section>

      <div class="ad-grid">
        @if (overdue(); as list) {
          <section class="hx-panel" aria-labelledby="od-h">
            <div class="ci-panel-head"><h2 id="od-h">Overdue invoices</h2><a [routerLink]="auth.link('/invoices')">View all</a></div>
            @if (list.length) {
              <div class="cf-table-wrap ci-table-wrap-flush">
                <table class="cf-table ci-table-flush">
                  <thead><tr><th scope="col">Customer</th><th scope="col" class="ad-num">Balance</th><th scope="col" class="ad-num">Days</th></tr></thead>
                  <tbody>
                    @for (i of list; track i.id) {
                      <tr>
                        <td><a class="ci-svc" [routerLink]="auth.link('/invoices')" [queryParams]="{ open: i.id }"><span><b>{{ i.tenant.name }}</b><small>{{ i.number }}</small></span></a></td>
                        <td class="ad-num">{{ fmtIn(balance(i), i.currency) }}</td>
                        <td class="ad-num ad-days">{{ daysLate(i) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else { <p class="ad-empty">No overdue invoices.</p> }
          </section>
        }
        @if (expiring(); as list) {
          <section class="hx-panel" aria-labelledby="ex-h">
            <div class="ci-panel-head"><h2 id="ex-h">Expiring domains</h2><a [routerLink]="auth.link('/domains')">View all</a></div>
            @if (list.length) {
              <div class="cf-table-wrap ci-table-wrap-flush">
                <table class="cf-table ci-table-flush">
                  <thead><tr><th scope="col">Domain</th><th scope="col" class="ad-num">Expires</th></tr></thead>
                  <tbody>
                    @for (r of list; track r.id) {
                      <tr>
                        <td><span class="ci-svc"><span><b>{{ r.name }}</b><small>{{ r.tenant.name }}</small></span></span></td>
                        <td class="ad-num">{{ r.expiresAt | date: 'd MMM y' }}<small class="ci-sub">{{ daysLeft(r) }}</small></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else { <p class="ad-empty">No active domains yet.</p> }
          </section>
        }
        @if (d.recentActivity; as list) {
          <section class="hx-panel" aria-labelledby="ra-h">
            <div class="ci-panel-head"><h2 id="ra-h">Recent activity</h2><a [routerLink]="auth.link('/audit')">Audit log</a></div>
            @if (list.length) {
              <ul class="ci-tl">
                @for (a of list; track a.id) {
                  <li>
                    <span class="ci-tl-ic" [class]="actTone(a.action)"><ci-icon [name]="actIcon(a.action)" [size]="16" /></span>
                    <p><b>{{ label(a.action) }}</b> · {{ a.actor ? a.actor.firstName + ' ' + a.actor.lastName : 'System' }}<time [attr.datetime]="a.createdAt">{{ a.createdAt | date: 'd MMM y, h:mm a' }}</time></p>
                  </li>
                }
              </ul>
            } @else { <p class="ad-empty">Nothing recorded yet.</p> }
          </section>
        }
        @if (d.recentEnquiries; as list) {
          <section class="hx-panel" aria-labelledby="re-h">
            <div class="ci-panel-head"><h2 id="re-h">Latest enquiries</h2><a [routerLink]="auth.link('/inquiries')">View all</a></div>
            @if (list.length) {
              <ul class="ci-rows">
                @for (q of list; track q.id) {
                  <li>
                    <span class="ad-who">
                      <span class="ad-av" aria-hidden="true">{{ initials(q.name) }}</span>
                      <span><b>{{ q.name }}</b><small>{{ q.service ?? q.email }}</small></span>
                    </span>
                    <time class="ad-time" [attr.datetime]="q.createdAt">{{ q.createdAt | date: 'd MMM, h:mm a' }}</time>
                  </li>
                }
              </ul>
            } @else { <p class="ad-empty">No enquiries yet. Messages from the website contact form appear here.</p> }
          </section>
        }
      </div>
      <p class="note">Figures come straight from the database. Payments are in test mode until a real payment gateway is connected, so money shown here is not real revenue yet.</p>
    } @else if (!error()) {
      <span class="ci-skeleton"></span>
    }
  `,
})
export class AdminOverviewPage implements OnInit {
  private readonly api = inject(AdminOpsApi);
  private readonly billing = inject(AdminBillingApi);
  protected readonly auth = inject(AuthService);
  protected readonly me = computed(() => this.auth.me());
  protected readonly data = signal<DashboardSummary | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly bill = signal<BillingSummary | null>(null);
  protected readonly overdue = signal<AdminInvoiceRow[] | null>(null);
  protected readonly expiring = signal<AdminRegistration[] | null>(null);
  private readonly domainsApi = inject(AdminDomainsApi);
  protected readonly plural = plural;
  protected readonly fmt = (v: string) => money(v);
  protected readonly label = activityLabel;
  protected readonly fmtIn = (v: string, c: string) => money(v, c);
  protected balance(i: AdminInvoiceRow) {
    return (Number(i.total) - Number(i.amountPaid)).toFixed(2);
  }
  protected daysLate(i: AdminInvoiceRow) {
    return i.dueAt ? Math.max(0, Math.floor((Date.now() - new Date(i.dueAt).getTime()) / 86_400_000)) : '—';
  }
  protected daysLeft(r: AdminRegistration) {
    if (!r.expiresAt) return '';
    const d = Math.ceil((new Date(r.expiresAt).getTime() - Date.now()) / 86_400_000);
    return d < 0 ? 'expired' : d === 0 ? 'today' : d === 1 ? 'in 1 day' : `in ${d} days`;
  }
  protected readonly today = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());

  protected initials(name: string) {
    return name.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  }

  protected actIcon(action: string): IconName {
    if (action.startsWith('invoice') || action.startsWith('payment')) return 'receipt';
    if (action.startsWith('ticket')) return 'life-buoy';
    if (action.startsWith('domain')) return 'globe';
    if (action.startsWith('staff') || action.startsWith('member')) return 'users';
    if (action.startsWith('auth') || action.startsWith('mfa')) return 'shield';
    return 'activity';
  }

  protected actTone(action: string) {
    if (action.startsWith('payment') || action.endsWith('paid')) return 'is-ok';
    if (action.includes('void') || action.includes('refund') || action.includes('suspend')) return 'is-err';
    if (action.startsWith('ticket')) return 'is-warn';
    return '';
  }

  async ngOnInit() {
    try {
      this.data.set(await this.api.dashboard());
      // Money is shown only to roles that may read billing; the API refuses everyone else.
      if (this.auth.can('billing:read')) {
        this.bill.set(await this.billing.summary().catch(() => null));
        void this.billing.overdue().then((r) => this.overdue.set(r.data), () => undefined);
      }
      if (this.auth.can('domains:read')) void this.domainsApi.expiring().then((r) => this.expiring.set(r.data), () => undefined);
    } catch (e) {
      this.error.set(toApiError(e).message);
    }
  }
}
