import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Dialog } from '../../design-system/dialogs/dialog';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { money } from './billing.api';
import { CUSTOMER_QUOTE_STATUS, type CustomerQuote, EVERY, QuotesApi } from './quotes.api';
import { Logo } from '../../design-system/brand/logo';

@Component({
  selector: 'ci-quote-detail',
  imports: [Logo, DatePipe, RouterLink, Dialog, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .card { border: 1px solid var(--color-border-subtle); max-width: 760px; margin-bottom: var(--space-5); display: grid; gap: var(--space-4); }
    .meta { display: flex; gap: var(--space-5); flex-wrap: wrap; font-size: 14px; }
    .meta span { color: var(--color-text-secondary); }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: left; color: var(--color-text-secondary); font-weight: 600; }
    th, td { padding: var(--space-2) 0; border-top: 1px solid var(--color-border-subtle); }
    thead th { border-top: 0; }
    td small { display: block; color: var(--color-text-secondary); }
    .r { text-align: right; white-space: nowrap; padding-left: var(--space-3); }
    .total td { font-weight: 700; font-size: 16px; }
    .notes { white-space: pre-wrap; background: var(--color-bg-page); border-radius: var(--radius-md, 12px); padding: var(--space-4); margin: 0; }
    .actions { display: flex; gap: var(--space-3); flex-wrap: wrap; }
    label.f { display: grid; gap: var(--space-1); font-size: 14px; font-weight: 600; }
  `,
  template: `
    <ci-page-head [title]="q()?.number ?? 'Quote'" crumb="Quote">
      <a class="cf-btn cf-btn-secondary" [routerLink]="auth.link('/quotes')">All quotes</a>
    </ci-page-head>
    @if (error() && !dialog(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }

    @if (q(); as q) {
      <section class="cf-card card" aria-labelledby="qt-h">
        <ci-logo style="--logo-h: 32px; justify-self: start; align-self: flex-start" />
        <h2 id="qt-h" style="margin:0">{{ q.title }}</h2>
        <div class="meta">
          <div><span>Status</span><br /><span class="cf-badge" [class]="'cf-badge ' + badge(q).cls">{{ badge(q).label }}</span></div>
          <div><span>Received</span><br />{{ q.sentAt | date: 'd MMM y' }}</div>
          <div><span>Valid until</span><br />{{ q.validUntil | date: 'd MMM y' }}</div>
        </div>

        <table>
          <thead><tr><th scope="col">Item</th><th scope="col" class="r">Qty</th><th scope="col" class="r">Price</th><th scope="col" class="r">{{ q.taxName ?? 'Tax' }}</th><th scope="col" class="r">Amount</th></tr></thead>
          <tbody>
            @for (l of q.totals.first.lines; track $index; let i = $index) {
              <tr>
                <td>{{ l.description }}@if (q.items[i]?.recurring && q.billingCycle) { <small>Billed {{ every[q.billingCycle] }}</small> }</td>
                <td class="r">{{ l.quantity }}</td>
                <td class="r">{{ fmt(l.unitPrice, q.currency) }}</td>
                <td class="r">{{ fmt(l.taxAmount, q.currency) }}</td>
                <td class="r">{{ fmt(l.lineTotal, q.currency) }}</td>
              </tr>
            }
            <tr class="total"><td colspan="4">First invoice</td><td class="r">{{ fmt(q.totals.first.total, q.currency) }}</td></tr>
          </tbody>
        </table>
        @if (q.totals.recurring && q.billingCycle) {
          <p class="cf-help" style="margin:0">After that, {{ fmt(q.totals.recurring.total, q.currency) }} {{ every[q.billingCycle] }} for the recurring items, invoiced before each period. You can cancel them from Services.</p>
        }
        @if (q.notes) { <p class="notes">{{ q.notes }}</p> }

        @if (q.status === 'SENT') {
          @if (auth.can('services:order')) {
            <div class="actions">
              <button type="button" class="cf-btn cf-btn-primary" (click)="dialog.set('accept')">Accept quote</button>
              <button type="button" class="cf-btn cf-btn-secondary" (click)="dialog.set('decline')">Decline</button>
            </div>
          } @else {
            <p class="cf-help" style="margin:0">Ask an owner or admin of your organisation to accept or decline this quote.</p>
          }
        }
        @if (q.invoice; as inv) {
          <div class="actions"><a class="cf-btn cf-btn-primary" [routerLink]="[auth.link('/invoices'), inv.id]">{{ inv.status === 'PAID' ? 'View invoice ' + inv.number : 'Pay invoice ' + inv.number }}</a></div>
        }
        @if (q.status === 'DECLINED' && q.declineReason) { <p class="cf-help" style="margin:0">You said: “{{ q.declineReason }}”</p> }
        @if (q.status === 'WITHDRAWN') { <p class="cf-help" style="margin:0">We withdrew this quote{{ q.declineReason ? ': ' + q.declineReason : '.' }}</p> }
      </section>
    } @else if (loading()) {
      <span class="ci-skeleton"></span>
    }

    @if (dialog(); as d) {
      <ci-dialog [heading]="d === 'accept' ? 'Accept this quote?' : 'Decline this quote?'"
        [description]="d === 'accept' ? 'We will issue the invoice for ' + fmt(q()!.totals.first.total, q()!.currency) + ', due in 7 days. Work starts once it is paid.' : 'Tell us what is not right and we can send a new one.'"
        [icon]="d === 'accept' ? 'check-circle' : 'info'" (closed)="dialog.set(null)">
        @if (error(); as e) {
          <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}@if (needsAddress()) { <a [routerLink]="auth.link('/organisation')"> Add it now.</a> }</span></div>
        }
        @if (d === 'decline') {
          <label class="f">What should change? (optional)<textarea class="cf-input" rows="3" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea></label>
        }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="dialog.set(null)">Cancel</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="d === 'accept' ? accept() : decline()">{{ busy() ? 'Working…' : d === 'accept' ? 'Accept and get invoice' : 'Decline quote' }}</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class QuoteDetailPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(QuotesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly fmt = money;
  protected readonly every = EVERY;
  protected readonly q = signal<CustomerQuote | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly errorCode = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly dialog = signal<'accept' | 'decline' | null>(null);
  protected readonly reason = signal('');
  protected readonly needsAddress = computed(() => this.errorCode() === 'NO_BILLING_ADDRESS' || this.errorCode() === 'NO_BILLING_PROFILE');

  async ngOnInit() {
    await this.load();
  }

  protected badge = (q: CustomerQuote) => CUSTOMER_QUOTE_STATUS[q.status];

  private async load() {
    try {
      this.q.set(await this.api.get(this.route.snapshot.paramMap.get('id')!));
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  private async act(fn: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(null);
    this.errorCode.set(null);
    try {
      await fn();
    } catch (e) {
      const err = toApiError(e);
      this.error.set(err.message);
      this.errorCode.set(err.code ?? null);
    } finally {
      this.busy.set(false);
    }
  }

  protected accept() {
    return this.act(async () => {
      const r = await this.api.accept(this.q()!.id);
      this.dialog.set(null);
      await this.router.navigate([this.auth.link('/invoices'), r.invoice.id]);
    });
  }

  protected decline() {
    return this.act(async () => {
      await this.api.decline(this.q()!.id, this.reason().trim() || null);
      this.dialog.set(null);
      this.notice.set('Thank you. We have let the team know.');
      await this.load();
    });
  }
}
