import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toApiError } from '../../core/api/api-error';
import { Dialog } from '../../design-system/dialogs/dialog';
import { FeedbackApi } from '../../features/customer/feedback.api';

export const CATEGORY_LABELS = [
  { key: 'PORTAL', label: 'Portal' },
  { key: 'HOSTING', label: 'Hosting' },
  { key: 'DOMAINS', label: 'Domains' },
  { key: 'BILLING', label: 'Billing' },
  { key: 'SUPPORT', label: 'Support' },
  { key: 'OTHER', label: 'Other' },
] as const;
export const MAX_MESSAGE = 2000;

/** "Give feedback": a rating, a topic and a message. Keeps what was typed if sending fails. */
@Component({
  selector: 'ci-feedback-dialog',
  imports: [FormsModule, Dialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: var(--space-2); }
    legend { font-weight: 600; padding: 0; margin-bottom: var(--space-2); }
    .stars { display: flex; gap: var(--space-2); flex-wrap: wrap; }
    .stars label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
    .count { color: var(--color-text-secondary); font-size: 0.875rem; text-align: right; }
  `,
  template: `
    <ci-dialog heading="Give feedback" [description]="sent() ? undefined : 'Tell us what is working and what is not.'" icon="star" size="md" [dismissable]="false" (closed)="closed.emit()">
      @if (sent()) {
        <p role="status">Thank you. Your feedback has reached our team.</p>
      } @else {
        <form id="fb-form" (ngSubmit)="send()" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><span>{{ e }}</span></div> }
          <fieldset>
            <legend>How would you rate your experience?</legend>
            <div class="stars">
              @for (n of [1, 2, 3, 4, 5]; track n) {
                <label><input type="radio" name="fb-rating" [value]="n" [ngModel]="rating()" (ngModelChange)="rating.set($event)" [ngModelOptions]="{ standalone: true }" /> {{ n }} {{ n === 1 ? 'star' : 'stars' }}</label>
              }
            </div>
          </fieldset>
          <div class="cf-field">
            <label class="cf-label" for="fb-cat">About</label>
            <select id="fb-cat" class="cf-input" name="category" [ngModel]="category()" (ngModelChange)="category.set($event)">
              @for (c of categories; track c.key) { <option [value]="c.key">{{ c.label }}</option> }
            </select>
          </div>
          <div class="cf-field">
            <label class="cf-label" for="fb-msg">Your feedback</label>
            <textarea id="fb-msg" class="cf-input" rows="5" name="message" [maxlength]="max" [ngModel]="message()" (ngModelChange)="message.set($event)"></textarea>
            <span class="count" aria-live="off">{{ max - message().length }} characters left</span>
          </div>
          <label class="cf-check"><input type="checkbox" name="contactOk" [ngModel]="contactOk()" (ngModelChange)="contactOk.set($event)" /><span>You may contact me about this</span></label>
        </form>
      }
      <ng-container actions>
        @if (sent()) {
          <button type="button" class="cf-btn cf-btn-primary" (click)="closed.emit()">Close</button>
        } @else {
          <button type="button" class="cf-btn cf-btn-secondary" (click)="closed.emit()">Cancel</button>
          <button type="submit" form="fb-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Sending…' : 'Send feedback' }}</button>
        }
      </ng-container>
    </ci-dialog>
  `,
})
export class FeedbackDialog {
  private readonly api = inject(FeedbackApi);
  /** The portal page the customer was on. */
  readonly page = input('/');
  readonly closed = output<void>();

  protected readonly categories = CATEGORY_LABELS;
  protected readonly max = MAX_MESSAGE;
  protected readonly rating = signal(0);
  protected readonly category = signal<string>('PORTAL');
  protected readonly message = signal('');
  protected readonly contactOk = signal(true);
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async send() {
    if (this.busy()) return;
    const message = this.message().trim();
    if (!this.rating()) return void this.error.set('Choose a rating from 1 to 5 stars.');
    if (!message) return void this.error.set('Write your feedback before sending.');
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.send({ rating: this.rating(), category: this.category(), message, page: this.page(), contactOk: this.contactOk() });
      this.sent.set(true);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }
}
