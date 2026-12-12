import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toApiError } from '../../../core/api/api-error';
import { AuthService } from '../../../core/auth/auth.service';
import { Dialog } from '../../../design-system/dialogs/dialog';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import {
  AdminSalesApi, INQUIRY_STATUS, QUOTE_STATUS, type Inquiry, type InquiryDetail, type InquiryStatus, type StaffRef, istToday, staffName,
} from '../admin-sales.api';
import { COUNTRIES } from '../../../core/markets/markets';
import { AdminPage } from '../shared/admin-page';

const STATUSES: { key: InquiryStatus | ''; label: string }[] = [
  { key: '', label: 'All' },
  ...(Object.keys(INQUIRY_STATUS) as InquiryStatus[]).map((k) => ({ key: k, label: INQUIRY_STATUS[k].label })),
];

@Component({
  selector: 'ci-admin-inquiries',
  imports: [DatePipe, RouterLink, Dialog, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .tabs, .filters { display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center; margin-bottom: var(--space-3); }
    .filters { margin-bottom: var(--space-4); }
    .filters .search { flex: 1 1 220px; max-width: 320px; }
    .who small, td small { display: block; color: var(--color-text-secondary); font-weight: 400; }
    .msg { max-width: 320px; color: var(--color-text-secondary); }
    .due { color: var(--error-700); font-weight: 600; }
    .row-actions { text-align: right; white-space: nowrap; }
    .cols { display: grid; gap: var(--space-5); grid-template-columns: 1fr; }
    @media (min-width: 900px) { .cols { grid-template-columns: 3fr 2fr; } }
    dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-5); margin: 0 0 var(--space-4); }
    dt { color: var(--color-text-secondary); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .body { white-space: pre-wrap; background: var(--color-bg-page); border-radius: var(--radius-md, 12px); padding: var(--space-4); margin: 0 0 var(--space-4); }
    h3 { font-size: 15px; margin: var(--space-4) 0 var(--space-2); }
    .panel { display: grid; gap: var(--space-3); align-content: start; }
    .panel label { display: grid; gap: var(--space-1); font-size: 14px; font-weight: 600; }
    .inline { display: flex; gap: var(--space-2); align-items: end; flex-wrap: wrap; }
    .notes { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
    .notes li { border-left: 3px solid var(--color-border-subtle); padding-left: var(--space-3); }
    .notes p { margin: 0; white-space: pre-wrap; }
    .notes small { color: var(--color-text-secondary); }
    textarea.cf-input { min-height: 72px; }
    .box { border: 1px solid var(--color-border-subtle); border-radius: var(--radius-md, 12px); padding: var(--space-4); display: grid; gap: var(--space-3); }
    .two { display: grid; gap: var(--space-3); grid-template-columns: 1fr 1fr; }
    .quotes { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
    .pager { display: flex; gap: var(--space-3); align-items: center; justify-content: flex-end; margin-top: var(--space-4); }
  `,
  template: `
    <ci-page-head title="Enquiries" sub="Messages from the website contact form. Assign them, plan the next follow-up, keep notes of each conversation, and turn them into customers and quotes." />

    @if (toast(); as t) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ t }}</span></div> }
    @if (error() && !selected(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    <div class="tabs" role="group" aria-label="Filter by status">
      @for (s of statuses; track s.key) {
        <button type="button" class="cf-btn cf-btn-sm" [class.cf-btn-primary]="status() === s.key" [class.cf-btn-secondary]="status() !== s.key" [attr.aria-pressed]="status() === s.key" (click)="setFilter({ status: s.key })">
          {{ s.label }}@if (s.key && counts()[s.key]; as n) { ({{ n }}) }
        </button>
      }
    </div>
    <div class="filters" role="group" aria-label="More filters">
      <button type="button" class="cf-btn cf-btn-sm" [class.cf-btn-primary]="due()" [class.cf-btn-secondary]="!due()" [attr.aria-pressed]="due()" (click)="setFilter({ due: !due() })"><ci-icon name="clock" [size]="16" />Follow-up due ({{ dueCount() }})</button>
      <button type="button" class="cf-btn cf-btn-sm" [class.cf-btn-primary]="assigned() === 'me'" [class.cf-btn-secondary]="assigned() !== 'me'" [attr.aria-pressed]="assigned() === 'me'" (click)="setFilter({ assigned: assigned() === 'me' ? '' : 'me' })">Mine</button>
      <button type="button" class="cf-btn cf-btn-sm" [class.cf-btn-primary]="assigned() === 'none'" [class.cf-btn-secondary]="assigned() !== 'none'" [attr.aria-pressed]="assigned() === 'none'" (click)="setFilter({ assigned: assigned() === 'none' ? '' : 'none' })">Unassigned</button>
      <div class="search">
        <label for="inq-search" class="cx-sr">Search enquiries</label>
        <input id="inq-search" class="cf-input" type="search" placeholder="Name, email, company or message" [value]="search()" (input)="onSearch($any($event.target).value)" />
      </div>
    </div>

    <div class="cf-table-wrap">
      <table class="cf-table">
        <thead><tr><th scope="col">From</th><th scope="col">Message</th><th scope="col">Assigned</th><th scope="col">Follow up</th><th scope="col">Status</th><th scope="col"><span class="cx-sr">Actions</span></th></tr></thead>
        <tbody>
          @for (q of rows(); track q.id) {
            <tr>
              <td class="who">{{ q.name }}<small>{{ q.company ? q.company + ' · ' : '' }}{{ q.email }}</small></td>
              <td class="msg">{{ q.service ? q.service + ' — ' : '' }}{{ q.message.length > 80 ? q.message.slice(0, 80) + '…' : q.message }}<small>{{ q.createdAt | date: 'd MMM y, h:mm a' }}</small></td>
              <td>{{ staffName(q.assignedTo) || '—' }}</td>
              <td>@if (q.nextFollowUpOn) { <span [class.due]="isDue(q)">{{ q.nextFollowUpOn | date: 'd MMM y' }}</span> } @else { — }</td>
              <td><span class="cf-badge" [class]="'cf-badge ' + badge(q.status)">{{ label(q.status) }}</span>@if (q.tenant) { <small>Customer: {{ q.tenant.name }}</small> }</td>
              <td class="row-actions"><button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="open(q.id)">Open</button></td>
            </tr>
          } @empty {
            <tr><td colspan="6">@if (loading()) { <span class="ci-skeleton"></span> } @else { No enquiries here. }</td></tr>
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

    @if (selected(); as q) {
      <ci-dialog [heading]="q.name + (q.company ? ' · ' + q.company : '')" [description]="'Received ' + (q.createdAt | date: 'd MMM y, h:mm a')" icon="inbox" size="lg" [dismissable]="false" (closed)="close()">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        <div class="cols">
          <div>
            <dl>
              <dt>Email</dt><dd><a [href]="'mailto:' + q.email">{{ q.email }}</a></dd>
              @if (q.phone) { <dt>Phone</dt><dd><a [href]="'tel:' + q.phone.replace(' ', '')">{{ q.phone }}</a></dd> }
              @if (q.service) { <dt>Service</dt><dd>{{ q.service }}</dd> }
              @if (q.budget) { <dt>Budget</dt><dd>{{ q.budget }}</dd> }
            </dl>
            <p class="body">{{ q.message }}</p>

            <h3>Notes</h3>
            @if (canWrite()) {
              <div class="inline" style="margin-bottom:var(--space-3)">
                <label for="inq-note" class="cx-sr">New note</label>
                <textarea id="inq-note" class="cf-input" style="flex:1 1 100%" maxlength="4000" placeholder="What was discussed, what was promised, what happens next" [value]="note()" (input)="note.set($any($event.target).value)"></textarea>
                <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy() || !note().trim()" (click)="addNote(q)">Add note</button>
              </div>
            }
            <ul class="notes">
              @for (n of q.notes; track n.id) {
                <li><p>{{ n.body }}</p><small>{{ staffName(n.author) || 'Former staff' }} · {{ n.createdAt | date: 'd MMM y, h:mm a' }}</small></li>
              } @empty { <li><small>No notes yet.</small></li> }
            </ul>
          </div>

          <div class="panel">
            @if (canWrite()) {
              <label>Status
                <select class="cf-input" [value]="q.status" (change)="patch(q, { status: $any($event.target).value })" [disabled]="busy()">
                  @for (s of statuses.slice(1); track s.key) { <option [value]="s.key">{{ s.label }}</option> }
                </select>
              </label>
              <label>Assigned to
                <select class="cf-input" [value]="q.assignedTo?.id ?? ''" (change)="patch(q, { assignedToId: $any($event.target).value || null })" [disabled]="busy()">
                  <option value="">Nobody</option>
                  @for (s of staff(); track s.id) { <option [value]="s.id">{{ staffName(s) }}{{ s.id === me() ? ' (you)' : '' }}</option> }
                </select>
              </label>
              <div class="inline">
                <label style="flex:1">Next follow-up
                  <input class="cf-input" type="date" [min]="today" [value]="q.nextFollowUpOn ?? ''" (change)="patch(q, { nextFollowUpOn: $any($event.target).value || null })" [disabled]="busy()" />
                </label>
                @if (q.nextFollowUpOn) { <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [disabled]="busy()" (click)="patch(q, { nextFollowUpOn: null })">Clear</button> }
              </div>
              <p class="cf-help" style="margin:0">On that day {{ q.assignedTo ? staffName(q.assignedTo) : 'everyone who handles enquiries' }} gets a reminder.</p>
            } @else {
              <dl><dt>Status</dt><dd>{{ label(q.status) }}</dd><dt>Assigned</dt><dd>{{ staffName(q.assignedTo) || 'Nobody' }}</dd><dt>Follow up</dt><dd>{{ q.nextFollowUpOn ? (q.nextFollowUpOn | date: 'd MMM y') : '—' }}</dd></dl>
            }

            <h3>Customer</h3>
            @if (q.tenant; as t) {
              <p style="margin:0"><strong>{{ t.name }}</strong>@if (t.customerAccount) { <br /><small>{{ t.customerAccount.accountNo }} · {{ t.customerAccount.billingEmail }}</small> }</p>
            } @else if (canConvert()) {
              @if (q.matches.length) {
                <p class="cf-help" style="margin:0">Already a customer with this email:</p>
                @for (m of q.matches; track m.id) {
                  <div class="inline"><span style="flex:1">{{ m.name }}@if (m.customerAccount) { <small>{{ m.customerAccount.accountNo }}</small> }</span><button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy()" (click)="link(q, m.id)">Link</button></div>
                }
              }
              @if (!converting()) {
                <button type="button" class="cf-btn cf-btn-secondary" (click)="startConvert(q)"><ci-icon name="building" [size]="16" />Create customer account</button>
              } @else {
                <form class="box" (submit)="$event.preventDefault(); convert(q)">
                  <label>Organisation name<input class="cf-input" required [value]="org()" (input)="org.set($any($event.target).value)" /></label>
                  <div class="two">
                    <label>First name<input class="cf-input" required [value]="first()" (input)="first.set($any($event.target).value)" /></label>
                    <label>Last name<input class="cf-input" required [value]="last()" (input)="last.set($any($event.target).value)" /></label>
                  </div>
                  <label>Owner email<input class="cf-input" type="email" required [value]="ownerEmail()" (input)="ownerEmail.set($any($event.target).value)" /></label>
                  <label>Country (sets their currency)
                    <select class="cf-input" [value]="convCountry()" (change)="convCountry.set($any($event.target).value)">@for (c of countries; track c.code) { <option [value]="c.code">{{ c.name }} ({{ c.currency }})</option> }</select>
                  </label>
                  <p class="cf-help" style="margin:0">They get an email invitation to set their password. Someone who already has a login is added straight away.</p>
                  <div class="inline"><button type="submit" class="cf-btn cf-btn-primary cf-btn-sm" [disabled]="busy()">Create and invite</button><button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="converting.set(false)">Cancel</button></div>
                </form>
              }
            } @else {
              <p class="cf-help" style="margin:0">Not a customer yet.</p>
            }

            <h3>Quotes</h3>
            <ul class="quotes">
              @for (x of q.quotes; track x.id) {
                <li><a [routerLink]="auth.link('/quotes/' + x.id)">{{ x.number }}</a> · {{ x.title }} <span class="cf-badge" [class]="'cf-badge ' + quoteBadge(x.status).cls">{{ quoteBadge(x.status).label }}</span></li>
              } @empty { <li><small>None yet.</small></li> }
            </ul>
            @if (canQuote()) {
              @if (q.tenant) {
                <a class="cf-btn cf-btn-primary" [routerLink]="auth.link('/quotes/new')" [queryParams]="{ tenantId: q.tenant.id, inquiryId: q.id }"><ci-icon name="plus" [size]="16" />New quote</a>
              } @else { <p class="cf-help" style="margin:0">Link or create the customer first, then write a quote.</p> }
            }
          </div>
        </div>
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-primary" (click)="close()">Done</button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class InquiriesPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminSalesApi);
  protected readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly statuses = STATUSES;
  protected readonly staffName = staffName;
  protected readonly today = istToday();
  protected readonly canWrite = computed(() => this.auth.can('inquiries:write'));
  protected readonly canConvert = computed(() => this.auth.can('inquiries:write') && this.auth.can('tenants:write'));
  protected readonly canQuote = computed(() => this.auth.can('billing:write'));
  protected readonly me = computed(() => this.auth.me()?.user.id ?? null);

  protected readonly rows = signal<Inquiry[]>([]);
  protected readonly counts = signal<Partial<Record<InquiryStatus, number>>>({});
  protected readonly dueCount = signal(0);
  protected readonly status = signal<InquiryStatus | ''>('');
  protected readonly assigned = signal<'me' | 'none' | ''>('');
  protected readonly due = signal(false);
  protected readonly search = signal('');
  protected readonly page = signal(1);
  protected readonly pageCount = signal(1);
  protected readonly loading = signal(true);
  protected readonly selected = signal<InquiryDetail | null>(null);
  protected readonly staff = signal<StaffRef[]>([]);
  protected readonly note = signal('');
  protected readonly converting = signal(false);
  protected readonly org = signal('');
  protected readonly first = signal('');
  protected readonly last = signal('');
  protected readonly ownerEmail = signal('');
  protected readonly convCountry = signal('IN');
  protected readonly countries = COUNTRIES;
  private timer?: ReturnType<typeof setTimeout>;

  async ngOnInit() {
    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('due') === 'true') this.due.set(true);
    if (qp.get('assigned') === 'me') this.assigned.set('me');
    await this.load();
    const open = qp.get('open');
    if (open) await this.open(open);
  }

  protected badge = (s: InquiryStatus) => INQUIRY_STATUS[s].cls;
  protected label = (s: InquiryStatus) => INQUIRY_STATUS[s].label;
  protected quoteBadge = (s: keyof typeof QUOTE_STATUS) => QUOTE_STATUS[s];
  protected isDue = (q: Inquiry) => !!q.nextFollowUpOn && q.nextFollowUpOn <= this.today && ['NEW', 'CONTACTED', 'QUALIFIED'].includes(q.status);

  protected setFilter(f: { status?: InquiryStatus | ''; assigned?: 'me' | 'none' | ''; due?: boolean }) {
    if (f.status !== undefined) this.status.set(f.status);
    if (f.assigned !== undefined) this.assigned.set(f.assigned);
    if (f.due !== undefined) this.due.set(f.due);
    this.page.set(1);
    return this.load();
  }
  protected onSearch(v: string) {
    this.search.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.setFilter({}), 300);
  }
  protected go(p: number) {
    this.page.set(p);
    return this.load();
  }

  private async load() {
    this.loading.set(true);
    try {
      const r = await this.api.inquiries({ page: this.page(), status: this.status(), search: this.search(), assigned: this.assigned(), due: this.due() });
      this.rows.set(r.data);
      this.counts.set(r.counts);
      this.dueCount.set(r.due);
      this.pageCount.set(r.meta.pageCount);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected async open(id: string) {
    this.error.set(null);
    this.converting.set(false);
    this.note.set('');
    try {
      const [detail, staff] = await Promise.all([this.api.inquiry(id), this.staff().length || !this.canWrite() ? Promise.resolve(this.staff()) : this.api.assignees()]);
      this.staff.set(staff);
      this.selected.set(detail);
    } catch (e) {
      this.error.set(toApiError(e).message);
    }
  }

  protected close() {
    this.selected.set(null);
    this.error.set(null);
    // Drop ?open= so a refresh does not reopen it.
    if (this.route.snapshot.queryParamMap.has('open')) void this.router.navigate([], { queryParams: { open: null }, queryParamsHandling: 'merge', replaceUrl: true });
    void this.load();
  }

  private async refresh(id: string) {
    this.selected.set(await this.api.inquiry(id));
  }

  protected async patch(q: InquiryDetail, body: Parameters<AdminSalesApi['updateInquiry']>[1]) {
    const ok = await this.run(() => this.api.updateInquiry(q.id, body));
    if (ok) await this.refresh(q.id);
  }

  protected async addNote(q: InquiryDetail) {
    const ok = await this.run(() => this.api.addNote(q.id, this.note().trim()).then(() => undefined));
    if (ok) {
      this.note.set('');
      await this.refresh(q.id);
    }
  }

  protected startConvert(q: InquiryDetail) {
    const [first, ...rest] = q.name.trim().split(/\s+/);
    this.org.set(q.company || q.name);
    this.first.set(first ?? '');
    this.last.set(rest.join(' ') || '-');
    this.ownerEmail.set(q.email);
    this.converting.set(true);
  }

  protected async convert(q: InquiryDetail) {
    const ok = await this.run(async () => {
      const r = await this.api.convert(q.id, { organisationName: this.org().trim(), owner: { email: this.ownerEmail().trim(), firstName: this.first().trim(), lastName: this.last().trim() }, phone: q.phone, country: this.convCountry() });
      this.toast.set(r.ownerInvited ? `Customer created. ${this.ownerEmail().trim()} has been invited to set a password.` : 'Customer created. The owner already had a login and was added.');
    });
    if (ok) {
      this.converting.set(false);
      await this.refresh(q.id);
    }
  }

  protected async link(q: InquiryDetail, tenantId: string) {
    const ok = await this.run(() => this.api.convert(q.id, { tenantId }).then(() => undefined));
    if (ok) {
      this.toast.set('Enquiry linked to the customer.');
      await this.refresh(q.id);
    }
  }
}
