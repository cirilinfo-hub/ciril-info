import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Motion } from './core/motion/motion';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<router-outlet />`,
})
export class App {
  constructor() {
    const motion = inject(Motion);
    afterNextRender(() => {
      try {
        motion.start();
      } catch {
        // Motion is decoration: if it cannot start, the site works without it.
      }
    });
    inject(DestroyRef).onDestroy(() => motion.stop());
  }
}
