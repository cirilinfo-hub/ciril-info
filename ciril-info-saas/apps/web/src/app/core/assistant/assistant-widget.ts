import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { type Subscription, filter } from 'rxjs';
import { RUNTIME_CONFIG } from '../config/runtime-config';

/** The AI assistant (ai-agent.cirilinfo.com). Its gateway is allowed in the site's Content-Security-Policy. */
export const ASSISTANT_GATEWAY = 'https://ai-agent.cirilinfo.com';
const APP_ID = 'cirilinfo-site';
const TAG = 'ai-assistant';

interface AssistantElement extends HTMLElement {
  setAuthToken(provider: () => Promise<string>): void;
  setContext(context: { route: string; title: string }): void;
}

/**
 * Where the assistant appears: the public website (as a guest) and the customer portal (acting for the signed-in
 * customer). Never in the admin portal, and not in local development, where the gateway would refuse our tokens.
 */
export const assistantEnabled = (mode = RUNTIME_CONFIG.mode) => mode === 'public' || mode === 'customer';

/**
 * Loads the assistant widget once and shows it. With a token provider it acts for the signed-in customer (the API
 * issues it a short-lived assistant token for the organisation being viewed); without one it chats as a guest.
 * It is told which page the visitor is on as they move around.
 */
@Injectable({ providedIn: 'root' })
export class AssistantWidget {
  private readonly doc = inject(DOCUMENT);
  private readonly router = inject(Router);
  private loading: Promise<void> | null = null;
  private el: AssistantElement | null = null;
  private nav: Subscription | null = null;

  mount(tokenProvider?: () => Promise<string>) {
    if (!assistantEnabled()) return;
    this.unmount();
    const el = this.doc.createElement(TAG) as AssistantElement;
    el.setAttribute('app-id', APP_ID);
    el.setAttribute('gateway-url', ASSISTANT_GATEWAY);
    this.el = el;
    this.doc.body.appendChild(el);

    void this.load()
      .then(() => customElements.whenDefined(TAG))
      .then(() => {
        if (this.el !== el) return; // removed or replaced meanwhile
        if (tokenProvider) el.setAuthToken(tokenProvider);
        this.tellPage(el);
      })
      .catch(() => {
        // The assistant is an extra: if it cannot load, the site works as before.
        el.remove();
        if (this.el === el) this.el = null;
      });

    this.nav = this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      // The page title is set just after navigation ends.
      setTimeout(() => this.el === el && customElements.get(TAG) && this.tellPage(el));
    });
  }

  unmount() {
    this.nav?.unsubscribe();
    this.nav = null;
    this.el?.remove();
    this.el = null;
  }

  private tellPage(el: AssistantElement) {
    el.setContext({ route: this.doc.location.pathname, title: this.doc.title });
  }

  private load(): Promise<void> {
    return (this.loading ??= new Promise<void>((resolve, reject) => {
      const s = this.doc.createElement('script');
      s.type = 'module';
      s.src = `${ASSISTANT_GATEWAY}/widget/ai-assistant.js`;
      s.onload = () => resolve();
      s.onerror = () => {
        this.loading = null; // try again next time
        s.remove();
        reject(new Error('assistant widget failed to load'));
      };
      this.doc.head.appendChild(s);
    }));
  }
}
