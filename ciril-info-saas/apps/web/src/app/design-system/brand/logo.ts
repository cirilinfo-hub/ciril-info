import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** The Ciril Info logo. Set its size with --logo-h; use onDark on navy backgrounds. */
@Component({
  selector: 'ci-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: inline-flex; flex: none; }
    img { display: block; height: var(--logo-h, 28px); width: auto; }
  `,
  template: `<img [src]="'/brand/' + (mark() ? 'mark' : 'logo') + (onDark() ? '-on-dark' : '') + '.png'" alt="Ciril Info">`,
})
export class Logo {
  readonly onDark = input(false);
  readonly mark = input(false);
}
