import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnDestroy, type OnInit, inject, input, signal } from '@angular/core';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { Icon } from '../../design-system/icon/icon';
import { HostingApi, type PanelSsl } from './hosting.api';

/** The website's HTTPS: a free Let's Encrypt certificate, and sending visitors to https. */
@Component({
  selector: 'ci-hosting-ssl',
  imports: [DatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .cf-card { display: grid; gap: var(--space-3); }
    h2 { margin: 0; display: flex; align-items: center; gap: var(--space-2); }
    p { margin: 0; }
    .muted { color: var(--color-text-secondary); font-size: 14px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
    .toggle { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
    @media (min-width: 900px) { .grid { grid-template-columns: 1fr 1fr; } }
  `,
  template: `
    @if (notice(); as n) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ n }}</span></div> }
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
    @if (!state() && loading()) { <div class="cf-card"><span class="ci-skeleton"></span></div> }

    @if (state(); as s) {
      <div class="grid">
        <section class="cf-card" aria-labelledby="cert-h">
          <h2 id="cert-h" class="ts-heading-5"><ci-icon name="lock" [size]="20" />Certificate</h2>
          @if (s.certificate; as c) {
            <p><span class="cf-badge cf-badge-success">Secure</span> {{ c.type === 'letsencrypt' ? 'Free Let\\'s Encrypt certificate' : 'Certificate installed' }}</p>
            @if (c.expiresAt) { <p class="muted">Valid until {{ c.expiresAt | date: 'd MMM y' }}.{{ c.type === 'letsencrypt' ? ' It renews by itself before then.' : '' }}</p> }
          } @else if (s.issuing) {
            <p><span class="cf-badge cf-badge-info">Getting your certificate…</span></p>
            <p class="muted">This usually takes under a minute. This page checks again by itself.</p>
          } @else {
            <p><span class="cf-badge cf-badge-warning">Not secure yet</span> Visitors see a warning on https.</p>
            @if (s.dns.pointsHere) {
              <p class="muted">Your domain points to your hosting, so a free certificate can be issued now.</p>
            } @else if (s.nameservers?.usingOurs) {
              <p class="muted">
                Your domain uses our nameservers, so we point it at your hosting for you. DNS changes can take a few hours to spread;
                this page shows the certificate button as soon as it has.
              </p>
            } @else {
              <p class="muted">
                A free certificate needs the domain to point to your hosting first.
                @if (s.dns.domainIps.length) { It points to <code>{{ s.dns.domainIps.join(', ') }}</code> now; } @else { It does not point anywhere yet; }
                set its A record to <code>{{ s.dns.serverIp }}</code>. DNS changes can take a few hours to spread.
              </p>
              @if (s.nameservers; as ns) {
                <p class="muted">
                  Or, simpler: where you registered the domain, change its nameservers to
                  @for (n of ns.ours; track n; let last = $last) { <code>{{ n }}</code>{{ last ? '' : ' and ' }} }
                  and we point the domain and www at your hosting for you.
                </p>
              }
            }
            @if (s.www && !s.www.pointsHere && !s.nameservers?.usingOurs) {
              <p class="muted">
                <strong>{{ s.www.host }}</strong> does not point to your hosting either{{ s.www.ips.length ? ' (it points to ' + s.www.ips.join(', ') + ')' : '' }}.
                Point its A record to <code>{{ s.dns.serverIp }}</code> too, or visitors who type www will not get the secure site.
              </p>
            }
            @if (canManage()) {
              <div><button type="button" class="cf-btn cf-btn-primary" [disabled]="busy() || !s.dns.pointsHere" (click)="issue()">{{ busy() ? 'Asking…' : 'Get a free certificate' }}</button></div>
            }
          }
        </section>

        <section class="cf-card" aria-labelledby="redir-h">
          <h2 id="redir-h" class="ts-heading-5"><ci-icon name="shield" [size]="20" />Always use https</h2>
          <p class="muted">Sends every visitor from http:// to the secure https:// address. Needs a certificate.</p>
          <div class="toggle">
            <span class="cf-badge" [class]="s.httpsRedirect ? 'cf-badge cf-badge-success' : 'cf-badge cf-badge-neutral'">{{ s.httpsRedirect ? 'On' : 'Off' }}</span>
            @if (canManage()) {
              <button type="button" class="cf-btn cf-btn-secondary" [disabled]="busy() || (!s.httpsRedirect && !s.certificate)" (click)="setRedirect(!s.httpsRedirect)">{{ s.httpsRedirect ? 'Turn off' : 'Turn on' }}</button>
            }
          </div>
        </section>
      </div>
    }
  `,
})
export class HostingSsl implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HostingApi);
  readonly accountId = input.required<string>();
  protected readonly state = signal<PanelSsl | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;
  /** Checks while a certificate is being issued; it stops after a few minutes in case it never arrives. */
  private checksLeft = 0;

  ngOnInit() {
    return this.load();
  }

  ngOnDestroy() {
    this.destroyed = true;
    clearTimeout(this.timer);
  }

  protected canManage() {
    return this.auth.can('services:manage');
  }

  private async load() {
    try {
      const s = await this.api.ssl(this.accountId());
      const wasIssuing = this.state()?.issuing || this.checksLeft > 0;
      this.state.set(s);
      if (s.certificate && wasIssuing) {
        this.notice.set('Your certificate is installed. Turn on “Always use https” to send every visitor to the secure address.');
        this.checksLeft = 0;
      } else if (!s.certificate && !s.issuing && wasIssuing && this.checksLeft < 30) {
        // Asked, but it is no longer being issued and nothing arrived: Let's Encrypt turned it down.
        this.checksLeft = 0;
        this.error.set('The certificate could not be issued. Make sure the domain and www both point to your hosting, wait a while, then try again.');
      }
      this.follow();
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  private follow() {
    clearTimeout(this.timer);
    if (this.destroyed || this.checksLeft <= 0) return;
    this.checksLeft--;
    this.timer = setTimeout(() => void this.load(), 5000);
  }

  protected async issue() {
    await this.act(async () => {
      await this.api.issueCertificate(this.accountId());
      this.checksLeft = 36; // three minutes
      this.notice.set('Asked for your certificate. It usually arrives within a minute.');
    });
  }

  protected async setRedirect(enabled: boolean) {
    await this.act(async () => {
      await this.api.setHttpsRedirect(this.accountId(), enabled);
      this.notice.set(enabled ? 'Visitors are now sent to https.' : 'Visitors are no longer sent to https.');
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
}
