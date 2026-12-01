import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toApiError } from '../../../core/api/api-error';
import { AuthService } from '../../../core/auth/auth.service';
import { Dialog } from '../../../design-system/dialogs/dialog';
import { Icon } from '../../../design-system/icon/icon';
import { PageHead } from '../../../shared/components/page-head';
import { money } from '../../customer/billing.api';
import { AdminOpsApi } from '../admin-ops.api';
import {
  AdminSalesApi, CYCLES, QUOTE_STATUS, type CustomerOption, type QuoteBody, type QuoteDetail, type RecurringCycle, every, istToday, staffName,
} from '../admin-sales.api';
import { AdminPage } from '../shared/admin-page';

interface Line { description: string; sacCode: string; quantity: string; unitPrice: string; recurring: boolean }
const blank = (): Line => ({ description: '', sacCode: '', quantity: '1', unitPrice: '', recurring: false });
const paise = (v: string) => Math.round(Number(v) * 100);

/**
 * One quote: a form while it is a draft (create or edit), a read-only view once it has been sent. Totals are worked out
 * here as a preview; the server recomputes them with the default GST rate when the customer accepts.
 */
@Component({
  selector: 'ci-admin-quote-edit',
  imports: [DatePipe, RouterLink, Dialog, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .card { border: 1px solid var(--color-border-subtle); max-width: 960px; margin-bottom: var(--space-5); display: grid; gap: var(--space-4); }
    label.f { display: grid; gap: var(--space-1); font-size: 14px; font-weight: 600; }
    .two { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
    @media (min-width: 640px) { .two { grid-template-columns: 1fr 1fr; } }
    .picker { display: grid; gap: var(--space-2); }
    .opts { list-style: none; margin: 0; padding: 0; border: 1px solid var(--color-border-subtle); border-radius: var(--radius-md, 8px); max-height: 220px; overflow: auto; }
    .opts button { width: 100%; text-align: left; background: none; border: 0; padding: var(--space-2) var(--space-3); cursor: pointer; }
    .opts button:hover, .opts button:focus-visible { background: var(--color-bg-page); }
    .opts small, td small { color: var(--color-text-secondary); display: block; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: left; color: var(--color-text-secondary); font-weight: 600; padding: var(--space-2) var(--space-2) var(--space-2) 0; }
    td { padding: var(--space-2) var(--space-2) var(--space-2) 0; border-top: 1px solid var(--color-border-subtle); vertical-align: top; }
    .r { text-align: right; white-space: nowrap; }
    .num { width: 80px; }
    .price { width: 130px; }
    .sac { width: 110px; }
    .totals { justify-self: end; min-width: 300px; }
    .totals div { display: flex; justify-content: space-between; gap: var(--space-5); padding: var(--space-1) 0; }
    .totals .big { font-weight: 700; font-size: 16px; border-top: 1px solid var(--color-border-subtle); padding-top: var(--space-2); }
    .actions { display: flex; gap: var(--space-3); flex-wrap: wrap; }
    dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-5); margin: 0; }
    dt { color: var(--color-text-secondary); }
    dd { margin: 0; }
    .notes { white-space: pre-wrap; background: var(--color-bg-page); border-radius: var(--radius-md, 12px); padding: var(--space-4); margin: 0; }
  `,
  template: `
    <ci-page-head [title]="heading()" crumb="Quote">
      <a class="cf-btn cf-btn-secondary" [routerLink]="auth.link('/quotes')">All quotes</a>
    </ci-page-head>
    @if (toast(); as t) { <div class="cf-alert cf-alert-success" role="status"><ci-icon name="check-circle" /><span>{{ t }}</span></div> }
    @if (error() && !confirm(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ error() }}</span></div> }

    @if (loading()) {
      <span class="ci-skeleton"></span>
    } @else if (editable()) {
      <form class="cf-card card" (submit)="$event.preventDefault(); save(false)" novalidate>
        @if (!quote()) {
          <div class="picker">
            <span class="f" style="font-weight:600;font-size:14px">Customer</span>
            @if (customer(); as c) {
              <div class="actions" style="align-items:center"><strong>{{ c.name }}</strong>@if (c.customerAccount) { <small>{{ c.customerAccount.accountNo }} · {{ c.customerAccount.billingEmail }}</small> }<button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="customer.set(null)">Change</button></div>
            } @else {
              <label for="qt-cust" class="cx-sr">Find a customer</label>
              <input id="qt-cust" class="cf-input" type="search" placeholder="Search by name, account number or email" [value]="custSearch()" (input)="findCustomers($any($event.target).value)" />
              <ul class="opts" role="list">
                @for (c of options(); track c.id) {
                  <li><button type="button" (click)="pick(c)">{{ c.name }}@if (c.customerAccount) { <small>{{ c.customerAccount.accountNo }} · {{ c.customerAccount.billingEmail }}</small> }</button></li>
                } @empty { <li style="padding:var(--space-3)"><small>No customers found. Create one under Customers, or from the enquiry.</small></li> }
              </ul>
            }
          </div>
        } @else {
          <p style="margin:0">For <strong>{{ quote()!.tenant.name }}</strong>@if (quote()!.inquiry; as i) { · from the enquiry of {{ i.name }} }</p>
        }

        <label class="f">Title<input class="cf-input" maxlength="160" placeholder="For example: New website and monthly SEO" [value]="title()" (input)="title.set($any($event.target).value)" /></label>

        <div>
          <table>
            <thead><tr><th scope="col">Description</th><th scope="col" class="sac">SAC code</th><th scope="col" class="num">Qty</th><th scope="col" class="price">Price ({{ currency() }}, before tax)</th><th scope="col">Recurring</th><th scope="col" class="r">Amount</th><th scope="col"><span class="cx-sr">Remove</span></th></tr></thead>
            <tbody>
              @for (l of lines(); track $index; let i = $index) {
                <tr>
                  <td><label class="cx-sr" [for]="'ql-d' + i">Description</label><input class="cf-input" [id]="'ql-d' + i" maxlength="200" [value]="l.description" (input)="setLine(i, { description: $any($event.target).value })" /></td>
                  <td><label class="cx-sr" [for]="'ql-s' + i">SAC code</label><input class="cf-input sac" [id]="'ql-s' + i" inputmode="numeric" maxlength="8" placeholder="998314" [value]="l.sacCode" (input)="setLine(i, { sacCode: $any($event.target).value })" /></td>
                  <td><label class="cx-sr" [for]="'ql-q' + i">Quantity</label><input class="cf-input num" [id]="'ql-q' + i" inputmode="numeric" [value]="l.quantity" (input)="setLine(i, { quantity: $any($event.target).value })" /></td>
                  <td><label class="cx-sr" [for]="'ql-p' + i">Price</label><input class="cf-input price" [id]="'ql-p' + i" inputmode="decimal" [value]="l.unitPrice" (input)="setLine(i, { unitPrice: $any($event.target).value })" /></td>
                  <td><label class="cf-check"><input type="checkbox" [checked]="l.recurring" (change)="setLine(i, { recurring: $any($event.target).checked })" /><span>Every period</span></label></td>
                  <td class="r">{{ fmt(lineAmount(l)) }}</td>
                  <td><button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" [attr.aria-label]="'Remove line ' + (i + 1)" [disabled]="lines().length === 1" (click)="removeLine(i)"><ci-icon name="trash" [size]="16" /></button></td>
                </tr>
              }
            </tbody>
          </table>
          <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" style="margin-top:var(--space-3)" [disabled]="lines().length >= 50" (click)="addLine()"><ci-icon name="plus" [size]="16" />Add line</button>
          <p class="cf-help">Common SAC codes: 998314 IT design and development, 998315 hosting, 998313 IT consulting, 998365 advertising and digital marketing. Check with your accountant.</p>
        </div>

        <div class="two">
          <label class="f">Recurring lines are billed
            <select class="cf-input" [value]="cycle() ?? ''" (change)="cycle.set($any($event.target).value || null)" [disabled]="!hasRecurring()">
              <option value="">{{ hasRecurring() ? 'Choose…' : 'No recurring lines' }}</option>
              @for (c of cycles; track c.key) { <option [value]="c.key">{{ c.label }}</option> }
            </select>
          </label>
          <label class="f">Valid until<input class="cf-input" type="date" [min]="today" [value]="validUntil()" (change)="validUntil.set($any($event.target).value)" /></label>
        </div>

        <label class="f">Notes for the customer
          <textarea class="cf-input" rows="6" maxlength="8000" placeholder="Scope, what is included, timelines, payment terms" [value]="notes()" (input)="notes.set($any($event.target).value)"></textarea>
        </label>

        <div class="totals" aria-live="polite">
          <div><span>Subtotal</span><span>{{ fmt(preview().sub / 100) }}</span></div>
          <div><span>{{ exportSale() && !taxPercent() ? 'Tax (export: no Indian GST)' : taxLabel() + ' (' + taxPercent() + '%)' }}</span><span>{{ fmt(preview().tax / 100) }}</span></div>
          <div class="big"><span>First invoice</span><span>{{ fmt(preview().total / 100) }}</span></div>
          @if (preview().recurring > 0) { <div><span>Then {{ every(cycle()) || 'each period' }}</span><span>{{ fmt(preview().recurring / 100) }}{{ taxPercent() ? ' + ' + taxLabel() : '' }}</span></div> }
        </div>

        <div class="actions">
          <button type="submit" class="cf-btn cf-btn-secondary" [disabled]="busy()">{{ quote() ? 'Save draft' : 'Save as draft' }}</button>
          <button type="button" class="cf-btn cf-btn-primary" [disabled]="busy()" (click)="confirm.set('send')"><ci-icon name="send" [size]="16" />{{ quote() ? 'Save and send' : 'Save and send' }}</button>
          @if (quote()) { <button type="button" class="cf-btn cf-btn-tertiary" [disabled]="busy()" (click)="confirm.set('delete')">Delete draft</button> }
        </div>
      </form>
    } @else if (quote(); as q) {
      <section class="cf-card card">
        <dl>
          <dt>Status</dt><dd><span class="cf-badge" [class]="'cf-badge ' + badge(q).cls">{{ badge(q).label }}</span></dd>
          <dt>Customer</dt><dd>{{ q.tenant.name }}@if (q.tenant.customerAccount) { · {{ q.tenant.customerAccount.accountNo }} }</dd>
          @if (q.inquiry) { <dt>Enquiry</dt><dd><a [routerLink]="auth.link('/inquiries')" [queryParams]="{ open: q.inquiry.id }">{{ q.inquiry.name }}</a></dd> }
          @if (q.sentAt) { <dt>Sent</dt><dd>{{ q.sentAt | date: 'd MMM y, h:mm a' }}</dd> }
          <dt>Valid until</dt><dd>{{ q.validUntil | date: 'd MMM y' }}</dd>
          @if (q.decidedAt) { <dt>{{ badge(q).label }}</dt><dd>{{ q.decidedAt | date: 'd MMM y, h:mm a' }}@if (q.declineReason) { · “{{ q.declineReason }}” }</dd> }
          @if (q.invoice) { <dt>Invoice</dt><dd>{{ q.invoice.number }} · {{ q.invoice.status.toLowerCase().replace('_', ' ') }}</dd> }
          @if (q.createdBy) { <dt>Written by</dt><dd>{{ name(q.createdBy) }}</dd> }
        </dl>
        <table>
          <thead><tr><th scope="col">Description</th><th scope="col" class="r">Qty</th><th scope="col" class="r">Price</th><th scope="col" class="r">GST</th><th scope="col" class="r">Amount</th></tr></thead>
          <tbody>
            @for (l of q.totals.first.lines; track $index; let i = $index) {
              <tr>
                <td>{{ l.description }}@if (q.items[i]?.recurring) { <small>{{ every(q.billingCycle) }}</small> }@if (q.items[i]?.sacCode) { <small>SAC {{ q.items[i]!.sacCode }}</small> }</td>
                <td class="r">{{ l.quantity }}</td><td class="r">{{ fmt(l.unitPrice) }}</td><td class="r">{{ fmt(l.taxAmount) }}</td><td class="r">{{ fmt(l.lineTotal) }}</td>
              </tr>
            }
          </tbody>
        </table>
        <div class="totals">
          <div class="big"><span>First invoice</span><span>{{ fmt(q.totals.first.total) }}</span></div>
          @if (q.totals.recurring; as r) { <div><span>Then {{ every(q.billingCycle) }}</span><span>{{ fmt(r.total) }}</span></div> }
        </div>
        @if (q.notes) { <p class="notes">{{ q.notes }}</p> }
        @if (canWrite() && q.status === 'SENT') {
          <div class="actions"><button type="button" class="cf-btn cf-btn-secondary" [disabled]="busy()" (click)="confirm.set('withdraw')">Withdraw quote</button></div>
        }
      </section>
    }

    @if (confirm(); as c) {
      <ci-dialog [heading]="c === 'send' ? 'Send this quote?' : c === 'delete' ? 'Delete this draft?' : 'Withdraw this quote?'"
        [description]="c === 'send' ? 'The customer is emailed and sees it in their client area. It cannot be changed after sending.' : c === 'delete' ? 'Nobody has seen it. This cannot be undone.' : 'The customer can no longer accept it, and is told it was withdrawn.'"
        [icon]="c === 'send' ? 'send' : 'warning'" [tone]="c === 'send' ? 'default' : 'danger'" (closed)="confirm.set(null)">
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        @if (c === 'withdraw') {
          <label class="f">Reason (shown to the customer)<input class="cf-input" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)" /></label>
        }
        <ng-container actions>
          <button type="button" class="cf-btn cf-btn-secondary" (click)="confirm.set(null)">Cancel</button>
          <button type="button" class="cf-btn" [class.cf-btn-primary]="c === 'send'" [class.cf-btn-danger]="c !== 'send'" [disabled]="busy()" (click)="c === 'send' ? save(true) : c === 'delete' ? remove() : withdraw()">
            {{ c === 'send' ? 'Send quote' : c === 'delete' ? 'Delete' : 'Withdraw' }}
          </button>
        </ng-container>
      </ci-dialog>
    }
  `,
})
export class AdminQuoteEditPage extends AdminPage implements OnInit {
  private readonly api = inject(AdminSalesApi);
  private readonly ops = inject(AdminOpsApi);
  protected readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly cycles = CYCLES;
  protected readonly every = every;
  protected readonly today = istToday();
  /** Everything on a quote is in the customer's own currency. */
  protected readonly currency = signal('INR');
  protected readonly taxLabel = signal('GST');
  protected readonly exportSale = signal(false);
  protected readonly fmt = (v: string | number) => money(v, this.currency());
  protected readonly name = staffName;
  protected readonly canWrite = computed(() => this.auth.can('billing:write'));

  protected readonly loading = signal(true);
  protected readonly quote = signal<QuoteDetail | null>(null);
  protected readonly customer = signal<CustomerOption | null>(null);
  protected readonly options = signal<CustomerOption[]>([]);
  protected readonly custSearch = signal('');
  protected readonly inquiryId = signal<string | null>(null);
  protected readonly title = signal('');
  protected readonly notes = signal('');
  protected readonly cycle = signal<RecurringCycle | null>(null);
  protected readonly validUntil = signal(istToday(30));
  protected readonly lines = signal<Line[]>([blank()]);
  protected readonly taxPercent = signal(0);
  protected readonly confirm = signal<'send' | 'delete' | 'withdraw' | null>(null);
  protected readonly reason = signal('');
  private timer?: ReturnType<typeof setTimeout>;

  protected readonly editable = computed(() => this.canWrite() && (!this.quote() || this.quote()!.status === 'DRAFT'));
  protected readonly hasRecurring = computed(() => this.lines().some((l) => l.recurring));
  protected readonly heading = computed(() => (this.quote() ? `${this.quote()!.number}: ${this.quote()!.title}` : 'New quote'));
  protected readonly preview = computed(() => {
    const t = this.taxPercent();
    let sub = 0;
    let tax = 0;
    let recurring = 0;
    for (const l of this.lines()) {
      const amt = paise(l.unitPrice || '0') * (Number(l.quantity) || 0);
      if (!Number.isFinite(amt)) continue;
      sub += amt;
      tax += Math.round((amt * t) / 100);
      if (l.recurring) recurring += amt;
    }
    return { sub, tax, total: sub + tax, recurring };
  });

  protected badge = (q: QuoteDetail) => QUOTE_STATUS[q.status];
  protected lineAmount = (l: Line) => (paise(l.unitPrice || '0') * (Number(l.quantity) || 0)) / 100 || 0;

  async ngOnInit() {
    const carried = (this.router.currentNavigation()?.extras.state ?? history.state) as { toast?: unknown } | null;
    if (typeof carried?.toast === 'string') this.toast.set(carried.toast);
    const id = this.route.snapshot.paramMap.get('id');
    try {
      if (id && id !== 'new') {
        this.fill(await this.api.quote(id));
      } else {
        const qp = this.route.snapshot.queryParamMap;
        this.inquiryId.set(qp.get('inquiryId'));
        const tenantId = qp.get('tenantId');
        if (tenantId) {
          const t = await this.ops.tenant(tenantId).catch(() => null);
          if (t) this.customer.set({ id: t.id, name: t.name, customerAccount: t.customerAccount ? { accountNo: t.customerAccount.accountNo, billingEmail: t.customerAccount.billingEmail } : null });
        }
        if (!this.customer()) this.options.set(await this.api.customers(''));
      }
      const tenantId = this.quote()?.tenant.id ?? this.customer()?.id;
      if (tenantId) await this.loadTax(tenantId);
      else if (this.quote()) this.taxPercent.set(Number(this.quote()!.totals.first.lines[0]?.taxRate ?? 0));
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.loading.set(false);
    }
  }

  /** The chosen customer's currency and tax, for the preview. */
  private async loadTax(tenantId: string) {
    const t = await this.api.taxPreview(tenantId).catch(() => null);
    if (!t) return;
    this.taxPercent.set(t.percent);
    this.currency.set(t.currency);
    this.taxLabel.set(t.name ?? 'Tax');
    this.exportSale.set(t.exportSale);
  }

  protected pick(c: CustomerOption) {
    this.customer.set(c);
    void this.loadTax(c.id);
  }

  private fill(q: QuoteDetail) {
    this.currency.set(q.currency);
    this.quote.set(q);
    this.title.set(q.title);
    this.notes.set(q.notes ?? '');
    this.cycle.set(q.billingCycle);
    this.validUntil.set(q.validUntilOn);
    this.lines.set(q.items.map((i) => ({ description: i.description, sacCode: i.sacCode ?? '', quantity: String(i.quantity), unitPrice: String(Number(i.unitPrice)), recurring: i.recurring })));
  }

  protected findCustomers(v: string) {
    this.custSearch.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => this.options.set(await this.api.customers(v.trim()).catch(() => [])), 250);
  }

  protected setLine(i: number, patch: Partial<Line>) {
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    if (!this.hasRecurring()) this.cycle.set(null);
    else if (!this.cycle()) this.cycle.set('MONTHLY');
  }
  protected addLine() {
    this.lines.update((ls) => [...ls, blank()]);
  }
  protected removeLine(i: number) {
    this.lines.update((ls) => ls.filter((_, j) => j !== i));
    if (!this.hasRecurring()) this.cycle.set(null);
  }

  private body(): QuoteBody | null {
    const items = this.lines().map((l) => ({ description: l.description.trim(), sacCode: l.sacCode.trim() || null, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), recurring: l.recurring }));
    const bad = items.findIndex((i) => !i.description || !Number.isInteger(i.quantity) || i.quantity < 1 || !Number.isFinite(i.unitPrice) || i.unitPrice < 0);
    if (bad >= 0) {
      this.error.set(`Line ${bad + 1}: enter a description, a whole-number quantity and a price.`);
      return null;
    }
    return { title: this.title().trim(), notes: this.notes().trim() || null, billingCycle: this.hasRecurring() ? this.cycle() : null, validUntil: this.validUntil(), items };
  }

  protected async save(andSend: boolean) {
    this.error.set(null);
    const body = this.body();
    if (!body) return this.confirm.set(null);
    const existing = this.quote();
    if (!existing && !this.customer()) {
      this.confirm.set(null);
      return this.error.set('Choose the customer this quote is for.');
    }
    const ok = await this.run(async () => {
      let q = existing ? await this.api.updateQuote(existing.id, body) : await this.api.createQuote({ ...body, tenantId: this.customer()!.id, ...(this.inquiryId() ? { inquiryId: this.inquiryId()! } : {}) });
      if (andSend) q = await this.api.sendQuote(q.id);
      const message = andSend ? `Quote ${q.number} sent to ${q.tenant.customerAccount?.billingEmail ?? 'the customer'}.` : `Draft ${q.number} saved.`;
      // A new quote moves to its own address, which builds a fresh page: the message travels with the navigation.
      if (!existing) return void (await this.router.navigateByUrl(this.auth.link(`/quotes/${q.id}`), { replaceUrl: true, state: { toast: message } }));
      this.fill(q);
      this.toast.set(message);
    });
    if (ok || !andSend) this.confirm.set(null);
  }

  protected async remove() {
    const q = this.quote();
    if (!q) return;
    const ok = await this.run(() => this.api.deleteQuote(q.id));
    if (ok) await this.router.navigateByUrl(this.auth.link('/quotes'));
  }

  protected async withdraw() {
    const q = this.quote();
    if (!q) return;
    const ok = await this.run(async () => this.fill(await this.api.withdrawQuote(q.id, this.reason().trim() || null)));
    if (ok) {
      this.confirm.set(null);
      this.toast.set('Quote withdrawn.');
    }
  }
}
