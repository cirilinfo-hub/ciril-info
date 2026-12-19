import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toApiError } from '../../../core/api/api-error';
import { Dialog } from '../../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../../design-system/forms/field';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import { AdminPromotionsApi, type Promotion } from '../admin-promotions.api';
import { AdminPage } from '../shared/admin-page';
import { type PromotionStatus, emptyForm, formFromPromotion, promotionStatus, toPayload } from './promotion-form';

const BADGE: Record<PromotionStatus, string> = { Live: 'cf-badge-success', Scheduled: 'cf-badge-neutral', Ended: 'cf-badge-warning', Off: 'cf-badge-neutral' };

/** Promotions for the public website: a pulsing banner above every page and a popup on the landing page. */
@Component({
  selector: 'ci-admin-promotions',
  imports: [DatePipe, ReactiveFormsModule, Dialog, Field, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    fieldset { border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-4); display: grid; gap: var(--space-4); margin: 0; }
    legend { padding: 0 var(--space-2); font-weight: 600; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-4); }
    @media (max-width: 640px) { .two { grid-template-columns: 1fr; } }
    .title small { display: block; color: var(--color-text-secondary); font-weight: 400; }
    .row-actions { text-align: right; white-space: nowrap; }
    .pager { display: flex; gap: var(--space-3); align-items: center; margin-top: var(--space-4); }
    .preview { display: grid; gap: var(--space-3); }
    .preview h3 { margin: 0; font-size: var(--text-sm, 0.875rem); color: var(--color-text-secondary); font-weight: 600; }
    .pop { border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-4); background: var(--color-surface, #fff); }
    .pop strong { display: block; }
    .pop p { margin: var(--space-2) 0 0; color: var(--color-text-secondary); }
  `,
  template: `
    <ci-page-head title="Promotions" sub="Offers shown on the public website: a banner above every page and a popup on the landing page. They stop by themselves on the end date.">
      <button type="button" class="cf-btn cf-btn-primary" (click)="open()"><ci-icon name="plus" [size]="16" />New promotion</button>
    </ci-page-head>

    @if (toast(); as t) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ t }}</span></div> }
    @if (error() && !editOpen()) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Promotion</th><th scope="col">Shown as</th><th scope="col">Status</th><th scope="col">Starts</th><th scope="col">Ends</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (p of rows(); track p.id) {
            <tr>
              <td class="title">{{ p.title }}<small>{{ p.bannerText ?? p.popupTitle }}</small></td>
              <td>{{ shownAs(p) }}</td>
              <td><span class="cf-badge" [class]="badge[status(p)]">{{ status(p) }}</span></td>
              <td>{{ p.startsAt | date: 'd MMM y, h:mm a' }}</td>
              <td>{{ p.endsAt ? (p.endsAt | date: 'd MMM y, h:mm a') : 'No end' }}</td>
              <td class="row-actions">
                <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="toggle(p)" [disabled]="busy()">{{ p.isActive ? 'Switch off' : 'Switch on' }}</button>
                <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="open(p)">Edit</button>
                <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="deleting.set(p)">Delete</button>
              </td>
            </tr>
          } @empty {
            <tr><td colspan="6">@if (loading()) { <span class="ci-skeleton"></span> } @else { No promotions yet. }</td></tr>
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

    @if (editOpen()) {
      <ci-dialog [heading]="editing() ? 'Edit promotion' : 'New promotion'" icon="tag" size="lg" [dismissable]="false" (closed)="editOpen.set(false)">
        <form id="pr-form" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Name (for you)" for="pr-t" [control]="form.controls.title" [required]="true" errorLabel="a name" hint="Only staff see this.">
            <input id="pr-t" class="cf-input" formControlName="title" maxlength="160" [attr.aria-describedby]="describedBy('pr-t', form.controls.title, true)" />
          </ci-field>

          <fieldset>
            <legend>Banner</legend>
            <label class="cf-check"><input type="checkbox" formControlName="showBanner" /><span>Show a banner above every public page</span></label>
            @if (form.controls.showBanner.value) {
              <ci-field label="Banner text" for="pr-bt" [control]="form.controls.bannerText" errorLabel="the banner text" hint="One short line.">
                <input id="pr-bt" class="cf-input" formControlName="bannerText" maxlength="255" [attr.aria-describedby]="describedBy('pr-bt', form.controls.bannerText, true)" />
              </ci-field>
            }
          </fieldset>

          <fieldset>
            <legend>Popup</legend>
            <label class="cf-check"><input type="checkbox" formControlName="showPopup" /><span>Show a popup on the landing page (once per visitor)</span></label>
            @if (form.controls.showPopup.value) {
              <ci-field label="Popup title" for="pr-pt" [control]="form.controls.popupTitle" errorLabel="the popup title">
                <input id="pr-pt" class="cf-input" formControlName="popupTitle" maxlength="160" [attr.aria-describedby]="describedBy('pr-pt', form.controls.popupTitle)" />
              </ci-field>
              <ci-field label="Popup message" for="pr-pb" [control]="form.controls.popupBody" errorLabel="the message" hint="Optional. Plain text.">
                <textarea id="pr-pb" class="cf-input" rows="3" formControlName="popupBody" maxlength="600" [attr.aria-describedby]="describedBy('pr-pb', form.controls.popupBody, true)"></textarea>
              </ci-field>
            }
          </fieldset>

          <fieldset>
            <legend>Button and coupon</legend>
            <div class="two">
              <ci-field label="Button text" for="pr-cl" [control]="form.controls.ctaLabel" errorLabel="the button text" hint="Optional, e.g. See plans.">
                <input id="pr-cl" class="cf-input" formControlName="ctaLabel" maxlength="60" [attr.aria-describedby]="describedBy('pr-cl', form.controls.ctaLabel, true)" />
              </ci-field>
              <ci-field label="Button opens" for="pr-cu" [control]="form.controls.ctaUrl" errorLabel="the page" hint="A page here, like /pricing, or an https:// address.">
                <input id="pr-cu" class="cf-input" formControlName="ctaUrl" maxlength="500" [attr.aria-describedby]="describedBy('pr-cu', form.controls.ctaUrl, true)" />
              </ci-field>
            </div>
            <ci-field label="Coupon code to show" for="pr-cc" [control]="form.controls.couponCode" errorLabel="a coupon code" hint="Optional. Must be an existing coupon; it is shown only while that coupon is usable.">
              <input id="pr-cc" class="cf-input" formControlName="couponCode" maxlength="64" [attr.aria-describedby]="describedBy('pr-cc', form.controls.couponCode, true)" />
            </ci-field>
          </fieldset>

          <div class="two">
            <ci-field label="Starts" for="pr-s" [control]="form.controls.startsAt" [required]="true" errorLabel="a start">
              <input id="pr-s" class="cf-input" type="datetime-local" formControlName="startsAt" [attr.aria-describedby]="describedBy('pr-s', form.controls.startsAt)" />
            </ci-field>
            <ci-field label="Ends" for="pr-e" [control]="form.controls.endsAt" hint="Leave empty to run until you switch it off.">
              <input id="pr-e" class="cf-input" type="datetime-local" formControlName="endsAt" [attr.aria-describedby]="describedBy('pr-e', form.controls.endsAt, true)" />
            </ci-field>
          </div>
          <label class="cf-check"><input type="checkbox" formControlName="isActive" /><span>Switched on</span></label>

          <div class="preview" aria-label="Preview">
            @if (form.controls.showBanner.value && form.controls.bannerText.value) {
              <h3>Banner preview</h3>
              <div class="ci-promo-banner"><span class="ci-promo-text">{{ form.controls.bannerText.value }}</span>@if (form.controls.ctaLabel.value) { <span class="ci-promo-cta">{{ form.controls.ctaLabel.value }}</span> }</div>
            }
            @if (form.controls.showPopup.value && form.controls.popupTitle.value) {
              <h3>Popup preview</h3>
              <div class="pop"><strong>{{ form.controls.popupTitle.value }}</strong>@if (form.controls.popupBody.value) { <p>{{ form.controls.popupBody.value }}</p> }</div>
            }
          </div>
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="editOpen.set(false)">Cancel</button>
          <button type="submit" form="pr-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (deleting(); as p) {
      <ci-dialog heading="Delete this promotion?" [description]="p.title" icon="warning" tone="danger" (closed)="deleting.set(null)">
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="deleting.set(null)">Cancel</button>
          <button type="button" class="cf-btn cf-btn-primary" (click)="remove(p)" [disabled]="busy()">Delete</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class PromotionsPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminPromotionsApi);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly describedBy = describedBy;
  protected readonly badge = BADGE;
  protected readonly rows = signal<Promotion[]>([]);
  protected readonly loading = signal(true);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly editOpen = signal(false);
  protected readonly editing = signal<Promotion | null>(null);
  protected readonly deleting = signal<Promotion | null>(null);
  protected readonly status = (p: Promotion) => promotionStatus(p, new Date());
  protected readonly shownAs = (p: Promotion) => [p.showBanner ? 'Banner' : '', p.showPopup ? 'Popup' : ''].filter(Boolean).join(' + ');

  protected readonly form = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(160)]],
    showBanner: [true],
    bannerText: ['', [Validators.maxLength(255)]],
    showPopup: [false],
    popupTitle: ['', [Validators.maxLength(160)]],
    popupBody: ['', [Validators.maxLength(600)]],
    ctaLabel: ['', [Validators.maxLength(60)]],
    ctaUrl: ['', [Validators.maxLength(500)]],
    couponCode: ['', [Validators.maxLength(64)]],
    startsAt: ['', [Validators.required]],
    endsAt: [''],
    isActive: [true],
  });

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

  protected open(p?: Promotion) {
    this.error.set(null);
    this.editing.set(p ?? null);
    this.form.reset(p ? formFromPromotion(p) : emptyForm(new Date()));
    this.editOpen.set(true);
  }

  protected async save() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const body = toPayload(this.form.getRawValue());
    const cur = this.editing();
    const ok = await this.run(async () => {
      if (cur) await this.api.update(cur.id, body);
      else await this.api.create(body);
    });
    if (ok) {
      this.editOpen.set(false);
      this.toast.set('Promotion saved.');
      await this.load();
    }
  }

  protected async toggle(p: Promotion) {
    if (await this.run(async () => { await this.api.update(p.id, { isActive: !p.isActive }); })) this.toast.set(p.isActive ? 'Promotion switched off.' : 'Promotion switched on.');
    await this.load();
  }

  protected async remove(p: Promotion) {
    const ok = await this.run(() => this.api.remove(p.id));
    this.deleting.set(null);
    if (ok) this.toast.set('Promotion deleted.');
    await this.load();
  }
}
