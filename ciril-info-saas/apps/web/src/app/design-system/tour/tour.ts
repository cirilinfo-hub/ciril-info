import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { type TourStep, clampIndex } from './tour-steps';

const PAD = 8;
const CARD_W = 340;

/**
 * A guided tour: dims the page, lights up one thing at a time and explains it. Steps come already filtered (see visibleSteps).
 * Escape, Skip and Done all end it with `finished`. On narrow screens the card is a bottom sheet and nothing is lit up.
 */
@Component({
  selector: 'ci-tour',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (step(); as s) {
      <div class="ci-tour" (keydown)="onKey($event)">
        @if (!narrow() && rect(); as r) {
          <div class="ci-tour-spot" aria-hidden="true" [style.top.px]="r.top - pad" [style.left.px]="r.left - pad" [style.width.px]="r.width + pad * 2" [style.height.px]="r.height + pad * 2"></div>
        } @else {
          <div class="ci-tour-dim" aria-hidden="true"></div>
        }
        <div #card class="ci-tour-card" [class.is-sheet]="narrow()" role="dialog" aria-modal="true" [attr.aria-labelledby]="'ci-tour-t'" [style.top.px]="narrow() ? null : cardTop()" [style.left.px]="narrow() ? null : cardLeft()">
          <p class="ci-tour-count">{{ index() + 1 }} of {{ steps().length }}</p>
          <h2 id="ci-tour-t">{{ s.title }}</h2>
          <p class="ci-tour-body">{{ s.body }}</p>
          <div class="ci-tour-actions">
            <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="finish()">Skip tour</button>
            <span class="ci-tour-nav">
              <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="index() === 0" (click)="go(-1)">Back</button>
              <button #next type="button" class="cf-btn cf-btn-primary cf-btn-sm" (click)="isLast() ? finish() : go(1)">{{ isLast() ? 'Done' : 'Next' }}</button>
            </span>
          </div>
        </div>
        <p class="cx-sr" aria-live="polite">Step {{ index() + 1 }} of {{ steps().length }}: {{ s.title }}. {{ s.body }}</p>
      </div>
    }
  `,
})
export class Tour {
  readonly steps = input.required<readonly TourStep[]>();
  readonly finished = output<void>();

  private readonly doc = inject(DOCUMENT);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private readonly nextBtn = viewChild<ElementRef<HTMLButtonElement>>('next');
  /** What had focus before the tour, so it can be given back. */
  private readonly opener = this.doc.activeElement as HTMLElement | null;
  private done = false;

  protected readonly pad = PAD;
  protected readonly index = signal(0);
  protected readonly rect = signal<DOMRect | null>(null);
  protected readonly narrow = signal(this.isNarrow());
  protected readonly step = computed(() => this.steps()[clampIndex(this.index(), this.steps().length)] ?? null);
  protected readonly isLast = computed(() => this.index() >= this.steps().length - 1);

  protected readonly cardTop = computed(() => {
    const r = this.rect();
    const h = this.view().innerHeight;
    if (!r) return Math.max(16, h / 2 - 90);
    const below = r.bottom + PAD + 12;
    return below + 190 < h ? below : Math.max(16, r.top - PAD - 12 - 190);
  });
  protected readonly cardLeft = computed(() => {
    const r = this.rect();
    const w = this.view().innerWidth;
    const want = r ? r.left : w / 2 - CARD_W / 2;
    return Math.max(16, Math.min(want, w - CARD_W - 16));
  });
  private readonly resize = () => {
    this.narrow.set(this.isNarrow());
    this.measure();
  };

  constructor() {
    const win = this.view();
    win.addEventListener('resize', this.resize);
    win.addEventListener('scroll', this.resize, true);
    inject(DestroyRef).onDestroy(() => {
      win.removeEventListener('resize', this.resize);
      win.removeEventListener('scroll', this.resize, true);
    });
    // Each time the step changes: bring its target into view, measure it, and keep focus on Next.
    effect(() => {
      const s = this.step();
      if (!s) return;
      const el = this.doc.querySelector<HTMLElement>(s.target);
      el?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
      this.measure();
    });
    afterNextRender(() => this.nextBtn()?.nativeElement.focus());
  }

  private view() {
    return this.doc.defaultView ?? window;
  }
  private isNarrow() {
    return !!this.view().matchMedia?.('(max-width: 767px)').matches;
  }
  private measure() {
    const s = this.step();
    const el = s ? this.doc.querySelector<HTMLElement>(s.target) : null;
    this.rect.set(el ? el.getBoundingClientRect() : null);
  }

  protected go(by: number) {
    this.index.update((i) => clampIndex(i + by, this.steps().length));
    queueMicrotask(() => this.nextBtn()?.nativeElement.focus());
  }

  protected finish() {
    if (this.done) return;
    this.done = true;
    this.finished.emit();
    this.opener?.focus?.();
  }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      this.finish();
    } else if (e.key === 'ArrowRight') {
      if (!this.isLast()) this.go(1);
    } else if (e.key === 'ArrowLeft') {
      this.go(-1);
    } else if (e.key === 'Tab') {
      const items = Array.from(this.card()?.nativeElement.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = this.doc.activeElement;
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
}
