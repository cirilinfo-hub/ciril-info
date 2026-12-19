import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toApiError } from '../../../core/api/api-error';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import { AdminFeedbackApi, type FeedbackFilters, type FeedbackItem, type FeedbackSummary } from '../admin-feedback.api';
import { AdminPage } from '../shared/admin-page';
import { CATEGORY_OPTIONS, averageText, categoryLabel, stars } from './feedback-view';

/** What customers sent from the client portal, newest first. */
@Component({
  selector: 'ci-admin-feedback',
  imports: [DatePipe, FormsModule, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .summary { display: flex; gap: var(--space-6); flex-wrap: wrap; margin-bottom: var(--space-4); }
    .summary div { display: grid; }
    .summary strong { font-size: 1.5rem; }
    .summary span { color: var(--color-text-secondary); font-size: 0.875rem; }
    .filters { display: flex; gap: var(--space-3); flex-wrap: wrap; align-items: end; margin-bottom: var(--space-4); }
    .stars { color: var(--amber, #b45309); letter-spacing: 1px; white-space: nowrap; }
    .msg { max-width: 460px; white-space: pre-line; overflow-wrap: anywhere; }
    .who small { display: block; color: var(--color-text-secondary); }
    .pager { display: flex; gap: var(--space-3); align-items: center; margin-top: var(--space-4); }
    tr.is-new td:first-child { box-shadow: inset 3px 0 0 var(--brand-600, #2563eb); }
  `,
  template: `
    <ci-page-head title="Feedback" sub="What customers send from the client portal. Customers cannot see each other’s feedback." />

    @if (error()) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    @if (summary(); as s) {
      <div class="summary" aria-label="Last 30 days">
        <div><strong>{{ average(s.last30Days.average) }}</strong><span>Average rating, last 30 days</span></div>
        <div><strong>{{ s.last30Days.count }}</strong><span>Received, last 30 days</span></div>
        <div><strong>{{ s.unread }}</strong><span>Not read yet</span></div>
      </div>
    }

    <div class="filters">
      <div class="cf-field">
        <label class="cf-label" for="fb-f-cat">Topic</label>
        <select id="fb-f-cat" class="cf-input" [ngModel]="category()" (ngModelChange)="category.set($event); reload()">
          <option value="">All topics</option>
          @for (c of categories; track c.key) { <option [value]="c.key">{{ c.label }}</option> }
        </select>
      </div>
      <div class="cf-field">
        <label class="cf-label" for="fb-f-rate">Rating</label>
        <select id="fb-f-rate" class="cf-input" [ngModel]="rating()" (ngModelChange)="rating.set($event); reload()">
          <option value="">Any rating</option>
          @for (n of [5, 4, 3, 2, 1]; track n) { <option [value]="n">{{ n }} {{ n === 1 ? 'star' : 'stars' }}</option> }
        </select>
      </div>
      <label class="cf-check"><input type="checkbox" [ngModel]="unreadOnly()" (ngModelChange)="unreadOnly.set($event); reload()" /><span>Not read yet only</span></label>
    </div>

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Rating</th><th scope="col">Topic</th><th scope="col">Feedback</th><th scope="col">From</th><th scope="col">Sent</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (f of rows(); track f.id) {
            <tr [class.is-new]="f.status === 'NEW'">
              <td><span class="stars" [attr.aria-label]="f.rating + ' out of 5'">{{ stars(f.rating) }}</span></td>
              <td>{{ label(f.category) }}</td>
              <td class="msg">{{ f.message }}@if (f.page) { <small class="cf-help"><br />Page: {{ f.page }}</small> }</td>
              <td class="who">{{ f.user.name || f.user.email }}<small>{{ f.tenant.name }}</small><small>{{ f.contactOk ? 'OK to contact' : 'Do not contact' }}</small></td>
              <td>{{ f.createdAt | date: 'd MMM y, h:mm a' }}</td>
              <td>@if (f.status === 'NEW') { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="read(f)" [disabled]="busy()">Mark as read</button> } @else { Read }</td>
            </tr>
          } @empty {
            <tr><td colspan="6">@if (loading()) { <span class="ci-skeleton"></span> } @else { No feedback yet. }</td></tr>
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
export class FeedbackPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminFeedbackApi);
  protected readonly stars = stars;
  protected readonly label = categoryLabel;
  protected readonly average = averageText;
  protected readonly categories = CATEGORY_OPTIONS;
  protected readonly rows = signal<FeedbackItem[]>([]);
  protected readonly summary = signal<FeedbackSummary | null>(null);
  protected readonly loading = signal(true);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly category = signal('');
  protected readonly rating = signal('');
  protected readonly unreadOnly = signal(false);

  ngOnInit() {
    return this.load();
  }

  private filters(): FeedbackFilters {
    return {
      ...(this.category() ? { category: this.category() } : {}),
      ...(this.rating() ? { rating: Number(this.rating()) } : {}),
      ...(this.unreadOnly() ? { status: 'NEW' as const } : {}),
    };
  }

  private async load() {
    try {
      const [r, s] = await Promise.all([this.api.list(this.filters(), this.page()), this.api.summary()]);
      this.rows.set(r.data);
      this.pageCount.set(r.meta.pageCount);
      this.summary.set(s);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected reload() {
    this.page.set(1);
    return this.load();
  }

  protected go(p: number) {
    this.page.set(p);
    return this.load();
  }

  protected async read(f: FeedbackItem) {
    await this.run(async () => { await this.api.markRead(f.id); });
    await this.load();
  }
}
