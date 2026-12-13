import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { Icon } from '../icon/icon';

/**
 * Wraps a password input with a show/hide button:
 * `<ci-password><input class="cf-input" type="password" … /></ci-password>`.
 * The input stays in the parent's template, so its form binding is unaffected. The button's name avoids the word
 * "password" so that finding the field by its label still finds only the field.
 */
@Component({
  selector: 'ci-password',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; position: relative; min-width: 0; }
    :host ::ng-deep input { width: 100%; padding-right: 44px; }
    button {
      position: absolute; top: 50%; right: 4px; transform: translateY(-50%);
      display: grid; place-items: center; width: 36px; height: 36px; padding: 0;
      background: none; border: 0; border-radius: var(--radius-md, 8px); cursor: pointer;
      color: var(--color-text-secondary);
    }
    button:hover { color: var(--color-text-brand); }
  `,
  template: `
    <ng-content />
    <button type="button" [attr.aria-label]="shown() ? 'Hide characters' : 'Show characters'" [attr.title]="shown() ? 'Hide password' : 'Show password'" (click)="toggle()">
      <ci-icon [name]="shown() ? 'eye-off' : 'eye'" [size]="18" />
    </button>
  `,
})
export class Password {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly shown = signal(false);

  protected toggle() {
    const input = this.host.nativeElement.querySelector('input');
    if (!input) return;
    this.shown.update((v) => !v);
    input.type = this.shown() ? 'text' : 'password';
  }
}
