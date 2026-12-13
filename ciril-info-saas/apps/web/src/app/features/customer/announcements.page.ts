import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { toApiError } from '../../core/api/api-error';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { AnnouncementsApi, type CustomerAnnouncement } from './announcements.api';

/** Service announcements. The text arrives as blocks and is shown as text, never as HTML. */
@Component({
  selector: 'ci-customer-announcements',
  imports: [DatePipe, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .list { display: grid; gap: var(--space-4); max-width: 760px; }
    article { padding: var(--space-5, 20px) var(--space-6, 24px); }
    h2 { font-size: 1.1rem; margin: 0; }
    time { display: block; color: var(--color-text-secondary); font-size: 13px; margin: 2px 0 var(--space-3); }
    article > :last-child { margin-bottom: 0; }
    .pager { display: flex; gap: var(--space-3); align-items: center; margin-top: var(--space-4); }
    .empty { color: var(--color-text-secondary); }
  `,
  template: `
    <ci-page-head title="Announcements" sub="Maintenance, price and policy news about your services." />
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
    @if (items(); as list) {
      @if (list.length) {
        <div class="list">
          @for (a of list; track a.id) {
            <article class="hx-panel">
              <h2>{{ a.title }}</h2>
              <time [attr.datetime]="a.publishedAt">{{ a.publishedAt | date: 'd MMMM y' }}</time>
              @for (b of a.blocks; track $index) {
                @switch (b.type) {
                  @case ('heading') { <h3>{{ b.text }}</h3> }
                  @case ('paragraph') { <p>{{ b.text }}</p> }
                  @case ('bullets') { <ul>@for (i of b.items; track $index) { <li>{{ i }}</li> }</ul> }
                  @case ('steps') { <ol>@for (i of b.items; track $index) { <li>{{ i }}</li> }</ol> }
                }
              }
            </article>
          }
        </div>
      } @else {
        <p class="empty">No announcements right now.</p>
      }
    } @else if (!error()) {
      <span class="ci-skeleton" style="height:120px;max-width:760px"></span>
    }
    @if (pageCount() > 1) {
      <div class="pager">
        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="page() <= 1" (click)="go(page() - 1)">Newer</button>
        <span>Page {{ page() }} of {{ pageCount() }}</span>
        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="page() >= pageCount()" (click)="go(page() + 1)">Older</button>
      </div>
    }
  `,
})
export class CustomerAnnouncementsPage implements OnInit {
  private readonly api = inject(AnnouncementsApi);
  protected readonly items = signal<CustomerAnnouncement[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);

  ngOnInit() {
    return this.load();
  }

  private async load() {
    try {
      const r = await this.api.list(this.page());
      this.items.set(r.data);
      this.pageCount.set(r.meta.pageCount);
    } catch (e) {
      this.error.set(toApiError(e).message);
    }
  }

  protected go(p: number) {
    this.page.set(p);
    return this.load();
  }
}
