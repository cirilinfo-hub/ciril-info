import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Dialog } from '../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../design-system/forms/field';
import { Icon } from '../../design-system/icon/icon';
import { HostingApi, type PanelDatabase, type PanelSecret } from './hosting.api';
import { OwnPasswordField, PasswordDialog, ownPasswordControl } from './own-password';

type Removing = { kind: 'database'; id: number; name: string } | { kind: 'user'; id: number; name: string };

/** MySQL databases of one hosting account: make them, add users, new passwords, remove. Generated passwords are shown once. */
@Component({
  selector: 'ci-hosting-databases',
  imports: [DecimalPipe, ReactiveFormsModule, Dialog, Field, Icon, OwnPasswordField, PasswordDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .head p { margin: 0; color: var(--color-text-secondary); font-size: 14px; }
    .users { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
    .users li { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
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
      <p>Connect from your website with host <code>localhost</code>, the database name, and a user below.</p>
      @if (canManage()) { <button type="button" class="cf-btn cf-btn-primary" (click)="openCreate()"><ci-icon name="plus" [size]="16" />New database</button> }
    </div>
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }
    @if (error() && !creating() && !addingTo() && !removing() && !resetting(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Database</th><th scope="col">Users</th><th scope="col">Size</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (d of list(); track d.id) {
            <tr>
              <td><code>{{ d.name }}</code>@if (d.busy) { <span class="cf-badge cf-badge-info">Working…</span> }</td>
              <td>
                <ul class="users">
                  @for (u of d.users; track u.id) {
                    <li>
                      <code>{{ u.login }}</code>
                      @if (canManage()) {
                        <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="openReset(u)" [attr.aria-label]="'New password for ' + u.login">New password</button>
                        @if (d.users.length > 1) {
                          <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="removing.set({ kind: 'user', id: u.id, name: u.login })" [attr.aria-label]="'Remove user ' + u.login">Remove</button>
                        }
                      }
                    </li>
                  } @empty { <li>No users</li> }
                </ul>
              </td>
              <td>{{ d.sizeMb | number: '1.0-1' }} MB</td>
              <td class="row-actions">
                @if (canManage()) {
                  <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy()" (click)="openAddUser(d)">Add user</button>
                  <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="removing.set({ kind: 'database', id: d.id, name: d.name })" [attr.aria-label]="'Delete database ' + d.name">Delete</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="4">@if (loading()) { <span class="ci-skeleton"></span> } @else { No databases yet. WordPress and most website software need one. }</td></tr>
          }
        </tbody>
      </table>
    </div>

    @if (creating()) {
      <ci-dialog heading="New database" description="A database and a user for it, with a password." icon="database" size="md" [dismissable]="false" (closed)="creating.set(false)">
        <form id="db-form" [formGroup]="form" (ngSubmit)="create()" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Name" for="db-name" [control]="form.controls.name" [required]="true" errorLabel="up to 16 lower-case letters, digits or underscores" hint="Lower-case letters, digits and underscores. Your account's prefix is added in front.">
            <div class="prefix"><code>{{ prefix() }}</code><input id="db-name" class="cf-input" autocomplete="off" spellcheck="false" maxlength="16" formControlName="name" [attr.aria-describedby]="describedBy('db-name', form.controls.name, true)" /></div>
          </ci-field>
          <ci-own-password inputId="db-password" [control]="form.controls.password" />
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="creating.set(false)">Cancel</button>
          <button type="submit" form="db-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Creating…' : 'Create database' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (addingTo(); as d) {
      <ci-dialog heading="Add a user" [description]="'Another login for ' + d.name + ', with a password.'" icon="user" size="md" [dismissable]="false" (closed)="addingTo.set(null)">
        <form id="dbu-form" [formGroup]="form" (ngSubmit)="addUser(d)" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="User name" for="dbu-name" [control]="form.controls.name" [required]="true" errorLabel="up to 16 lower-case letters, digits or underscores" hint="Lower-case letters, digits and underscores. Your account's prefix is added in front.">
            <div class="prefix"><code>{{ prefix() }}</code><input id="dbu-name" class="cf-input" autocomplete="off" spellcheck="false" maxlength="16" formControlName="name" [attr.aria-describedby]="describedBy('dbu-name', form.controls.name, true)" /></div>
          </ci-field>
          <ci-own-password inputId="dbu-password" [control]="form.controls.password" />
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="addingTo.set(null)">Cancel</button>
          <button type="submit" form="dbu-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Adding…' : 'Add user' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (resetting(); as u) {
      <ci-password-dialog heading="New password" [description]="u.login + '. The current password stops working, so update your website with the new one.'" [busy]="busy()" [error]="error()" (save)="resetPassword(u.id, u.login, $event)" (closed)="resetting.set(null)" />
    }

    @if (removing(); as r) {
      <ci-dialog [heading]="r.kind === 'database' ? 'Delete this database?' : 'Remove this user?'" icon="warning" tone="danger" [dismissable]="false" (closed)="removing.set(null)"
        [description]="r.kind === 'database' ? r.name + ' and everything in it is deleted, with its users. This cannot be undone.' : r.name + ' can no longer sign in to the database.'">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="removing.set(null)">Keep it</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="remove(r)">{{ busy() ? 'Removing…' : (r.kind === 'database' ? 'Delete database' : 'Remove user') }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (secret(); as s) {
      <ci-dialog heading="Save this password" description="It is shown only this once. You can make a new one here at any time." icon="key" size="md" (closed)="secret.set(null)">
        <dl class="secret">
          @if (s.database) { <dt>Database</dt><dd><code>{{ s.database }}</code></dd> }
          <dt>User</dt><dd><code>{{ s.login }}</code></dd>
          <dt>Password</dt><dd><code>{{ s.password }}</code></dd>
          <dt>Host</dt><dd><code>localhost</code></dd>
        </dl>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="copy(s.password)"><ci-icon name="copy" [size]="16" />{{ copied() ? 'Copied' : 'Copy password' }}</button>
          <button type="button" class="cf-btn cf-btn-primary" (click)="secret.set(null)">Done</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class HostingDatabases implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  protected readonly describedBy = describedBy;
  readonly accountId = input.required<string>();
  /** The account's prefix, e.g. "asha_", shown in front of the name field. */
  readonly prefix = input<string>('');
  protected readonly list = signal<PanelDatabase[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly creating = signal(false);
  protected readonly addingTo = signal<PanelDatabase | null>(null);
  protected readonly removing = signal<Removing | null>(null);
  protected readonly resetting = signal<{ id: number; login: string } | null>(null);
  /** Held only while its dialog is open. */
  protected readonly secret = signal<(PanelSecret & { database?: string }) | null>(null);
  protected readonly copied = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({ name: ['', [Validators.required, Validators.pattern(/^[a-z0-9_]{1,16}$/)]], password: ownPasswordControl() });

  ngOnInit() {
    return this.load();
  }

  protected canManage() {
    return this.auth.can('services:manage');
  }

  async load() {
    try {
      this.list.set(await this.api.databases(this.accountId()));
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected openCreate() {
    this.error.set(null);
    this.form.reset({ name: '', password: '' });
    this.creating.set(true);
  }

  protected openAddUser(d: PanelDatabase) {
    this.error.set(null);
    this.form.reset({ name: '', password: '' });
    this.addingTo.set(d);
  }

  protected async create() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    await this.act(async () => {
      const { name, password } = this.form.getRawValue();
      const r = await this.api.createDatabase(this.accountId(), name.trim().toLowerCase(), password || undefined);
      this.creating.set(false);
      // A password the customer typed is not shown back to them.
      if (password) this.notice.set(`Database ${r.database} and user ${r.user.login} were created with your password.`);
      else this.show({ ...r.user, database: r.database });
    });
  }

  protected async addUser(d: PanelDatabase) {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    await this.act(async () => {
      const { name, password } = this.form.getRawValue();
      const r = await this.api.addDatabaseUser(this.accountId(), d.id, name.trim().toLowerCase(), password || undefined);
      this.addingTo.set(null);
      if (password) this.notice.set(`${r.login} was added with your password.`);
      else this.show(r);
    });
  }

  protected openReset(u: { id: number; login: string }) {
    this.error.set(null);
    this.resetting.set(u);
  }

  protected async resetPassword(userId: number, login: string, password?: string) {
    await this.act(async () => {
      const s = await this.api.resetDatabasePassword(this.accountId(), userId, password);
      this.resetting.set(null);
      if (password) this.notice.set(`The password for ${login} was changed.`);
      else this.show(s);
    });
  }

  protected async remove(r: Removing) {
    await this.act(async () => {
      if (r.kind === 'database') await this.api.deleteDatabase(this.accountId(), r.id);
      else await this.api.deleteDatabaseUser(this.accountId(), r.id);
      this.removing.set(null);
      this.notice.set(r.kind === 'database' ? `${r.name} is being deleted.` : `${r.name} was removed.`);
    });
  }

  private show(s: PanelSecret & { database?: string }) {
    this.copied.set(false);
    this.secret.set(s);
  }

  /** Runs one change, then reloads the list (the server may still be finishing it). */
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
