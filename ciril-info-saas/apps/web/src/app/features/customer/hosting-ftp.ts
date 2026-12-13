import { ChangeDetectionStrategy, Component, type OnInit, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Dialog } from '../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../design-system/forms/field';
import { Icon } from '../../design-system/icon/icon';
import { HostingApi, type PanelFtpAccount, type PanelSecret } from './hosting.api';
import { OwnPasswordField, PasswordDialog, ownPasswordControl } from './own-password';

/** FTP and SFTP logins for moving files with an app such as FileZilla. Generated passwords are shown once. */
@Component({
  selector: 'ci-hosting-ftp',
  imports: [ReactiveFormsModule, Dialog, Field, Icon, OwnPasswordField, PasswordDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .muted { color: var(--color-text-secondary); font-size: 14px; margin: 0; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
    .row-actions { text-align: right; white-space: nowrap; }
    .row-actions > * + * { margin-left: var(--space-2); }
    .secret { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-4); margin: 0; }
    .secret dt { color: var(--color-text-secondary); }
    .secret dd { margin: 0; word-break: break-all; }
    .prefix { display: flex; align-items: center; gap: var(--space-2); }
    .prefix code { color: var(--color-text-secondary); white-space: nowrap; }
  `,
  template: `
    <div class="head">
      <p class="muted">Connect to <code>{{ host() }}</code>: SFTP on port 22 (encrypted, recommended) or FTP on port 21.</p>
      @if (canManage()) { <button type="button" class="cf-btn cf-btn-primary" (click)="openCreate()"><ci-icon name="plus" [size]="16" />New login</button> }
    </div>
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }
    @if (error() && !creating() && !removing() && !resetting()) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Login</th><th scope="col">Type</th><th scope="col">Folder</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (a of list(); track a.kind + a.id) {
            <tr>
              <td><code>{{ a.login }}</code>@if (a.busy) { <span class="cf-badge cf-badge-info">Working…</span> }</td>
              <td>{{ a.kind === 'sftp' ? 'SFTP' : 'FTP' }}</td>
              <td><code>{{ a.folder || 'Home folder' }}</code></td>
              <td class="row-actions">
                @if (canManage()) {
                  <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="openReset(a)" [attr.aria-label]="'New password for ' + a.login">New password</button>
                  <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="removing.set(a)" [attr.aria-label]="'Delete ' + a.login">Delete</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="4">@if (loading()) { <span class="ci-skeleton"></span> } @else { No FTP or SFTP logins yet. }</td></tr>
          }
        </tbody>
      </table>
    </div>

    @if (creating()) {
      <ci-dialog heading="New FTP or SFTP login" description="A login for a file transfer app, with a password." icon="upload" size="md" [dismissable]="false" (closed)="creating.set(false)">
        <form id="ftp-form" [formGroup]="form" (ngSubmit)="create()" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Type" for="ftp-kind" [control]="form.controls.kind">
            <select id="ftp-kind" class="cf-input" formControlName="kind">
              <option value="sftp">SFTP (encrypted, recommended)</option>
              <option value="ftp">FTP</option>
            </select>
          </ci-field>
          <ci-field label="Login name" for="ftp-name" [control]="form.controls.name" [required]="true" errorLabel="up to 16 lower-case letters, digits or underscores" hint="Your account's prefix is added in front.">
            <div class="prefix"><code>{{ prefix() }}</code><input id="ftp-name" class="cf-input" autocomplete="off" spellcheck="false" maxlength="16" formControlName="name" [attr.aria-describedby]="describedBy('ftp-name', form.controls.name, true)" /></div>
          </ci-field>
          <ci-field label="Folder" for="ftp-folder" [control]="form.controls.folder" hint="The login sees only this folder and what is inside it. Leave empty for your whole home folder.">
            <input id="ftp-folder" class="cf-input" autocomplete="off" spellcheck="false" maxlength="1024" formControlName="folder" />
          </ci-field>
          <ci-own-password inputId="ftp-password" [control]="form.controls.password" />
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="creating.set(false)">Cancel</button>
          <button type="submit" form="ftp-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Creating…' : 'Create login' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (resetting(); as a) {
      <ci-password-dialog heading="New password" [description]="a.login + '. The current password stops working.'" [busy]="busy()" [error]="error()" (save)="reset(a, $event)" (closed)="resetting.set(null)" />
    }

    @if (removing(); as a) {
      <ci-dialog heading="Delete this login?" [description]="a.login + ' can no longer connect. Your files are not touched.'" icon="warning" tone="danger" [dismissable]="false" (closed)="removing.set(null)">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="removing.set(null)">Keep it</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="remove(a)">{{ busy() ? 'Deleting…' : 'Delete login' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (secret(); as s) {
      <ci-dialog heading="Save this password" description="It is shown only this once. You can make a new one here at any time." icon="key" size="md" (closed)="secret.set(null)">
        <dl class="secret">
          <dt>Server</dt><dd><code>{{ host() }}</code></dd>
          <dt>Port</dt><dd><code>{{ s.kind === 'sftp' ? 22 : 21 }}</code> ({{ s.kind === 'sftp' ? 'SFTP' : 'FTP' }})</dd>
          <dt>Login</dt><dd><code>{{ s.login }}</code></dd>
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
export class HostingFtp implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  protected readonly describedBy = describedBy;
  readonly accountId = input.required<string>();
  readonly prefix = input<string>('');
  /** The server's address for file transfer apps. */
  readonly host = input<string>('');
  /** Folder a new login starts with, e.g. the website's folder. */
  readonly defaultFolder = input<string>('');
  protected readonly list = signal<PanelFtpAccount[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly creating = signal(false);
  protected readonly removing = signal<PanelFtpAccount | null>(null);
  protected readonly resetting = signal<PanelFtpAccount | null>(null);
  /** Held only while its dialog is open. */
  protected readonly secret = signal<(PanelSecret & { kind: 'ftp' | 'sftp' }) | null>(null);
  protected readonly copied = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({
    kind: ['sftp' as 'ftp' | 'sftp'],
    name: ['', [Validators.required, Validators.pattern(/^[a-z0-9_]{1,16}$/)]],
    folder: [''],
    password: ownPasswordControl(),
  });

  ngOnInit() {
    return this.load();
  }

  protected canManage() {
    return this.auth.can('services:manage');
  }

  private async load() {
    try {
      this.list.set(await this.api.ftpAccounts(this.accountId()));
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected openCreate() {
    this.error.set(null);
    this.form.reset({ kind: 'sftp', name: '', folder: this.defaultFolder(), password: '' });
    this.creating.set(true);
  }

  protected async create() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    await this.act(async () => {
      const s = await this.api.createFtpAccount(this.accountId(), v.kind, v.name.trim().toLowerCase(), v.folder.trim(), v.password || undefined);
      this.creating.set(false);
      this.copied.set(false);
      // A password the customer typed is not shown back to them.
      if (v.password) this.notice.set(`${s.login} was created with your password.`);
      else this.secret.set({ ...s, kind: v.kind });
    });
  }

  protected openReset(a: PanelFtpAccount) {
    this.error.set(null);
    this.resetting.set(a);
  }

  protected async reset(a: PanelFtpAccount, password?: string) {
    await this.act(async () => {
      const s = await this.api.resetFtpPassword(this.accountId(), a.kind, a.id, password);
      this.resetting.set(null);
      this.copied.set(false);
      if (password) this.notice.set(`The password for ${a.login} was changed.`);
      else this.secret.set({ ...s, kind: a.kind });
    });
  }

  protected async remove(a: PanelFtpAccount) {
    await this.act(async () => {
      await this.api.deleteFtpAccount(this.accountId(), a.kind, a.id);
      this.removing.set(null);
      this.notice.set(`${a.login} was deleted.`);
    });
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
