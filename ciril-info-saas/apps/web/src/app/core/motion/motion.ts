import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';

type Cleanup = () => void;

/** Numbers in KPI and stat tiles count up once, keeping their format ("1,250+", "99.9%", "₹4,50,000"). */
const COUNT_SEL = '.hx-stat strong, .cf-stat strong';
const NUM = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/s;
/** Cards that get the pointer spotlight. */
const SPOT = '.cx-card, .cx-svc, .cx-work-body, .hx-plan, .hx-stat, .cx-faq-item, .zx-row, .zx-fcard';
/** Long-running loops, paused while off-screen. */
const LOOPS = '.cx-marquee, .ci-hero, .ci-showcase, .ci-faq-art';

/** Throttles a handler to one call per animation frame. */
function perFrame<A extends unknown[]>(fn: (...a: A) => void): (...a: A) => void {
  let queued = false;
  return (...a: A) => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      fn(...a);
    });
  };
}

/** Builds a formatter that writes a number back in the style of the original text. */
export function numberFormat(raw: string): (v: number) => string {
  const dec = (raw.split('.')[1] ?? '').length;
  const indian = /^\d{1,2}(,\d{2})+,\d{3}/.test(raw);
  const grouped = raw.includes(',');
  return (v) =>
    grouped
      ? v.toLocaleString(indian ? 'en-IN' : 'en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
      : v.toFixed(dec);
}

/**
 * The site's motion layer (design reference "mx-motion"), browser only. It never changes Angular-owned classes or
 * structure: it sets data-mx-* attributes and CSS variables that styles/_motion.scss reads, adds a scroll-progress
 * bar, and two decorative spans in the main nav. With reduced motion the CSS keeps everything still.
 */
@Injectable({ providedIn: 'root' })
export class Motion {
  private readonly doc = inject(DOCUMENT);
  private readonly cleanups: Cleanup[] = [];
  private readonly seen = new Map<string, WeakSet<Element>>();
  private started = false;
  private lite = false;
  private reduce?: MediaQueryList;
  private fine?: MediaQueryList;
  private io?: IntersectionObserver;
  private readonly countNodes = new WeakMap<Element, Text>();

  start() {
    const win = this.doc.defaultView;
    if (this.started || !win || typeof win.matchMedia !== 'function' || typeof IntersectionObserver === 'undefined') return;
    this.started = true;
    const html = this.doc.documentElement;
    const nav = win.navigator as Navigator & { connection?: { saveData?: boolean } };
    this.lite = !!nav.connection?.saveData || (!!nav.hardwareConcurrency && nav.hardwareConcurrency <= 2);
    this.reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
    this.fine = win.matchMedia('(hover: hover) and (pointer: fine)');
    html.setAttribute('data-mx', '');
    if (this.lite) html.setAttribute('data-mx-lite', '');

    const bar = this.doc.createElement('div');
    bar.className = 'mx-progress';
    bar.setAttribute('aria-hidden', 'true');
    this.doc.body.appendChild(bar);

    this.io = new IntersectionObserver((entries) => this.onView(entries), { rootMargin: '0px 0px -8% 0px', threshold: 0.15 });

    const rescan = perFrame(() => this.scan());
    const mo = new MutationObserver(rescan);
    mo.observe(this.doc.body, { childList: true, subtree: true });
    this.scan();
    this.setupHeader();
    this.setupPointer();
    this.setupRefilter();

    this.cleanups.push(() => {
      mo.disconnect();
      this.io?.disconnect();
      bar.remove();
      html.removeAttribute('data-mx');
      html.removeAttribute('data-mx-lite');
    });
  }

  stop() {
    while (this.cleanups.length) this.cleanups.pop()!();
    this.started = false;
  }

  private reduced() {
    return !!this.reduce?.matches;
  }

  private once(key: string, el: Element) {
    let set = this.seen.get(key);
    if (!set) this.seen.set(key, (set = new WeakSet()));
    if (set.has(el)) return false;
    set.add(el);
    return true;
  }

  private listen(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions) {
    target.addEventListener(type, fn, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  private scan() {
    const root = this.doc.body;
    this.staggerReveals(root);
    this.watchSteps(root);
    root.querySelectorAll(LOOPS).forEach((el) => this.once('loop', el) && this.io!.observe(el));
    this.prepCounters(root);
    this.setupNav();
  }

  /** Siblings revealed together cascade, up to seven steps. */
  private staggerReveals(root: Element) {
    const parents = new Set<Element>();
    root.querySelectorAll('.cx-reveal').forEach((el) => this.once('reveal', el) && el.parentElement && parents.add(el.parentElement));
    parents.forEach((p) => {
      let i = 0;
      for (const c of Array.from(p.children)) if (c.classList.contains('cx-reveal')) (c as HTMLElement).style.setProperty('--mx-i', String(Math.min(i++, 6)));
    });
  }

  private watchSteps(root: Element) {
    root.querySelectorAll('.cx-steps').forEach((ol) => {
      if (!this.once('steps', ol)) return;
      ol.querySelectorAll<HTMLElement>('.cx-step').forEach((li, i) => li.style.setProperty('--mx-i', String(i)));
      if (this.reduced()) ol.setAttribute('data-mx-in', '');
      else this.io!.observe(ol);
    });
  }

  private onView(entries: IntersectionObserverEntry[]) {
    for (const e of entries) {
      const el = e.target;
      if (el.matches('.cx-steps')) {
        if (e.isIntersecting) {
          el.setAttribute('data-mx-in', '');
          this.io!.unobserve(el);
        }
      } else if (el.hasAttribute('data-mx-count')) {
        if (e.isIntersecting) {
          this.io!.unobserve(el);
          this.countUp(el);
        }
      } else {
        el.toggleAttribute('data-mx-off', !e.isIntersecting);
      }
    }
  }

  private prepCounters(root: Element) {
    root.querySelectorAll(COUNT_SEL).forEach((el) => {
      if (!this.once('count', el) || el.closest('.cx-sr')) return;
      const node = Array.from(el.childNodes).find((n): n is Text => n.nodeType === 3 && !!n.nodeValue?.trim());
      if (!node || !NUM.test(node.nodeValue!.trim())) return;
      el.setAttribute('data-mx-count', '');
      this.countNodes.set(el, node);
      if (!this.reduced()) this.io!.observe(el);
    });
  }

  /** Counts up once. If Angular rewrites the text meanwhile, Angular wins and the count stops. */
  private countUp(el: Element) {
    const node = this.countNodes.get(el);
    if (!node?.isConnected) return;
    const final = node.nodeValue ?? '';
    const m = final.trim().match(NUM);
    if (!m) return;
    const target = parseFloat(m[2]!.replace(/,/g, ''));
    if (!isFinite(target) || target === 0) return;
    const lead = final.match(/^\s*/)![0];
    const tail = final.match(/\s*$/)![0];
    const fmt = numberFormat(m[2]!);
    const dec = (m[2]!.split('.')[1] ?? '').length;
    const dur = Math.min(1400, 700 + Math.log10(target + 1) * 180);
    let written = final;
    let start = 0;
    el.setAttribute('aria-label', final.trim()); // screen readers get the real value straight away
    const frame = (now: number) => {
      if (node.nodeValue !== written) return void el.removeAttribute('aria-label');
      start ||= now;
      const t = Math.min(1, (now - start) / dur);
      const v = Math.round(target * (1 - Math.pow(1 - t, 4)) * 10 ** dec) / 10 ** dec;
      written = t >= 1 ? final : lead + m[1] + fmt(v) + m[3] + tail;
      node.nodeValue = written;
      if (t < 1) requestAnimationFrame(frame);
      else el.removeAttribute('aria-label');
    };
    requestAnimationFrame(frame);
  }

  /** Main nav: a pill follows the pointer, and one underline slides to the current page. */
  private setupNav() {
    const nav = this.doc.querySelector<HTMLElement>('.cx-header .cx-nav');
    if (!nav || !this.once('nav', nav)) return;
    const pill = this.doc.createElement('span');
    pill.className = 'mx-nav-pill';
    pill.setAttribute('aria-hidden', 'true');
    const line = this.doc.createElement('span');
    line.className = 'mx-nav-line';
    line.setAttribute('aria-hidden', 'true');
    nav.append(pill, line);
    const place = (mark: HTMLElement, a: Element, padX: number) => {
      const r = a.getBoundingClientRect();
      const nr = nav.getBoundingClientRect();
      mark.style.width = `${r.width + padX * 2}px`;
      mark.style.transform = `translateX(${r.left - nr.left - padX}px)`;
    };
    const syncActive = () => {
      if (!nav.isConnected) return;
      const a = nav.querySelector('.cx-navlink[aria-current="page"]');
      line.style.opacity = a ? '1' : '0';
      if (a) place(line, a, 0);
    };
    nav.addEventListener('pointerover', (e) => {
      const a = (e.target as Element).closest?.('.cx-navlink');
      if (!a) return;
      if (!nav.hasAttribute('data-mx-hover')) {
        pill.style.transition = 'none';
        place(pill, a, 12);
        void pill.offsetWidth;
        pill.style.transition = '';
      }
      place(pill, a, 12);
      nav.setAttribute('data-mx-hover', '');
    });
    nav.addEventListener('pointerleave', () => nav.removeAttribute('data-mx-hover'));
    const mo = new MutationObserver(syncActive);
    mo.observe(nav, { attributes: true, subtree: true, attributeFilter: ['aria-current'] });
    this.cleanups.push(() => mo.disconnect());
    this.listen(this.doc.defaultView!, 'resize', perFrame(syncActive));
    void this.doc.fonts?.ready.then(syncActive);
    syncActive();
  }

  /** The public header slides away while scrolling down a long page, and comes back on scrolling up. */
  private setupHeader() {
    const win = this.doc.defaultView!;
    let lastY = win.scrollY;
    this.listen(
      win,
      'scroll',
      perFrame(() => {
        const h = this.doc.querySelector('.cx-header');
        if (!h) return;
        const y = win.scrollY;
        const menuOpen = h.querySelector('.cx-menu-btn[aria-expanded="true"]');
        const hide = !this.lite && !this.reduced() && y > 480 && y > lastY + 4 && !menuOpen && !h.contains(this.doc.activeElement);
        if (hide) h.setAttribute('data-mx-hide', '');
        else if (y < lastY - 4 || y <= 480) h.removeAttribute('data-mx-hide');
        lastY = y;
      }),
      { passive: true },
    );
    // Keyboard users tabbing into a hidden header bring it back.
    this.listen(this.doc, 'focusin', (e) => (e.target as Element).closest?.('.cx-header')?.removeAttribute('data-mx-hide'));
  }

  /** A soft light follows the pointer across cards (mouse or trackpad only). */
  private setupPointer() {
    this.listen(
      this.doc,
      'pointermove',
      perFrame((e: Event) => {
        if (!this.fine?.matches || this.lite || this.reduced()) return;
        const pe = e as PointerEvent;
        const card = (pe.target as Element).closest?.<HTMLElement>(SPOT);
        if (!card) return;
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx-x', `${(pe.clientX - r.left).toFixed(0)}px`);
        card.style.setProperty('--mx-y', `${(pe.clientY - r.top).toFixed(0)}px`);
        card.setAttribute('data-mx-spot', '');
      }),
      { passive: true },
    );
  }

  /** Our-work filter: the results play their entrance again when the filter changes. */
  private setupRefilter() {
    this.listen(this.doc, 'click', (e) => {
      const b = (e.target as Element).closest?.('.cf-seg button');
      if (!b || this.reduced()) return;
      const grid = b.closest('section')?.querySelector('.cx-work-grid');
      if (!grid) return;
      grid.removeAttribute('data-mx-refilter');
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          grid.setAttribute('data-mx-refilter', '');
          setTimeout(() => grid.removeAttribute('data-mx-refilter'), 900);
        }),
      );
    });
  }
}
