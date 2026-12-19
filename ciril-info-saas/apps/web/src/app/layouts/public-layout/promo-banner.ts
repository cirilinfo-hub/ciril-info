import { ChangeDetectionStrategy, Component, inject, signal, computed } from '@angular/core';
import { Icon } from '../../design-system/icon/icon';
import { PromotionsService, bannerClosed, closeBanner, safeHref, sessionStore } from './promotions';

/** A slim, gently pulsing line above the header. Closing it hides it for the rest of the visit. */
@Component({
  selector: 'ci-promo-banner',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (banner(); as b) {
      <div class="ci-promo-banner" role="region" aria-label="Promotion">
        <span class="ci-promo-text">{{ b.text }}</span>
        @if (b.couponCode) { <span class="ci-promo-code">Code {{ b.couponCode }}</span> }
        @if (href(); as h) { <a class="ci-promo-cta" [href]="h">{{ b.ctaLabel }}</a> }
        <button type="button" class="ci-promo-close" aria-label="Close promotion" (click)="close()"><ci-icon name="close" [size]="16" /></button>
      </div>
    }
  `,
})
export class PromoBanner {
  private readonly promos = inject(PromotionsService);
  /** Remembered for this page even when browser storage is blocked. */
  private readonly closedNow = signal<string | null>(null);

  protected readonly banner = computed(() => {
    const b = this.promos.active()?.banner;
    if (!b || this.closedNow() === b.id || bannerClosed(sessionStore(), b.id)) return null;
    return b;
  });
  protected readonly href = computed(() => {
    const b = this.banner();
    return b?.ctaLabel ? safeHref(b.ctaUrl) : null;
  });

  constructor() {
    void this.promos.load();
  }

  protected close() {
    const b = this.banner();
    if (!b) return;
    closeBanner(sessionStore(), b.id);
    this.closedNow.set(b.id);
  }
}
