import { ChangeDetectionStrategy, Component, type OnInit, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Icon } from '../../design-system/icon/icon';
import { HostingApi, type PanelPhp, type PhpSetting } from './hosting.api';

interface SettingInfo {
  label: string;
  hint: string;
  options: string[];
}

/** The common PHP settings, each limited to values that are safe on shared hosting. */
const INFO: Record<PhpSetting, SettingInfo> = {
  memory_limit: { label: 'Memory per request', hint: 'Raise it if WordPress reports "Allowed memory size exhausted".', options: ['64M', '128M', '256M', '512M', '1024M'] },
  upload_max_filesize: { label: 'Largest upload', hint: 'The biggest file your website accepts in one upload.', options: ['8M', '32M', '64M', '100M', '256M', '512M'] },
  post_max_size: { label: 'Largest form post', hint: 'Keep it at least as large as the largest upload.', options: ['8M', '32M', '64M', '100M', '256M', '512M'] },
  max_execution_time: { label: 'Time limit (seconds)', hint: 'How long one request may run before PHP stops it.', options: ['30', '60', '120', '300', '600'] },
  max_input_vars: { label: 'Form fields limit', hint: 'Raise it for very large menus or settings pages.', options: ['1000', '3000', '5000', '10000', '20000'] },
  display_errors: { label: 'Show errors on pages', hint: 'Only while fixing a problem: visitors would see the errors too.', options: ['off', 'on'] },
};

@Component({
  selector: 'ci-hosting-php',
  imports: [FormsModule, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .cf-card { display: grid; gap: var(--space-4); }
    h2 { margin: 0; display: flex; align-items: center; gap: var(--space-2); }
    .muted { color: var(--color-text-secondary); font-size: 14px; margin: 0; }
    .rows { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
    @media (min-width: 720px) { .rows { grid-template-columns: 1fr 1fr; } }
    .rows small { display: block; color: var(--color-text-secondary); margin-top: var(--space-1); }
  `,
  template: `
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
    @if (!php() && loading()) { <div class="cf-card"><span class="ci-skeleton"></span></div> }
    @if (php(); as p) {
      <form class="cf-card" (ngSubmit)="save()">
        <h2 class="ts-heading-5"><ci-icon name="code" [size]="20" />PHP {{ p.version ?? '' }}</h2>
        <p class="muted">These settings apply to your website only. Changes take effect within a minute.</p>
        <div class="rows">
          @for (s of p.settings; track s.name) {
            <div>
              <label class="cf-label" [for]="'php-' + s.name">{{ info(s.name).label }}</label>
              <select class="cf-input" [id]="'php-' + s.name" [name]="s.name" [disabled]="!canManage()" [(ngModel)]="values[s.name]">
                @for (o of optionsFor(s.name, s.value); track o) { <option [value]="o">{{ o }}{{ o === s.serverDefault ? ' (server default)' : '' }}</option> }
              </select>
              <small>{{ info(s.name).hint }}</small>
            </div>
          }
        </div>
        @if (canManage()) { <div><button type="submit" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save PHP settings' }}</button></div> }
      </form>
    }
  `,
})
export class HostingPhp implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  readonly accountId = input.required<string>();
  protected readonly php = signal<PanelPhp | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected values: Partial<Record<PhpSetting, string>> = {};

  ngOnInit() {
    return this.load();
  }

  protected canManage() {
    return this.auth.can('services:manage');
  }

  protected info(name: PhpSetting) {
    return INFO[name];
  }

  /** The usual choices, plus the current value if it is something else. */
  protected optionsFor(name: PhpSetting, current: string) {
    const opts = INFO[name].options;
    return !current || opts.includes(current) ? opts : [current, ...opts];
  }

  private async load() {
    try {
      const p = await this.api.php(this.accountId());
      this.php.set(p);
      this.values = Object.fromEntries(p.settings.map((s) => [s.name, s.value]));
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected async save() {
    const p = this.php();
    if (!p) return;
    const changed = Object.fromEntries(p.settings.filter((s) => this.values[s.name] !== s.value).map((s) => [s.name, this.values[s.name]!]));
    if (!Object.keys(changed).length) {
      this.notice.set('Nothing to change.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await this.api.setPhp(this.accountId(), changed);
      this.notice.set('PHP settings saved.');
      await this.load();
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }
}
