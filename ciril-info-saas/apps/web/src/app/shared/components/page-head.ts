import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Portal page header (hx-page-head): H1, subtitle and actions. Where the page sits is shown in the shell's top bar. */
@Component({
  selector: 'ci-page-head',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="hx-page-head">
      <div>
        <h1>{{ title() }}</h1>
        @if (sub()) { <p>{{ sub() }}</p> }
      </div>
      <div class="hx-page-actions"><ng-content /></div>
    </div>
  `,
})
export class PageHead {
  readonly title = input.required<string>();
  readonly sub = input<string>();
  /** Kept so existing pages still compile; the top bar now names the page. */
  readonly crumb = input<string>();
}
