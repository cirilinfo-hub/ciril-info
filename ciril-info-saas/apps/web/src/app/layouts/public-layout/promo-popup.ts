import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { Dialog } from '../../design-system/dialogs/dialog';
import { type PromoPopupData, PromotionsService, localStore, markPopupSeen, popupSeen, safeHref } from './promotions';

/** How long the landing page is open before the popup appears. */
export const POPUP_DELAY_MS = 3000;

/** The landing-page popup. Shown once per promotion version in a browser, never over another dialog. */
@Component({
  selector: 'ci-promo-popup',
  imports: [Dialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open(); as p) {
      <ci-dialog [heading]="p.title" icon="tag" size="md" (closed)="close()">
        @if (p.body) { <p class="ci-promo-popup-body">{{ p.body }}</p> }
        @if (p.couponCode) { <p class="ci-promo-popup-code">Use code <strong>{{ p.couponCode }}</strong></p> }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="close()">Not now</button>
          @if (href(); as h) { <a class="cf-btn cf-btn-primary" [href]="h" (click)="close()">{{ p.ctaLabel }}</a> }
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class PromoPopup {
  private readonly promos = inject(PromotionsService);
  private readonly doc = inject(DOCUMENT);
  private readonly router = inject(Router);

  private readonly path = signal(this.pathOf(this.router.url));
  /** Closed on this page load, even if storage could not remember it. */
  private readonly done = signal<string | null>(null);
  protected readonly open = signal<PromoPopupData | null>(null);

  protected readonly href = computed(() => {
    const p = this.open();
    return p?.ctaLabel ? safeHref(p.ctaUrl) : null;
  });

  constructor() {
    void this.promos.load();
    const sub = this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd) this.path.set(this.pathOf(e.urlAfterRedirects));
    });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());

    effect((onCleanup) => {
      const popup = this.promos.active()?.popup;
      if (!popup || this.path() !== '/' || this.done() === popup.id || popupSeen(localStore(), popup.id, popup.version)) {
        this.open.set(null);
        return;
      }
      const timer = setTimeout(() => {
        // Never on top of something the visitor is already dealing with.
        if (this.doc.querySelector('.cf-dialog')) return;
        this.open.set(popup);
      }, POPUP_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  private pathOf(url: string) {
    return url.split(/[?#]/)[0] || '/';
  }

  protected close() {
    const p = this.open();
    if (!p) return;
    markPopupSeen(localStore(), p.id, p.version);
    this.done.set(p.id);
    this.open.set(null);
  }
}
