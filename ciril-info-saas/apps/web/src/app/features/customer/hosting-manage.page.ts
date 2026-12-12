import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { HostingDatabases } from './hosting-databases';
import { HostingEmail } from './hosting-email';
import { HostingFiles } from './hosting-files';
import { HostingFtp } from './hosting-ftp';
import { HostingPhp } from './hosting-php';
import { HostingSsl } from './hosting-ssl';
import { HOSTING_STATUS, type HostingAccount, HostingApi, type PanelOverview, type PanelUsageKey } from './hosting.api';

type Tab = 'overview' | 'files' | 'email' | 'databases' | 'ssl' | 'ftp' | 'php';
const TABS: { key: Tab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'files', label: 'Files' },
  { key: 'email', label: 'Email' },
  { key: 'databases', label: 'Databases' },
  { key: 'ssl', label: 'SSL / HTTPS' },
  { key: 'ftp', label: 'FTP / SFTP' },
  { key: 'php', label: 'PHP' },
];

const USAGE_LABEL: Record<PanelUsageKey, string> = {
  sites: 'Websites', databases: 'Databases', mailboxes: 'Email accounts', emailDomains: 'Email domains',
  ftpAccounts: 'FTP accounts', sftpAccounts: 'SFTP accounts', cronJobs: 'Scheduled tasks', backupPlans: 'Backup plans',
};

/**
 * One hosting account, run from the client area: everything is read live from the server as the customer's own panel user,
 * so nobody has to sign in to the hosting panel.
 */
@Component({
  selector: 'ci-hosting-manage',
  imports: [DatePipe, DecimalPipe, RouterLink, Icon, PageHead, HostingDatabases, HostingEmail, HostingFiles, HostingFtp, HostingPhp, HostingSsl],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .back { display: inline-block; margin-bottom: var(--space-3); font-size: 14px; }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
    @media (min-width: 900px) { .grid { grid-template-columns: 1fr 1fr; } }
    .cf-card h2 { margin: 0 0 var(--space-3); display: flex; align-items: center; gap: var(--space-2); }
    dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-4); margin: 0; }
    dt { color: var(--color-text-secondary); }
    dd { margin: 0; overflow-wrap: anywhere; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
    .bar { height: 10px; border-radius: 999px; background: var(--color-border-subtle); overflow: hidden; margin: var(--space-2) 0; }
    .bar > span { display: block; height: 100%; background: var(--color-brand, #2563eb); }
    .bar.full > span { background: var(--color-danger, #dc2626); }
    .muted { color: var(--color-text-secondary); font-size: 14px; margin: 0; }
    .usage td:last-child { text-align: right; white-space: nowrap; }
    .links { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-3); }
    .tabs { margin-bottom: var(--space-4); }
  `,
  template: `
    <a class="back" [routerLink]="auth.link('/hosting')"><ci-icon name="chevron-left" [size]="14" /> Hosting</a>
    <ci-page-head [title]="account()?.primaryDomain ?? 'Hosting'" [sub]="account() ? account()!.plan.name + ' · ' + status().label : ''">
      @if (tab() === 'overview') { <button type="button" class="cf-btn cf-btn-secondary" [disabled]="loading()" (click)="load()"><ci-icon name="refresh" [size]="16" />Refresh</button> }
    </ci-page-head>
    @if (overview()) {
      <div class="cf-tabs tabs" role="tablist" aria-label="Manage hosting">
        @for (t of tabs; track t.key) {
          <button type="button" role="tab" class="cf-tab" [attr.aria-selected]="tab() === t.key" (click)="tab.set(t.key)">{{ t.label }}</button>
        }
      </div>
    }
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }

    @if (loading() && !overview()) {
      <div class="grid"><div class="cf-card"><span class="ci-skeleton"></span></div><div class="cf-card"><span class="ci-skeleton"></span></div></div>
    }

    @if (overview(); as o) {
      @if (tab() === 'databases') { <ci-hosting-databases [accountId]="account()!.id" [prefix]="o.username + '_'" /> }
      @if (tab() === 'email') { <ci-hosting-email [accountId]="account()!.id" [webmail]="o.links.webmail" /> }
      @if (tab() === 'ssl') { <ci-hosting-ssl [accountId]="account()!.id" /> }
      @if (tab() === 'files') { <ci-hosting-files [accountId]="account()!.id" [start]="siteFolder()" /> }
      @if (tab() === 'ftp') { <ci-hosting-ftp [accountId]="account()!.id" [prefix]="o.username + '_'" [host]="o.website.ip ?? o.domain" [defaultFolder]="siteFolder()" /> }
      @if (tab() === 'php') { <ci-hosting-php [accountId]="account()!.id" /> }
      @if (tab() === 'overview') {
      <div class="grid">
        <section class="cf-card" aria-labelledby="web-h">
          <h2 id="web-h" class="ts-heading-5"><ci-icon name="globe" [size]="20" />Website</h2>
          <dl>
            <dt>Status</dt>
            <dd><span class="cf-badge" [class]="o.website.enabled && o.website.status === 'active' ? 'cf-badge cf-badge-success' : 'cf-badge cf-badge-warning'">{{ o.website.status === 'missing' ? 'Not found on the server' : (o.website.enabled ? 'Online' : 'Switched off') }}</span></dd>
            <dt>Address</dt><dd><a [href]="'http://' + o.domain" target="_blank" rel="noopener noreferrer">{{ o.domain }} <ci-icon name="external" [size]="14" /></a></dd>
            @if (o.website.ip) { <dt>Server IP</dt><dd><code>{{ o.website.ip }}</code></dd> }
            <dt>PHP</dt><dd>{{ o.website.phpVersion ? 'PHP ' + o.website.phpVersion : 'Not used' }}</dd>
            @if (o.website.documentRoot) { <dt>Website folder</dt><dd><code>{{ o.website.documentRoot }}</code></dd> }
            <dt>HTTPS</dt><dd>{{ o.website.hasCertificate ? (o.website.httpsRedirect ? 'Certificate installed; visitors are sent to https' : 'Certificate installed') : 'No certificate yet' }}</dd>
          </dl>
          @if (o.website.ip) {
            <p class="muted" style="margin-top: var(--space-3)">To put the website online, point the domain's A records for &#64; and www at {{ o.website.ip }}.</p>
          }
        </section>

        <section class="cf-card" aria-labelledby="disk-h">
          <h2 id="disk-h" class="ts-heading-5"><ci-icon name="disk" [size]="20" />Disk space</h2>
          @if (o.disk.usedMb === null) {
            <p class="muted">The server could not count the space used just now.</p>
          } @else {
            <strong>{{ o.disk.usedMb | number: '1.0-1' }} MB</strong> used{{ o.disk.limitMb ? ' of ' + (o.disk.limitMb / 1024 | number: '1.0-1') + ' GB' : '' }}
            @if (o.disk.limitMb) {
              <div class="bar" [class.full]="diskPct() >= 90" role="meter" aria-label="Disk space used" [attr.aria-valuenow]="diskPct()" aria-valuemin="0" aria-valuemax="100"><span [style.width.%]="diskPct()"></span></div>
              <p class="muted">{{ diskPct() }}% used. Files, email and logs all count.</p>
            } @else {
              <p class="muted">Files, email and logs all count.</p>
            }
          }
        </section>

        <section class="cf-card" aria-labelledby="use-h">
          <h2 id="use-h" class="ts-heading-5"><ci-icon name="gauge" [size]="20" />What your plan includes</h2>
          <table class="cf-table usage">
            <tbody>
              @for (u of usage(); track u.key) {
                <tr><td>{{ label(u.key) }}</td><td>{{ u.used }} {{ u.limit === null ? '· unlimited' : 'of ' + u.limit }}</td></tr>
              }
            </tbody>
          </table>
        </section>

        <section class="cf-card" aria-labelledby="apps-h">
          <h2 id="apps-h" class="ts-heading-5"><ci-icon name="link" [size]="20" />Sign-in pages</h2>
          <p class="muted">Webmail opens your email in the browser: sign in with an email address and its password. phpMyAdmin opens a database: sign in with the database user and its password.</p>
          <div class="links">
            <a class="cf-btn cf-btn-secondary" [href]="o.links.webmail" target="_blank" rel="noopener noreferrer"><ci-icon name="mail" [size]="16" />Webmail</a>
            <a class="cf-btn cf-btn-secondary" [href]="o.links.phpMyAdmin" target="_blank" rel="noopener noreferrer"><ci-icon name="database" [size]="16" />phpMyAdmin</a>
          </div>
        </section>
      </div>
      <p class="muted" style="margin-top: var(--space-4)">Read from your server {{ readAt() | date: 'h:mm a' }}.</p>
      }
    }
  `,
})
export class HostingManagePage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  readonly id = input.required<string>();
  protected readonly tabs = TABS;
  protected readonly tab = signal<Tab>('overview');
  protected readonly account = signal<HostingAccount | null>(null);
  protected readonly overview = signal<PanelOverview | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly readAt = signal<Date | null>(null);
  protected readonly status = computed(() => HOSTING_STATUS[this.account()?.status ?? 'PENDING']);
  /** Websites first, then the rest; items the plan does not allow at all (limit 0, none used) are left out. */
  protected readonly usage = computed(() => (this.overview()?.usage ?? []).filter((u) => !(u.limit === 0 && u.used === 0)));
  /** The website's folder inside the home folder, where files and new FTP logins start. */
  protected readonly siteFolder = computed(() => {
    const o = this.overview();
    return o ? (o.website.documentRoot ?? `www/${o.domain}`) : '';
  });
  protected readonly diskPct = computed(() => {
    const d = this.overview()?.disk;
    if (!d?.limitMb || d.usedMb === null) return 0;
    return Math.min(100, Math.round((d.usedMb / d.limitMb) * 100));
  });

  ngOnInit() {
    return this.load();
  }

  protected label(k: PanelUsageKey) {
    return USAGE_LABEL[k];
  }

  protected async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      const a = await this.api.get(this.id());
      this.account.set(a);
      if (a.status !== 'ACTIVE') {
        this.error.set(a.status === 'SUSPENDED' ? 'This hosting is suspended, so it cannot be managed until it is restored.' : HOSTING_STATUS[a.status].hint);
        return;
      }
      if (!a.manageable) {
        this.error.set('This hosting is managed in its own control panel. Use “Control panel login” on the Hosting page.');
        return;
      }
      this.overview.set(await this.api.overview(a.id));
      this.readAt.set(new Date());
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }
}
