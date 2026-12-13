import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Dialog } from '../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../design-system/forms/field';
import { Icon } from '../../design-system/icon/icon';
import { HostingApi, type PanelEmail, type PanelMailbox, type PanelSecret } from './hosting.api';
import { OwnPasswordField, PasswordDialog, ownPasswordControl } from './own-password';

const LOGIN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const QUOTAS = [512, 1024, 2048, 5120, 10_240];

/** Split a box of comma- or line-separated entries into a clean list. */
function listOf(text: string): string[] {
  return text.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
}

/** Email accounts at the hosting account's domain, with webmail and the DNS records mail needs. */
@Component({
  selector: 'ci-hosting-email',
  imports: [DecimalPipe, ReactiveFormsModule, Dialog, Field, Icon, OwnPasswordField, PasswordDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    section { margin-bottom: var(--space-5); }
    h2 { margin: 0 0 var(--space-3); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .muted { color: var(--color-text-secondary); font-size: 14px; margin: 0; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; overflow-wrap: anywhere; }
    td small { display: block; color: var(--color-text-secondary); }
    .row-actions { text-align: right; white-space: nowrap; }
    .row-actions > * + * { margin-left: var(--space-2); }
    .secret { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-4); margin: 0; }
    .secret dt { color: var(--color-text-secondary); }
    .secret dd { margin: 0; word-break: break-all; }
    .at { display: flex; align-items: center; gap: var(--space-2); }
    .at code { color: var(--color-text-secondary); white-space: nowrap; }
    td.value { max-width: 420px; }
  `,
  template: `
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }
    @if (error() && !creating() && !editing() && !removing() && !resetting(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }
    @if (!data() && loading()) { <div class="cf-card"><span class="ci-skeleton"></span></div> }

    @if (data(); as d) {
      @if (!d.enabled) {
        <div class="cf-card">
          <h2 class="ts-heading-5">Email for {{ d.domain }}</h2>
          <p class="muted">Email is not switched on for this domain yet. Switch it on to make addresses such as hello&#64;{{ d.domain }}.</p>
          @if (canManage()) { <p style="margin-top: var(--space-3)"><button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="enable()">{{ busy() ? 'Switching on…' : 'Switch on email' }}</button></p> }
        </div>
      } @else {
        <section aria-labelledby="mb-h">
          <div class="head">
            <h2 id="mb-h" class="ts-heading-5">Email accounts</h2>
            <span>
              <a class="cf-btn cf-btn-secondary" [href]="webmail()" target="_blank" rel="noopener noreferrer"><ci-icon name="mail" [size]="16" />Webmail</a>
              @if (canManage()) { <button type="button" class="cf-btn cf-btn-primary" style="margin-left: var(--space-2)" (click)="openCreate()"><ci-icon name="plus" [size]="16" />New email account</button> }
            </span>
          </div>
          <div class="cf-table-wrap">
            <table class="cf-table">
              <thead><tr><th scope="col">Address</th><th scope="col">Space</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
              <tbody>
                @for (b of d.mailboxes; track b.id) {
                  <tr>
                    <td>
                      <code>{{ b.address }}</code>@if (b.busy) { <span class="cf-badge cf-badge-info">Working…</span> }
                      @if (b.aliases.length) { <small>Also receives: {{ aliasList(b, d.domain) }}</small> }
                      @if (b.forwards.length) { <small>Forwards a copy to: {{ b.forwards.join(', ') }}</small> }
                    </td>
                    <td>{{ b.usedMb | number: '1.0-1' }} MB of {{ b.quotaMb >= 1024 ? (b.quotaMb / 1024 | number: '1.0-1') + ' GB' : b.quotaMb + ' MB' }}</td>
                    <td class="row-actions">
                      @if (canManage()) {
                        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy()" (click)="openEdit(b)">Settings</button>
                        <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="openReset(b)" [attr.aria-label]="'New password for ' + b.address">New password</button>
                        <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="removing.set(b)" [attr.aria-label]="'Delete ' + b.address">Delete</button>
                      }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="3">No email accounts yet.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <p class="muted" style="margin-top: var(--space-2)">In an email app use incoming IMAP (port 993) and outgoing SMTP (port 465), with the server <code>mail.{{ d.domain }}</code>, the full address as user name, and its password.</p>
        </section>

        @if (d.records.length) {
          <section aria-labelledby="dns-h">
            <h2 id="dns-h" class="ts-heading-5">DNS records for email</h2>
            <p class="muted" style="margin-bottom: var(--space-3)">Email reaches these accounts once {{ d.domain }} has these records. If your domain's DNS is somewhere else, add them there.</p>
            <div class="cf-table-wrap">
              <table class="cf-table">
                <thead><tr><th scope="col">Type</th><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
                <tbody>
                  @for (r of d.records; track r.type + r.name + r.value) {
                    <tr><td>{{ r.type }}</td><td><code>{{ r.name }}</code></td><td class="value"><code>{{ r.priority !== undefined ? r.priority + ' ' : '' }}{{ r.value }}</code></td></tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
        }
      }
    }

    @if (creating()) {
      <ci-dialog heading="New email account" description="An address at your domain, with a password." icon="mail" size="md" [dismissable]="false" (closed)="creating.set(false)">
        <form id="mb-form" [formGroup]="createForm" (ngSubmit)="create()" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Address" for="mb-login" [control]="createForm.controls.login" [required]="true" errorLabel="letters, digits, dots, hyphens or underscores" hint="The part before the @, for example hello or sales.">
            <div class="at"><input id="mb-login" class="cf-input" autocomplete="off" spellcheck="false" maxlength="64" formControlName="login" [attr.aria-describedby]="describedBy('mb-login', createForm.controls.login, true)" /><code>&#64;{{ data()?.domain }}</code></div>
          </ci-field>
          <ci-field label="Space" for="mb-quota" [control]="createForm.controls.quotaMb">
            <select id="mb-quota" class="cf-input" formControlName="quotaMb">
              @for (q of quotas; track q) { <option [value]="q">{{ q >= 1024 ? q / 1024 + ' GB' : q + ' MB' }}</option> }
            </select>
          </ci-field>
          <ci-own-password inputId="mb-password" [control]="createForm.controls.password" />
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="creating.set(false)">Cancel</button>
          <button type="submit" form="mb-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Creating…' : 'Create email account' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (editing(); as b) {
      <ci-dialog [heading]="b.address" description="Space, other addresses that deliver here, and forwarding." icon="settings" size="md" [dismissable]="false" (closed)="editing.set(null)">
        <form id="mbe-form" [formGroup]="editForm" (ngSubmit)="save(b)" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Space" for="mbe-quota" [control]="editForm.controls.quotaMb">
            <select id="mbe-quota" class="cf-input" formControlName="quotaMb">
              @for (q of quotasWith(b.quotaMb); track q) { <option [value]="q">{{ q >= 1024 ? q / 1024 + ' GB' : q + ' MB' }}</option> }
            </select>
          </ci-field>
          <ci-field label="Also receive mail for" for="mbe-aliases" [control]="editForm.controls.aliases" hint="Other names before the @, separated by commas. For example: info, sales">
            <input id="mbe-aliases" class="cf-input" autocomplete="off" spellcheck="false" formControlName="aliases" />
          </ci-field>
          <ci-field label="Forward a copy to" for="mbe-forwards" [control]="editForm.controls.forwards" hint="Full email addresses, separated by commas. Mail is still kept in this account.">
            <input id="mbe-forwards" class="cf-input" autocomplete="off" spellcheck="false" formControlName="forwards" />
          </ci-field>
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="editing.set(null)">Cancel</button>
          <button type="submit" form="mbe-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (resetting(); as b) {
      <ci-password-dialog heading="New password" [description]="b.address + '. The current password stops working.'" [busy]="busy()" [error]="error()" (save)="resetPassword(b, $event)" (closed)="resetting.set(null)" />
    }

    @if (removing(); as b) {
      <ci-dialog heading="Delete this email account?" [description]="b.address + ' and all the mail in it is deleted. This cannot be undone.'" icon="warning" tone="danger" [dismissable]="false" (closed)="removing.set(null)">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="removing.set(null)">Keep it</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="remove(b)">{{ busy() ? 'Deleting…' : 'Delete email account' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (secret(); as s) {
      <ci-dialog heading="Save this password" description="It is shown only this once. You can make a new one here at any time." icon="key" size="md" (closed)="secret.set(null)">
        <dl class="secret">
          <dt>Address</dt><dd><code>{{ s.login }}</code></dd>
          <dt>Password</dt><dd><code>{{ s.password }}</code></dd>
        </dl>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="copy(s.password)"><ci-icon name="copy" [size]="16" />{{ copied() ? 'Copied' : 'Copy password' }}</button>
          <button type="button" class="cf-btn cf-btn-primary" (click)="secret.set(null)">Done</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class HostingEmail implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  protected readonly describedBy = describedBy;
  readonly accountId = input.required<string>();
  readonly webmail = input.required<string>();
  protected readonly quotas = QUOTAS;
  protected readonly data = signal<PanelEmail | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly creating = signal(false);
  protected readonly editing = signal<PanelMailbox | null>(null);
  protected readonly removing = signal<PanelMailbox | null>(null);
  protected readonly resetting = signal<PanelMailbox | null>(null);
  /** Held only while its dialog is open. */
  protected readonly secret = signal<PanelSecret | null>(null);
  protected readonly copied = signal(false);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly createForm = this.fb.group({ login: ['', [Validators.required, Validators.pattern(LOGIN)]], quotaMb: [1024], password: ownPasswordControl() });
  protected readonly editForm = this.fb.group({ quotaMb: [1024], aliases: [''], forwards: [''] });

  ngOnInit() {
    return this.load();
  }

  protected canManage() {
    return this.auth.can('services:manage');
  }

  protected aliasList(b: PanelMailbox, domain: string) {
    return b.aliases.map((a) => `${a}@${domain}`).join(', ');
  }

  protected quotasWith(current: number) {
    return QUOTAS.includes(current) ? QUOTAS : [...QUOTAS, current].sort((a, b) => a - b);
  }

  private async load() {
    try {
      this.data.set(await this.api.email(this.accountId()));
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected async enable() {
    await this.act(async () => {
      await this.api.enableEmail(this.accountId());
      this.notice.set('Email is switched on. Add the DNS records below, then make your first email account.');
    });
  }

  protected openCreate() {
    this.error.set(null);
    this.createForm.reset({ login: '', quotaMb: 1024, password: '' });
    this.creating.set(true);
  }

  protected openEdit(b: PanelMailbox) {
    this.error.set(null);
    this.editForm.reset({ quotaMb: b.quotaMb, aliases: b.aliases.join(', '), forwards: b.forwards.join(', ') });
    this.editing.set(b);
  }

  protected async create() {
    this.createForm.markAllAsTouched();
    if (this.createForm.invalid) return;
    const { login, quotaMb, password } = this.createForm.getRawValue();
    await this.act(async () => {
      const s = await this.api.createMailbox(this.accountId(), login.trim().toLowerCase(), Number(quotaMb), password || undefined);
      this.creating.set(false);
      // A password the customer typed is not shown back to them.
      if (password) this.notice.set(`${s.login} was created with your password.`);
      else this.show(s);
    });
  }

  protected async save(b: PanelMailbox) {
    const v = this.editForm.getRawValue();
    await this.act(async () => {
      await this.api.updateMailbox(this.accountId(), b.id, { quotaMb: Number(v.quotaMb), aliases: listOf(v.aliases), forwards: listOf(v.forwards) });
      this.editing.set(null);
      this.notice.set(`${b.address} was updated.`);
    });
  }

  protected openReset(b: PanelMailbox) {
    this.error.set(null);
    this.resetting.set(b);
  }

  protected async resetPassword(b: PanelMailbox, password?: string) {
    await this.act(async () => {
      const s = await this.api.resetMailboxPassword(this.accountId(), b.id, password);
      this.resetting.set(null);
      if (password) this.notice.set(`The password for ${b.address} was changed.`);
      else this.show(s);
    });
  }

  protected async remove(b: PanelMailbox) {
    await this.act(async () => {
      await this.api.deleteMailbox(this.accountId(), b.id);
      this.removing.set(null);
      this.notice.set(`${b.address} is being deleted.`);
    });
  }

  private show(s: PanelSecret) {
    this.copied.set(false);
    this.secret.set(s);
  }

  private async act(fn: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await fn();
      await this.load();
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
    } catch {
      this.error.set('Copy is not available here. Select the password and copy it yourself.');
    }
  }
}
