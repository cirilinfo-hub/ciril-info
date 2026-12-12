import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toApiError } from '../../../core/api/api-error';
import { AuthService } from '../../../core/auth/auth.service';
import { Dialog } from '../../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../../design-system/forms/field';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import { money } from '../../customer/billing.api';
import { type AdminReferral, AdminReferralsApi } from '../admin-referrals.api';
import { AdminPage } from '../shared/admin-page';

const BADGE = { PENDING: ['cf-badge-info', 'Waiting'], EARNED: ['cf-badge-success', 'Earned'], CANCELLED: ['cf-badge-neutral', 'Cancelled'] } as const;

/** Who referred whom, the credit it earned, and cancelling one that should not count. */
@Component({
  selector: 'ci-admin-referrals',
  imports: [DatePipe, ReactiveFormsModule, Dialog, Field, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    small { display: block; color: var(--color-text-secondary); }
    .num, .row-actions { text-align: right; white-space: nowrap; }
    .pager { display: flex; gap: var(--space-3); align-items: center; margin-top: var(--space-4); }
  `,
  template: `
    <ci-page-head title="Referrals" sub="Customers who signed up through another customer’s link. Credit is 10% of the first paid invoice before tax, given after 30 days." />
    @if (toast(); as t) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ t }}</span></div> }
    @if (error() && !cancelling()) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Referrer</th><th scope="col">New customer</th><th scope="col">Signed up</th><th scope="col">Status</th><th scope="col" class="num">Credit</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr>
              <td>{{ r.referrer.name }}</td>
              <td>{{ r.referred.name }}</td>
              <td>{{ r.createdAt | date: 'd MMM y' }}</td>
              <td><span class="cf-badge" [class]="badge[r.status][0]">{{ badge[r.status][1] }}</span>@if (r.cancelReason) { <small>{{ r.cancelReason }}</small> }</td>
              <td class="num">{{ r.creditAmount ? fmt(r.creditAmount, r.currency!) : '—' }}</td>
              <td class="row-actions">@if (canWrite() && r.status !== 'CANCELLED') { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="ask(r)">Cancel</button> }</td>
            </tr>
          } @empty {
            <tr><td colspan="6">@if (loading()) { <span class="ci-skeleton"></span> } @else { No referrals yet. }</td></tr>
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

    @if (cancelling(); as r) {
      <ci-dialog heading="Cancel this referral?" [description]="r.referrer.name + ' referred ' + r.referred.name" icon="warning" tone="danger" (closed)="cancelling.set(null)">
        <form id="rf-form" [formGroup]="form" (ngSubmit)="cancel(r)" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Reason" for="rf-r" [control]="form.controls.reason" [required]="true" errorLabel="a reason" hint="Kept in the audit log. Any unused credit from it is removed.">
            <input id="rf-r" class="cf-input" formControlName="reason" maxlength="255" [attr.aria-describedby]="describedBy('rf-r', form.controls.reason, true)" />
          </ci-field>
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="cancelling.set(null)">Keep it</button>
          <button type="submit" form="rf-form" class="cf-btn cf-btn-primary" [disabled]="busy()">Cancel referral</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class AdminReferralsPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminReferralsApi);
  private readonly auth = inject(AuthService);
  protected readonly describedBy = describedBy;
  protected readonly badge = BADGE;
  protected readonly fmt = (amount: string, currency: string) => money(Number(amount), currency);
  protected readonly canWrite = computed(() => this.auth.can('billing:write'));
  protected readonly rows = signal<AdminReferral[]>([]);
  protected readonly loading = signal(true);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly cancelling = signal<AdminReferral | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ reason: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(255)]] });

  ngOnInit() {
    return this.load();
  }

  private async load() {
    try {
      const r = await this.api.list(this.page());
      this.rows.set(r.data);
      this.pageCount.set(r.meta.pageCount);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected go(p: number) {
    this.page.set(p);
    return this.load();
  }

  protected ask(r: AdminReferral) {
    this.error.set(null);
    this.form.reset();
    this.cancelling.set(r);
  }

  protected async cancel(r: AdminReferral) {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const ok = await this.run(async () => { await this.api.cancel(r.id, this.form.getRawValue().reason); });
    if (ok) {
      this.cancelling.set(null);
      this.toast.set('Referral cancelled.');
      await this.load();
    }
  }
}
