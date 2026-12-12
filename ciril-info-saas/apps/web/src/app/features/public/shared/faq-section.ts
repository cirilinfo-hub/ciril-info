import { AsyncPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs';
import { FaqList } from './faq-list';
import { PublicApi } from './public-api';
import { SectionHead } from './section-head';

/**
 * FAQ section fed by the admin-managed FAQs for one topic. It renders nothing when
 * there are none, rather than showing invented questions.
 */
@Component({
  selector: 'ci-faq-section',
  imports: [AsyncPipe, FaqList, SectionHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    /* Split layout with the decorative picture beside the questions (design reference). */
    .ci-faq-split { display: grid; gap: var(--space-10, 48px); align-items: center; }
    @media (min-width: 1024px) { .ci-faq-split { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-16, 64px); } }
    .ci-faq-art { position: relative; width: 100%; max-width: 480px; margin-inline: auto; aspect-ratio: 1 / 1; }
    @media (max-width: 1023px) { .ci-faq-art { max-width: 360px; } }
    .ci-faq-blob {
      position: absolute; inset: 4% 8% 8% 4%; padding: 10px;
      border-radius: 48% 52% 46% 54% / 52% 44% 56% 48%;
      background: linear-gradient(160deg, #7B78F2, #9C8CF4 35%, #D69CD8 75%, #F4A6C0);
    }
    .ci-faq-blob::before {
      content: ''; position: absolute; inset: 10px; border-radius: inherit;
      background: url('/images/services/digital-marketing.jpg') 26% 50% / cover no-repeat;
    }
  `,
  template: `
    @if (faqs$ | async; as faqs) {
      @if (faqs.length) {
        <section class="cx-section" [class.cx-section--subtle]="subtle()" [attr.aria-labelledby]="hid()">
          @if (withArt()) {
            <div class="cx-container ci-faq-split">
              <div class="ci-faq-art" aria-hidden="true"><div class="ci-faq-blob"></div></div>
              <div>
                <ci-section-head overline="Questions & answers" [title]="title()" [highlight]="highlight()" [headingId]="hid()" />
                <ci-faq-list [items]="faqs" />
              </div>
            </div>
          } @else {
            <div class="cx-container">
              <ci-section-head overline="FAQ" [title]="title()" [highlight]="highlight()" [center]="true" [headingId]="hid()" />
              <ci-faq-list [items]="faqs" />
            </div>
          }
        </section>
      }
    }
  `,
})
export class FaqSection {
  private readonly api = inject(PublicApi);
  readonly topic = input.required<string>();
  readonly title = input('Questions,');
  readonly highlight = input('Answered');
  readonly subtle = input(false);
  /** Show the decorative picture beside the questions. */
  readonly withArt = input(false);
  protected readonly hid = computed(() => `faq-${this.topic()}-h`);
  protected readonly faqs$ = toObservable(this.topic).pipe(switchMap((t) => this.api.faqs(t)));
}
