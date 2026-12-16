import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { RUNTIME_CONFIG } from '../../core/config/runtime-config';
import { PublicApi } from '../../features/public/shared/public-api';
import { FOOTER_HOSTING, FOOTER_LEGAL, FOOTER_SERVICES, MAIN_NAV } from './site-nav';
import { Logo } from '../../design-system/brand/logo';
import { socialLinks } from './site-socials';

/**
 * Site footer. Contact details come from the company profile (system settings)
 * in Phase 3; until they are configured the footer says so instead of inventing them,
 * exactly as the design reference does.
 */
@Component({
  selector: 'ci-site-footer',
  imports: [Logo, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <footer class="cx-footer cx-on-dark">
      <div class="cx-container cx-container--xl">
        <div class="cx-footer-grid">
          <div class="cx-footer-brand">
            <a routerLink="/" class="cx-brand" aria-label="Ciril Info, home"><ci-logo [onDark]="true" /></a>
            <p>
              Ciril Info helps businesses establish, grow and strengthen their digital presence with creative design,
              powerful development, digital marketing, online promotions and reliable domain services.
            </p>
            @if (socials().length) {
              <ul class="cx-socials" aria-label="Social media">
                @for (s of socials(); track s.key) {
                  <li>
                    <a class="cx-social" [href]="s.url" target="_blank" rel="noopener noreferrer" [attr.aria-label]="s.label + ' (opens in a new tab)'" [attr.title]="s.label">
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        @for (d of s.paths; track $index) { <path [attr.d]="d" /> }
                      </svg>
                    </a>
                  </li>
                }
              </ul>
            }
          </div>
          <div>
            <h2>Quick links</h2>
            <ul>
              @for (l of quick; track l.path) { <li><a [routerLink]="l.path">{{ l.label }}</a></li> }
            </ul>
          </div>
          <div>
            <h2>Services</h2>
            <ul>
              @for (l of services; track l.path) { <li><a [routerLink]="l.path">{{ l.label }}</a></li> }
            </ul>
          </div>
          <div>
            <h2>Hosting</h2>
            <ul>
              @for (l of hosting; track l.path) { <li><a [routerLink]="l.path">{{ l.label }}</a></li> }
            </ul>
          </div>
          <div>
            <h2>Contact</h2>
            <ul>
              <li>@if (company()?.email; as v) { <a [href]="'mailto:' + v">{{ v }}</a> } @else { <span class="ph">Email address to be added</span> }</li>
              <li>@if (company()?.phone; as v) { <a [href]="'tel:' + v.replace(' ', '')">{{ v }}</a> } @else { <span class="ph">Phone number to be added</span> }</li>
              <li>@if (company()?.address; as v) { <span>{{ v }}</span> } @else { <span class="ph">Business address to be added</span> }</li>
            </ul>
          </div>
        </div>
        <div class="cx-footer-mark" aria-hidden="true">ciril<b>info</b></div>
        <div class="cx-footer-bottom">
          <span>© {{ year }} Ciril Info. All rights reserved.</span>
          <ul>
            @for (l of legal(); track l.path) { <li><a [routerLink]="l.path">{{ l.label }}</a></li> }
            <li><a [href]="customerPortalUrl + '/login'">Customer Login</a></li>
            <li><a [href]="adminPortalUrl + '/login'">Admin Login</a></li>
          </ul>
        </div>
      </div>
    </footer>
  `,
})
export class SiteFooter {
  protected readonly year = new Date().getFullYear();
  /** The main menu plus the help centre (not in the header menu, which follows the design). */
  protected readonly quick = [...MAIN_NAV.slice(0, -1), { label: 'Help Centre', path: '/help' }, MAIN_NAV[MAIN_NAV.length - 1]!];
  protected readonly services = FOOTER_SERVICES;
  protected readonly hosting = FOOTER_HOSTING;
  private readonly site = toSignal(inject(PublicApi).site());
  protected readonly company = computed(() => this.site()?.company ?? null);
  /** Only legal pages an admin has published are linked. */
  protected readonly legal = computed(() => {
    const published = new Set((this.site()?.legal ?? []).map((l) => l.slug));
    return FOOTER_LEGAL.filter((l) => published.has(l.path.slice(1)));
  });
  protected readonly customerPortalUrl = RUNTIME_CONFIG.customerPortalUrl;
  protected readonly adminPortalUrl = RUNTIME_CONFIG.adminPortalUrl;

  /** Only networks with an address in the company profile are shown. */
  protected readonly socials = computed(() => socialLinks(this.company()));
}
