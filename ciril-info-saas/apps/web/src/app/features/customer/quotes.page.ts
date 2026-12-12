import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { money } from './billing.api';
import { CUSTOMER_QUOTE_STATUS, type CustomerQuoteRow, EVERY, QuotesApi } from './quotes.api';

@Component({
  selector: 'ci-quotes',
  imports: [DatePipe, RouterLink, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    td small { display: block; color: var(--color-text-secondary); }
    td.amt { text-align: right; white-space: nowrap; }
    .pager { display: flex; gap: var(--space-3); align-items: center; justify-content: flex-end; margin-top: var(--space-4); }
  `,
  template: `
    <ci-page-head title="Quotes" sub="Proposals we have prepared for you. Accept one to receive its invoice, or tell us what to change." />
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Quote</th><th scope="col">Received</th><th scope="col">Valid until</th><th scope="col">Status</th><th scope="col" class="amt">Total</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (q of rows(); track q.id) {
            <tr>
              <td>{{ q.number }}<small>{{ q.title }}</small></td>
              <td>{{ q.sentAt | date: 'd MMM y' }}</td>
              <td>{{ q.validUntil | date: 'd MMM y' }}</td>
              <td><span class="cf-badge" [class]="'cf-badge ' + badge(q).cls">{{ badge(q).label }}</span></td>
              <td class="amt">{{ fmt(q.total, q.currency) }}@if (q.recurringTotal && q.billingCycle) { <small>then {{ fmt(q.recurringTotal, q.currency) }} {{ every[q.billingCycle] }}</small> }</td>
              <td><a class="cf-btn cf-btn-tertiary cf-btn-sm" [routerLink]="[auth.link('/quotes'), q.id]">{{ q.status === 'SENT' ? 'Review' : 'View' }}</a></td>
            </tr>
          } @empty {
            <tr><td colspan="6">@if (loading()) { <span class="ci-skeleton"></span> } @else { No quotes yet. When we send you one, it appears here. }</td></tr>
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
export class QuotesPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(QuotesApi);
  protected readonly fmt = money;
  protected readonly every = EVERY;
  protected readonly rows = signal<CustomerQuoteRow[]>([]);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  ngOnInit() {
    void this.go(1);
  }

  protected badge = (q: CustomerQuoteRow) => CUSTOMER_QUOTE_STATUS[q.status];

  protected async go(p: number) {
    this.loading.set(true);
    try {
      const r = await this.api.list(p);
      this.rows.set(r.data);
      this.page.set(r.meta.page);
      this.pageCount.set(r.meta.pageCount);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }
}
