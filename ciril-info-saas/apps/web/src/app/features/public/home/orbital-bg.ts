import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';
import { mountOrbital } from './orbital-canvas';

/** Runs the decorative orbital animation on its canvas (browser only), and stops it when the page leaves. */
@Directive({
  selector: 'canvas[ciOrbitalBg]',
  host: { 'aria-hidden': 'true', role: 'presentation' },
})
export class OrbitalBg {
  constructor() {
    const canvas = inject<ElementRef<HTMLCanvasElement>>(ElementRef).nativeElement;
    let stop: (() => void) | undefined;
    afterNextRender(() => {
      try {
        stop = mountOrbital(canvas);
      } catch {
        // Decorative only: the hero stays readable on its black background.
      }
    });
    inject(DestroyRef).onDestroy(() => stop?.());
  }
}
