import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { toApiError } from '../../core/api/api-error';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { money } from './billing.api';
import { ReferralsApi, type ReferralStatus, type ReferralSummary } from './referrals.api';

const STATUS: Record<ReferralStatus, { cls: string; label: string }> = {
  PENDING: { cls: 'cf-badge-info', label: 'Waiting for their first payment' },
  EARNED: { cls: 'cf-badge-success', label: 'Credit earned' },
  CANCELLED: { cls: 'cf-badge-neutral', label: 'Not eligible' },
};

/** The organisation's referral link, the credit it has earned, and who has signed up (by date, not by name). */
@Component({
  selector: 'ci-customer-referrals',
  imports: [DatePipe, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .stack { display: grid; gap: 24px; max-width: 860px; }
    .body { padding: 0 24px 20px; }
    .link { display: flex; gap: var(--space-3); flex-wrap: wrap; }
    .link input { flex: 1; min-width: 240px; }
    .empty { margin: 0; padding: 0 24px 24px; color: var(--color-text-secondary); }
    .num { text-align: right; white-space: nowrap; }
  `,
  template: `
    <ci-page-head title="Refer and earn" sub="Share your link. When someone signs up through it and pays, you get account credit." />
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
    @if (data(); as d) {
      <div class="stack">
        <section class="hx-panel">
          <div class="ci-panel-head"><h2>Your link</h2></div>
          <div class="body">
            <div class="link">
              <input class="cf-input" readonly [value]="d.link" aria-label="Your referral link" (focus)="$any($event.target).select()" />
              <button type="button" class="cf-btn cf-btn-primary" (click)="copy(d.link)"><ci-icon [name]="copied() ? 'check' : 'copy'" [size]="16" />{{ copied() ? 'Copied' : 'Copy link' }}</button>
            </div>
            <p class="cf-help">You earn {{ d.percent }}% of their first paid invoice (before tax), {{ d.waitDays }} days after they pay, if it has not been refunded. Credit comes off your next payments in the same currency. It cannot be withdrawn as money.</p>
          </div>
        </section>

        @if (d.credit.length) {
          <div class="hx-stats-grid">
            @for (c of d.credit; track c.currency) {
              <div class="hx-stat"><div class="hx-stat-top"><span class="hx-stat-label">Credit available ({{ c.currency }})</span></div><strong>{{ fmt(c.available, c.currency) }}</strong><span class="hx-stat-hint">{{ fmt(c.earned, c.currency) }} earned · {{ fmt(c.used, c.currency) }} used</span></div>
            }
          </div>
        }

        <section class="hx-panel">
          <div class="ci-panel-head"><h2>Sign-ups through your link</h2></div>
          @if (d.referrals.length) {
            <div class="cf-table-wrap">
              <table class="cf-table ci-table-flush">
                <thead><tr><th scope="col">Signed up</th><th scope="col">Status</th><th scope="col" class="num">Credit</th></tr></thead>
                <tbody>
                  @for (r of d.referrals; track $index) {
                    <tr><td>{{ r.createdAt | date: 'd MMM y' }}</td><td><span class="cf-badge" [class]="status[r.status].cls">{{ status[r.status].label }}</span></td><td class="num">{{ r.creditAmount && r.status === 'EARNED' ? fmt(r.creditAmount, r.currency!) : '—' }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <p class="empty">Nobody has signed up through your link yet.</p>
          }
        </section>
      </div>
    } @else if (!error()) {
      <span class="ci-skeleton" style="height:200px;max-width:860px"></span>
    }
  `,
})
export class CustomerReferralsPage implements OnInit {
  private readonly api = inject(ReferralsApi);
  protected readonly status = STATUS;
  protected readonly data = signal<ReferralSummary | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly copied = signal(false);
  protected readonly fmt = (amount: string, currency: string) => money(Number(amount), currency);

  async ngOnInit() {
    try {
      this.data.set(await this.api.summary());
    } catch (e) {
      this.error.set(toApiError(e).message);
    }
  }

  protected async copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      this.copied.set(true);
    } catch {
      this.error.set('Copying did not work. Select the link and copy it yourself.');
    }
  }
}
