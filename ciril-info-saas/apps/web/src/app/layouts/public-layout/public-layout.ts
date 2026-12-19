import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, type Type, afterNextRender, inject, signal } from '@angular/core';
import { AssistantWidget } from '../../core/assistant/assistant-widget';
import { RouterOutlet } from '@angular/router';
import { PromoBanner } from './promo-banner';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

@Component({
  selector: 'ci-public-layout',
  imports: [NgComponentOutlet, RouterOutlet, PromoBanner, SiteHeader, SiteFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="cx-skip" href="#main">Skip to main content</a>
    <ci-promo-banner />
    <ci-site-header />
    <main id="main" tabindex="-1" class="cx-page">
      <router-outlet />
    </main>
    <ci-site-footer />
    @if (popup(); as p) { <ng-container *ngComponentOutlet="p" /> }
  `,
})
export class PublicLayout {
  /** The landing-page popup is loaded after the page is up, so it never slows the first paint. */
  protected readonly popup = signal<Type<unknown> | null>(null);

  constructor() {
    afterNextRender(() => void import('./promo-popup').then((m) => this.popup.set(m.PromoPopup)));
    // The AI assistant chats with website visitors as guests.
    const assistant = inject(AssistantWidget);
    assistant.mount();
    inject(DestroyRef).onDestroy(() => assistant.unmount());
  }
}
