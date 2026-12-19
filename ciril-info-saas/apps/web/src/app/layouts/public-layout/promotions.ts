import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { RUNTIME_CONFIG } from '../../core/config/runtime-config';

export interface PromoBannerData {
  id: string;
  text: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  couponCode: string | null;
}
export interface PromoPopupData {
  id: string;
  /** When it was last edited (ms). A new version is shown again to people who closed the old one. */
  version: number;
  title: string;
  body: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  couponCode: string | null;
}
export interface ActivePromotions {
  banner: PromoBannerData | null;
  popup: PromoPopupData | null;
}

type Reader = Pick<Storage, 'getItem'> | null | undefined;
type Writer = Pick<Storage, 'setItem'> | null | undefined;

/** Browser storage if it works; blocked or missing storage is simply "no memory", never an error. */
export function sessionStore(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}
export function localStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const read = (s: Reader, key: string) => {
  try {
    return s?.getItem(key) === '1';
  } catch {
    return false;
  }
};
const write = (s: Writer, key: string) => {
  try {
    s?.setItem(key, '1');
  } catch {
    // Storage full or blocked: the promotion may show again next visit, which is harmless.
  }
};

const bannerKey = (id: string) => `ci.promo.banner.${id}`;
const popupKey = (id: string, version: number) => `ci.promo.popup.${id}.${version}`;

export const bannerClosed = (s: Reader, id: string) => read(s, bannerKey(id));
export const closeBanner = (s: Writer, id: string) => write(s, bannerKey(id));
export const popupSeen = (s: Reader, id: string, version: number) => read(s, popupKey(id, version));
export const markPopupSeen = (s: Writer, id: string, version: number) => write(s, popupKey(id, version));

/** A button may open a page here ("/pricing") or an https:// address; the server checks too. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url || url.length > 500 || /\s/.test(url)) return null;
  if (url.startsWith('/')) return url[1] === '/' || url[1] === '\\' ? null : url;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The promotions that are live on the website right now. Fetched once per page load. */
@Injectable({ providedIn: 'root' })
export class PromotionsService {
  private readonly http = inject(HttpClient);
  private requested = false;
  private readonly state = signal<ActivePromotions | null>(null);
  readonly active = this.state.asReadonly();

  async load(): Promise<void> {
    if (this.requested) return;
    this.requested = true;
    try {
      this.state.set(await firstValueFrom(this.http.get<ActivePromotions>(`${RUNTIME_CONFIG.apiBaseUrl}/api/v1/public/promotions/active`)));
    } catch {
      // A promotion that cannot load is not worth breaking the page for.
    }
  }
}
