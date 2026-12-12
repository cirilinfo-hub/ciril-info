import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toApiError } from '../../../core/api/api-error';
import { AuthService } from '../../../core/auth/auth.service';
import { Dialog } from '../../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../../design-system/forms/field';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import { AdminAnnouncementsApi, type Announcement } from '../admin-announcements.api';
import { AdminPage } from '../shared/admin-page';

const BADGE = { DRAFT: ['cf-badge-neutral', 'Draft'], PUBLISHED: ['cf-badge-success', 'Published'], ARCHIVED: ['cf-badge-warning', 'Archived'] } as const;

/** Write service notices, publish them to every customer's client area, and archive them when they are over. */
@Component({
  selector: 'ci-admin-announcements',
  imports: [DatePipe, ReactiveFormsModule, Dialog, Field, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    .title { max-width: 420px; }
    .title small { display: block; color: var(--color-text-secondary); font-weight: 400; }
    .row-actions { text-align: right; white-space: nowrap; }
    .sends { display: grid; gap: var(--space-3); }
    .pager { display: flex; gap: var(--space-3); align-items: center; margin-top: var(--space-4); }
  `,
  template: `
    <ci-page-head title="Announcements" sub="Service notices every customer sees in the client area: maintenance, price or policy changes.">
      @if (canWrite()) { <button type="button" class="cf-btn cf-btn-primary" (click)="open()"><ci-icon name="plus" [size]="16" />New announcement</button> }
    </ci-page-head>

    @if (toast(); as t) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ t }}</span></div> }
    @if (error() && !editOpen()) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">Announcement</th><th scope="col">Status</th><th scope="col">Published</th><th scope="col">Last day</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (a of rows(); track a.id) {
            <tr>
              <td class="title">{{ a.title }}<small>{{ a.body.length > 110 ? a.body.slice(0, 110) + '…' : a.body }}</small></td>
              <td><span class="cf-badge" [class]="badge[a.status][0]">{{ badge[a.status][1] }}</span></td>
              <td>{{ a.publishedAt ? (a.publishedAt | date: 'd MMM y') : '—' }}</td>
              <td>{{ a.expiresOn ? (a.expiresOn | date: 'd MMM y') : '—' }}</td>
              <td class="row-actions">
                @if (canWrite()) {
                  @if (a.status !== 'PUBLISHED') { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="askPublish(a)" [disabled]="busy()">Publish</button> }
                  @if (a.status === 'PUBLISHED') { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="archive(a)" [disabled]="busy()">Archive</button> }
                  <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="open(a)">Edit</button>
                  @if (a.status !== 'PUBLISHED') { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="deleting.set(a)">Delete</button> }
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="5">@if (loading()) { <span class="ci-skeleton"></span> } @else { No announcements yet. }</td></tr>
          }
        </tbody>
      </table>
    </div>
    @if (pageCount() > 1) {
      <div class="pager">
        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="page() <= 1" (click)="go(page() - 1)">Previous</button>
        <span>Page {{ page() }} of {{ pageCount() }}</span>
        <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="page() >= pageCount()" (click)="go(page() + 1)">Next</button>
      </div>
    }

    @if (editOpen()) {
      <ci-dialog [heading]="editing() ? 'Edit announcement' : 'New announcement'" icon="info" size="md" [dismissable]="false" (closed)="editOpen.set(false)">
        <form id="an-form" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
          <ci-field label="Title" for="an-t" [control]="form.controls.title" [required]="true" errorLabel="a title">
            <input id="an-t" class="cf-input" formControlName="title" maxlength="200" [attr.aria-describedby]="describedBy('an-t', form.controls.title)" />
          </ci-field>
          <ci-field label="Message" for="an-b" [control]="form.controls.body" [required]="true" errorLabel="a message" hint="Plain text. Leave an empty line between paragraphs; start a line with “- ” for a bullet.">
            <textarea id="an-b" class="cf-input" rows="8" formControlName="body" maxlength="5000" [attr.aria-describedby]="describedBy('an-b', form.controls.body, true)"></textarea>
          </ci-field>
          <ci-field label="Last day shown" for="an-d" [control]="form.controls.expiresOn" hint="Optional. It is hidden after this day. Leave empty to keep it until you archive it.">
            <input id="an-d" class="cf-input" type="date" formControlName="expiresOn" [attr.aria-describedby]="describedBy('an-d', form.controls.expiresOn, true)" />
          </ci-field>
        </form>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="editOpen.set(false)">Cancel</button>
          <button type="submit" form="an-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (publishing(); as a) {
      <ci-dialog heading="Publish this announcement?" [description]="a.title" icon="info" (closed)="publishing.set(null)">
        @if (a.notifiedAt) {
          <p>Customers were already notified about this one, so no bell notice or email will be sent again.</p>
        } @else {
          <form class="sends" [formGroup]="sends">
            <label class="cf-check"><input type="checkbox" formControlName="bell" /><span>Show it in every customer’s notification bell</span></label>
            <label class="cf-check"><input type="checkbox" formControlName="email" /><span>Also email the owners and admins of every account</span></label>
          </form>
        }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="publishing.set(null)">Cancel</button>
          <button type="button" class="cf-btn cf-btn-primary" (click)="publish(a)" [disabled]="busy()">{{ busy() ? 'Publishing…' : 'Publish' }}</button>
        </ng-container>
      </ci-dialog>
    }

    @if (deleting(); as a) {
      <ci-dialog heading="Delete this announcement?" [description]="a.title" icon="warning" tone="danger" (closed)="deleting.set(null)">
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="deleting.set(null)">Cancel</button>
          <button type="button" class="cf-btn cf-btn-primary" (click)="remove(a)" [disabled]="busy()">Delete</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class AnnouncementsPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminAnnouncementsApi);
  private readonly auth = inject(AuthService);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly describedBy = describedBy;
  protected readonly badge = BADGE;
  protected readonly canWrite = computed(() => this.auth.can('content:write'));
  protected readonly rows = signal<Announcement[]>([]);
  protected readonly loading = signal(true);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly editOpen = signal(false);
  protected readonly editing = signal<Announcement | null>(null);
  protected readonly publishing = signal<Announcement | null>(null);
  protected readonly deleting = signal<Announcement | null>(null);

  protected readonly form = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(200)]],
    body: ['', [Validators.required, Validators.maxLength(5000)]],
    expiresOn: [''],
  });
  protected readonly sends = this.fb.group({ bell: [true], email: [false] });

  ngOnInit() {
    return this.load();
  }

  private async load() {
    try {
      const r = await this.api.list(this.page());
      this.rows.set(r.data);
      this.pageCount.set(r.meta.pageCount);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected go(p: number) {
    this.page.set(p);
    return this.load();
  }

  protected open(a?: Announcement) {
    this.error.set(null);
    this.editing.set(a ?? null);
    this.form.reset({ title: a?.title ?? '', body: a?.body ?? '', expiresOn: a?.expiresOn ?? '' });
    this.editOpen.set(true);
  }

  protected async save() {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const body = this.form.getRawValue();
    const cur = this.editing();
    const ok = await this.run(async () => {
      if (cur) await this.api.update(cur.id, body);
      else await this.api.create(body);
    });
    if (ok) {
      this.editOpen.set(false);
      this.toast.set('Announcement saved.');
      await this.load();
    }
  }

  protected askPublish(a: Announcement) {
    this.sends.reset();
    this.publishing.set(a);
  }

  protected async publish(a: Announcement) {
    const send = a.notifiedAt ? { bell: false, email: false } : this.sends.getRawValue();
    let sent = { bell: 0, email: 0 };
    const ok = await this.run(async () => {
      sent = (await this.api.publish(a.id, send)).sent;
    });
    this.publishing.set(null);
    if (ok) this.toast.set(sent.email ? `Announcement published. ${sent.email} emails are being sent.` : 'Announcement published.');
    await this.load();
  }

  protected async archive(a: Announcement) {
    if (await this.run(async () => { await this.api.archive(a.id); })) this.toast.set('Announcement archived.');
    await this.load();
  }

  protected async remove(a: Announcement) {
    const ok = await this.run(() => this.api.remove(a.id));
    this.deleting.set(null);
    if (ok) this.toast.set('Announcement deleted.');
    await this.load();
  }
}
