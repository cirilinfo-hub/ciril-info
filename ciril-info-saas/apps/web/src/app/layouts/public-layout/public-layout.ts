import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { AssistantWidget } from '../../core/assistant/assistant-widget';
import { RouterOutlet } from '@angular/router';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

@Component({
  selector: 'ci-public-layout',
  imports: [RouterOutlet, SiteHeader, SiteFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="cx-skip" href="#main">Skip to main content</a>
    <ci-site-header />
    <main id="main" tabindex="-1" class="cx-page">
      <router-outlet />
    </main>
    <ci-site-footer />
  `,
})
export class PublicLayout {
  constructor() {
    // The AI assistant chats with website visitors as guests.
    const assistant = inject(AssistantWidget);
    assistant.mount();
    inject(DestroyRef).onDestroy(() => assistant.unmount());
  }
}
