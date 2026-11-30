import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../../../core/api/api-error';
import { AuthService } from '../../../core/auth/auth.service';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import { money } from '../../customer/billing.api';
import { AdminSalesApi, QUOTE_STATUS, type QuoteRow, type QuoteStatus, every } from '../admin-sales.api';
import { AdminPage } from '../shared/admin-page';

const TABS: { key: QuoteStatus | ''; label: string }[] = [
  { key: '', label: 'All' },
  ...(Object.keys(QUOTE_STATUS) as QuoteStatus[]).map((k) => ({ key: k, label: QUOTE_STATUS[k].label })),
];

@Component({
  selector: 'ci-admin-quotes',
  imports: [DatePipe, RouterLink, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .tabs { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .bar { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-bottom: var(--space-4); }
    .bar .search { flex: 1 1 240px; max-width: 360px; }
    td small { display: block; color: var(--color-text-secondary); }
    td.amt { text-align: right; white-space: nowrap; }
    .row-actions { text-align: right; white-space: nowrap; }
    .pager { display: flex; gap: var(--space-3); align-items: center; justify-content: flex-end; margin-top: var(--space-4); }
  `,
  template: `
    <ci-page-head title="Quotes" sub="Priced proposals for custom work. The customer accepts a quote in the client area, which issues the invoice; recurring lines then renew like any service.">
      @if (canWrite()) { <a class="cf-btn cf-btn-primary" [routerLink]="auth.link('/quotes/new')"><ci-icon name="plus" [size]="16" />New quote</a> }
    </ci-page-head>
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }

    <div class="tabs" role="group" aria-label="Filter by status">
      @for (s of tabs; track s.key) {
        <button type="button" class="cf-btn cf-btn-sm" [class.cf-btn-primary]="status() === s.key" [class.cf-btn-secondary]="status() !== s.key" [attr.aria-pressed]="status() === s.key" (click)="setStatus(s.key)">
          {{ s.label }}@if (s.key && counts()[s.key]; as n) { ({{ n }}) }
        </button>
      }
    </div>
    <div class="bar">
      <div class="search">
        <label for="qt-search" class="cx-sr">Search quotes</label>
        <input id="qt-search" class="cf-input" type="search" placeholder="Number, title or customer" [value]="search()" (input)="onSearch($any($event.target).value)" />
      </div>
    </div>

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Quote</th><th scope="col">Customer</th><th scope="col">Valid until</th><th scope="col">Status</th><th scope="col" class="amt">First invoice</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (q of rows(); track q.id) {
            <tr>
              <td>{{ q.number }}<small>{{ q.title }}</small></td>
              <td>{{ q.tenant.name }}</td>
              <td>{{ q.validUntil | date: 'd MMM y' }}</td>
              <td><span class="cf-badge" [class]="'cf-badge ' + badge(q.status).cls">{{ badge(q.status).label }}</span>@if (q.invoice) { <small>Invoice {{ q.invoice.number }}</small> }</td>
              <td class="amt">{{ fmt(q.total, q.currency) }}@if (q.recurringTotal) { <small>then {{ fmt(q.recurringTotal, q.currency) }} {{ every(q.billingCycle) }}</small> }</td>
              <td class="row-actions"><a class="cf-btn cf-btn-tertiary cf-btn-sm" [routerLink]="auth.link('/quotes/' + q.id)">{{ q.status === 'DRAFT' && canWrite() ? 'Edit' : 'View' }}</a></td>
            </tr>
          } @empty {
            <tr><td colspan="6">@if (loading()) { <span class="ci-skeleton"></span> } @else { No quotes here. }</td></tr>
          }
        </tbody>
      </table>
    </div>
    @if (pageCount() > 1) {
      <div class="pager">
        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="page() <= 1" (click)="go(page() - 1)">Previous</button>
        <span>Page {{ page() }} of {{ pageCount() }}</span>
        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="page() >= pageCount()" (click)="go(page() + 1)">Next</button>
      </div>
    }
  `,
})
export class AdminQuotesPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminSalesApi);
  protected readonly auth = inject(AuthService);
  protected readonly tabs = TABS;
  protected readonly fmt = money;
  protected readonly every = every;
  protected readonly canWrite = computed(() => this.auth.can('billing:write'));
  protected readonly rows = signal<QuoteRow[]>([]);
  protected readonly counts = signal<Partial<Record<QuoteStatus, number>>>({});
  protected readonly status = signal<QuoteStatus | ''>('');
  protected readonly search = signal('');
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly loading = signal(true);
  private timer?: ReturnType<typeof setTimeout>;

  ngOnInit() {
    return this.load();
  }

  protected badge = (s: QuoteStatus) => QUOTE_STATUS[s];
  protected setStatus(s: QuoteStatus | '') {
    this.status.set(s);
    this.page.set(1);
    return this.load();
  }
  protected onSearch(v: string) {
    this.search.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.page.set(1);
      void this.load();
    }, 300);
  }
  protected go(p: number) {
    this.page.set(p);
    return this.load();
  }

  private async load() {
    this.loading.set(true);
    try {
      const r = await this.api.quotes({ page: this.page(), status: this.status(), search: this.search() });
      this.rows.set(r.data);
      this.counts.set(r.counts);
      this.pageCount.set(r.meta.pageCount);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }
}
