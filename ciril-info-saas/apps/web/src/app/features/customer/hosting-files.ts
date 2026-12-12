import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Dialog } from '../../design-system/dialogs/dialog';
import { Icon } from '../../design-system/icon/icon';
import { HostingApi, type PanelFile } from './hosting.api';

const MAX_UPLOAD = 20 * 1024 * 1024;
const EDITABLE = /\.(html?|css|js|mjs|json|php|txt|md|xml|svg|htaccess|ini|env|yml|yaml|conf|csv|sql|ts|log)$|^\.[a-z]+$/i;

/** The hosting account's files, inside its home folder: browse, upload, edit text, rename, delete, download. */
@Component({
  selector: 'ci-hosting-files',
  imports: [DatePipe, FormsModule, Dialog, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .bar { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .crumbs { display: flex; align-items: center; gap: var(--space-1); flex-wrap: wrap; font-size: 14px; }
    .crumbs button { background: none; border: 0; padding: 2px 4px; color: var(--color-link, #2563eb); cursor: pointer; font: inherit; }
    .crumbs button[aria-current] { color: inherit; font-weight: 600; cursor: default; }
    .actions { display: flex; gap: var(--space-2); flex-wrap: wrap; }
    .name { background: none; border: 0; padding: 0; font: inherit; color: var(--color-link, #2563eb); cursor: pointer; display: inline-flex; align-items: center; gap: var(--space-2); text-align: left; }
    .name.plain { color: inherit; cursor: default; }
    td small { color: var(--color-text-secondary); }
    .row-actions { text-align: right; white-space: nowrap; }
    .row-actions > * + * { margin-left: var(--space-1); }
    .muted { color: var(--color-text-secondary); font-size: 14px; margin: var(--space-2) 0 0; }
    textarea.editor { width: 100%; min-height: 55vh; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.5; tab-size: 2; white-space: pre; }
    .cx-file { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
  `,
  template: `
    <div class="bar">
      <nav class="crumbs" aria-label="Folder">
        <button type="button" (click)="open('')" [attr.aria-current]="path() === '' ? 'page' : null"><ci-icon name="home" [size]="14" /> Home</button>
        @for (c of crumbs(); track c.path) {
          <span aria-hidden="true">/</span>
          <button type="button" (click)="open(c.path)" [attr.aria-current]="c.path === path() ? 'page' : null">{{ c.name }}</button>
        }
      </nav>
      @if (canManage()) {
        <div class="actions">
          <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy()" (click)="askFolder()"><ci-icon name="plus" [size]="14" />New folder</button>
          <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy()" (click)="newFile()"><ci-icon name="file" [size]="14" />New file</button>
          <button type="button" class="cf-btn cf-btn-primary cf-btn-sm" [disabled]="busy()" (click)="picker.click()"><ci-icon name="upload" [size]="14" />Upload</button>
          <input #picker class="cx-file" type="file" multiple (change)="upload($event)" aria-label="Choose files to upload" tabindex="-1" />
        </div>
      }
    </div>
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }
    @if (error() && !editing() && !naming() && !removing(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Name</th><th scope="col">Size</th><th scope="col">Changed</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @if (path()) {
            <tr><td colspan="4"><button type="button" class="name" (click)="up()"><ci-icon name="chevron-up" [size]="16" />Up one folder</button></td></tr>
          }
          @for (f of entries(); track f.name) {
            <tr>
              <td>
                @if (f.dir) {
                  <button type="button" class="name" (click)="open(join(f.name))"><ci-icon name="layers" [size]="16" />{{ f.name }}</button>
                } @else if (canManage() && editable(f)) {
                  <button type="button" class="name" (click)="edit(f)"><ci-icon name="file" [size]="16" />{{ f.name }}</button>
                } @else {
                  <span class="name plain"><ci-icon name="file" [size]="16" />{{ f.name }}</span>
                }
              </td>
              <td>{{ f.dir ? '' : size(f.size) }}</td>
              <td><small>{{ f.modified ? (f.modified | date: 'd MMM y, h:mm a') : '' }}</small></td>
              <td class="row-actions">
                @if (canManage()) {
                  @if (!f.dir) { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="download(f)" [attr.aria-label]="'Download ' + f.name"><ci-icon name="download" [size]="14" /></button> }
                  <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="askRename(f)" [attr.aria-label]="'Rename ' + f.name"><ci-icon name="edit" [size]="14" /></button>
                  <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="removing.set(f)" [attr.aria-label]="'Delete ' + f.name"><ci-icon name="trash" [size]="14" /></button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="4">@if (loading()) { <span class="ci-skeleton"></span> } @else { This folder is empty. }</td></tr>
          }
        </tbody>
      </table>
    </div>
    <p class="muted">Upload files up to 20 MB here. For bigger files or whole websites, use an FTP or SFTP account.</p>

    @if (naming(); as n) {
      <ci-dialog [heading]="n.mode === 'folder' ? 'New folder' : n.mode === 'file' ? 'New file' : 'Rename ' + n.entry!.name" icon="edit" size="sm" [dismissable]="false" (closed)="naming.set(null)">
        <form id="name-form" (ngSubmit)="submitName()">
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <label class="cf-label" for="fm-name">Name</label>
          <input id="fm-name" class="cf-input" name="name" autocomplete="off" spellcheck="false" maxlength="255" [(ngModel)]="nameValue" required />
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="naming.set(null)">Cancel</button>
          <button type="submit" form="name-form" class="cf-btn cf-btn-primary" [disabled]="busy() || !nameValue.trim()">{{ busy() ? 'Saving…' : 'Save' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (removing(); as f) {
      <ci-dialog [heading]="'Delete ' + f.name + '?'" [description]="f.dir ? 'The folder and everything in it is deleted. This cannot be undone.' : 'The file is deleted. This cannot be undone.'" icon="warning" tone="danger" [dismissable]="false" (closed)="removing.set(null)">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="removing.set(null)">Keep it</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="remove(f)">{{ busy() ? 'Deleting…' : 'Delete' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (editing(); as ed) {
      <ci-dialog [heading]="ed.path" description="Changes are saved straight to your website." icon="code" size="lg" [dismissable]="false" (closed)="editing.set(null)">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        @if (ed.loading) { <span class="ci-skeleton"></span> } @else {
          <label class="cx-sr" for="fm-editor">File contents</label>
          <textarea id="fm-editor" class="cf-input editor" spellcheck="false" [(ngModel)]="editorText"></textarea>
        }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="editing.set(null)">Close</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy() || ed.loading" (click)="save(ed.path)">{{ busy() ? 'Saving…' : 'Save' }}</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class HostingFiles implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  readonly accountId = input.required<string>();
  /** Where to start, e.g. the website's folder. */
  readonly start = input<string>('');
  protected readonly path = signal('');
  protected readonly entries = signal<PanelFile[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly removing = signal<PanelFile | null>(null);
  protected readonly naming = signal<{ mode: 'folder' | 'file' | 'rename'; entry?: PanelFile } | null>(null);
  protected readonly editing = signal<{ path: string; loading: boolean } | null>(null);
  protected nameValue = '';
  protected editorText = '';
  protected readonly crumbs = computed(() => {
    const parts = this.path().split('/').filter(Boolean);
    return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
  });

  ngOnInit() {
    return this.open(this.start());
  }

  protected canManage() {
    return this.auth.can('services:manage');
  }

  protected editable(f: PanelFile) {
    return EDITABLE.test(f.name) && (f.size ?? 0) <= 512 * 1024;
  }

  protected join(name: string) {
    return this.path() ? `${this.path()}/${name}` : name;
  }

  protected size(bytes: number | null) {
    const b = bytes ?? 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1024 / 1024).toFixed(1)} MB`;
  }

  protected async open(path: string) {
    this.loading.set(true);
    this.error.set(null);
    try {
      const r = await this.api.listFiles(this.accountId(), path);
      this.path.set(r.path);
      this.entries.set(r.entries);
    } catch (e) {
      this.error.set(toApiError(e).message);
      // A start folder that does not exist (yet): fall back to the home folder.
      if (path && path === this.start() && !this.entries().length) await this.open('');
    } finally {
      this.loading.set(false);
    }
  }

  protected up() {
    const parts = this.path().split('/').filter(Boolean);
    parts.pop();
    return this.open(parts.join('/'));
  }

  protected askFolder() {
    this.error.set(null);
    this.nameValue = '';
    this.naming.set({ mode: 'folder' });
  }

  protected newFile() {
    this.error.set(null);
    this.nameValue = '';
    this.naming.set({ mode: 'file' });
  }

  protected askRename(f: PanelFile) {
    this.error.set(null);
    this.nameValue = f.name;
    this.naming.set({ mode: 'rename', entry: f });
  }

  protected async submitName() {
    const n = this.naming();
    const name = this.nameValue.trim();
    if (!n || !name) return;
    await this.act(async () => {
      if (n.mode === 'folder') await this.api.createFolder(this.accountId(), this.path(), name);
      else if (n.mode === 'file') {
        await this.api.writeFile(this.accountId(), this.join(name), '');
      } else await this.api.renameFile(this.accountId(), this.join(n.entry!.name), name);
      this.naming.set(null);
    });
  }

  protected async remove(f: PanelFile) {
    await this.act(async () => {
      await this.api.deleteFiles(this.accountId(), [this.join(f.name)]);
      this.removing.set(null);
      this.notice.set(`${f.name} was deleted.`);
    });
  }

  protected async upload(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    const tooBig = files.filter((f) => f.size > MAX_UPLOAD);
    if (tooBig.length) {
      this.error.set(`${tooBig.map((f) => f.name).join(', ')} ${tooBig.length === 1 ? 'is' : 'are'} over 20 MB. Use FTP or SFTP for big files.`);
      return;
    }
    await this.act(async () => {
      for (const f of files) await this.api.uploadFile(this.accountId(), this.path(), f);
      this.notice.set(files.length === 1 ? `${files[0]!.name} was uploaded.` : `${files.length} files were uploaded.`);
    });
  }

  protected async download(f: PanelFile) {
    this.busy.set(true);
    this.error.set(null);
    try {
      const blob = await this.api.downloadFile(this.accountId(), this.join(f.name));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected async edit(f: PanelFile) {
    const path = this.join(f.name);
    this.error.set(null);
    this.editorText = '';
    this.editing.set({ path, loading: true });
    try {
      const r = await this.api.readFile(this.accountId(), path);
      this.editorText = r.content;
      this.editing.set({ path, loading: false });
    } catch (e) {
      this.editing.set(null);
      this.error.set(toApiError(e).message);
    }
  }

  protected async save(path: string) {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.writeFile(this.accountId(), path, this.editorText);
      this.editing.set(null);
      this.notice.set(`${path.split('/').pop()} was saved.`);
      await this.open(this.path());
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }

  private async act(fn: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await fn();
      await this.open(this.path());
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }
}
