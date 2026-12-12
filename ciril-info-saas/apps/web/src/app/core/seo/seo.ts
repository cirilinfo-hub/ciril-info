import { DOCUMENT, Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { type RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { RUNTIME_CONFIG } from '../config/runtime-config';

/** Used where a page has nothing better of its own (same text as index.html). */
export const DEFAULT_DESCRIPTION =
  'Ciril Info helps businesses build, host and grow online: website design and development, web hosting, domains, business email, SEO and digital marketing.';

/** The one address search engines should index for a page: the public site, without query or trailing slash. */
export function canonicalUrl(publicUrl: string, path: string): string {
  const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '');
  return `${publicUrl.replace(/\/+$/, '')}${clean || '/'}`;
}

/** Title, description, canonical link and share tags of the current page. */
@Injectable({ providedIn: 'root' })
export class Seo {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);

  page(title: string, description?: string | null) {
    const text = description?.trim() || DEFAULT_DESCRIPTION;
    this.title.setTitle(title);
    this.meta.updateTag({ name: 'description', content: text });
    this.meta.updateTag({ property: 'og:title', content: title });
    this.meta.updateTag({ property: 'og:description', content: text });
    this.meta.updateTag({ property: 'og:type', content: 'website' });
    this.canonical();
  }

  canonical() {
    const href = canonicalUrl(RUNTIME_CONFIG.publicUrl, this.document.location.pathname);
    let link = this.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = this.document.createElement('link');
      link.rel = 'canonical';
      this.document.head.appendChild(link);
    }
    link.href = href;
    this.meta.updateTag({ property: 'og:url', content: href });
  }
}

/** Applies each route's title and `data.description`. Routes without a title set both from their own content. */
@Injectable({ providedIn: 'root' })
export class SeoTitleStrategy extends TitleStrategy {
  private readonly seo = inject(Seo);

  override updateTitle(snapshot: RouterStateSnapshot) {
    const title = this.buildTitle(snapshot);
    if (!title) return this.seo.canonical();
    let route = snapshot.root;
    while (route.firstChild) route = route.firstChild;
    this.seo.page(title, route.data['description'] as string | undefined);
  }
}
