import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, inject, signal } from '@angular/core';
import { toApiError } from '../../core/api/api-error';
import { Icon } from '../../design-system/icon/icon';
import { PageHead } from '../../shared/components/page-head';
import { money } from './billing.api';
import { ReportsApi, type SpendingReport } from './reports.api';

/** What the organisation was billed in a financial year, the tax in it, and a CSV for the accountant. */
@Component({
  selector: 'ci-customer-reports',
  imports: [DatePipe, Icon, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .year { display: flex; gap: var(--space-3); align-items: center; margin-bottom: var(--space-5, 20px); }
    .year select { max-width: 220px; }
    .cur { display: grid; gap: 24px; margin-bottom: var(--space-8); }
    .cur > .hx-stats-grid { margin: 0; }
    .two { display: grid; gap: 24px; grid-template-columns: minmax(0, 1fr); align-items: start; }
    @media (min-width: 1100px) { .two { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); } }
    .side { display: grid; gap: 24px; }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    dl { margin: 0; padding: 0 24px 20px; display: grid; grid-template-columns: 1fr auto; gap: 8px 16px; }
    dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
    .empty { color: var(--color-text-secondary); }
  `,
  template: `
    <ci-page-head title="Reports" sub="Your billing and tax totals by financial year (April to March).">
      @if (report(); as r) {
        <button type="button" class="cf-btn cf-btn-secondary" (click)="download(r.year)" [disabled]="busy()"><ci-icon name="download" [size]="16" />Download CSV</button>
      }
    </ci-page-head>
    @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }

    @if (report(); as r) {
      <div class="year">
        <label class="cf-label" for="rep-year">Financial year</label>
        <select id="rep-year" class="cf-input" (change)="load(+$any($event.target).value)">
          @for (y of r.years; track y) { <option [value]="y" [selected]="y === r.year">{{ label(y) }}</option> }
        </select>
      </div>

      @for (c of r.currencies; track c.currency) {
        <section class="cur" [attr.aria-label]="'Figures in ' + c.currency">
          <div class="hx-stats-grid">
            <div class="hx-stat"><div class="hx-stat-top"><span class="hx-stat-label">Billed</span></div><strong>{{ fmt(c.invoiced, c.currency) }}</strong><span class="hx-stat-hint">Invoices in {{ label(r.year) }}</span></div>
            <div class="hx-stat"><div class="hx-stat-top"><span class="hx-stat-label">Refunded</span></div><strong>{{ fmt(c.credited, c.currency) }}</strong><span class="hx-stat-hint">Credit notes</span></div>
            <div class="hx-stat"><div class="hx-stat-top"><span class="hx-stat-label">Net spending</span></div><strong>{{ fmt(c.net, c.currency) }}</strong><span class="hx-stat-hint">Billed less refunded</span></div>
            <div class="hx-stat"><div class="hx-stat-top"><span class="hx-stat-label">Still to pay</span></div><strong>{{ fmt(c.due, c.currency) }}</strong><span class="hx-stat-hint">On this year’s invoices</span></div>
          </div>

          <div class="two">
            <section class="hx-panel">
              <div class="ci-panel-head"><h2>By month</h2></div>
              <div class="cf-table-wrap">
                <table class="cf-table ci-table-flush">
                  <thead><tr><th scope="col">Month</th><th scope="col" class="num">Billed</th><th scope="col" class="num">Refunded</th><th scope="col" class="num">Net</th><th scope="col" class="num">Tax</th></tr></thead>
                  <tbody>
                    @for (m of c.months; track m.month) {
                      <tr><th scope="row">{{ m.month + '-01' | date: 'MMM y' }}</th><td class="num">{{ fmt(m.invoiced, c.currency) }}</td><td class="num">{{ fmt(m.credited, c.currency) }}</td><td class="num">{{ fmt(m.net, c.currency) }}</td><td class="num">{{ fmt(m.tax, c.currency) }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>

            <div class="side">
              <section class="hx-panel">
                <div class="ci-panel-head"><h2>Tax in net spending</h2></div>
                <dl>
                  <dt>CGST</dt><dd>{{ fmt(c.tax.cgst, c.currency) }}</dd>
                  <dt>SGST</dt><dd>{{ fmt(c.tax.sgst, c.currency) }}</dd>
                  <dt>IGST</dt><dd>{{ fmt(c.tax.igst, c.currency) }}</dd>
                  @if (c.tax.other !== '0.00') { <dt>Other tax</dt><dd>{{ fmt(c.tax.other, c.currency) }}</dd> }
                  <dt><strong>Total tax</strong></dt><dd><strong>{{ fmt(c.tax.total, c.currency) }}</strong></dd>
                </dl>
              </section>
              <section class="hx-panel">
                <div class="ci-panel-head"><h2>By service</h2></div>
                <dl>
                  @for (s of c.services; track s.name) { <dt>{{ s.name }}</dt><dd>{{ fmt(s.invoiced, c.currency) }}</dd> }
                </dl>
              </section>
            </div>
          </div>
        </section>
      } @empty {
        <p class="empty">Nothing was billed in this financial year.</p>
      }
    } @else if (!error()) {
      <span class="ci-skeleton" style="height:220px"></span>
    }
  `,
})
export class CustomerReportsPage implements OnInit {
  private readonly api = inject(ReportsApi);
  protected readonly report = signal<SpendingReport | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly fmt = (amount: string, currency: string) => money(Number(amount), currency);
  protected readonly label = (year: number) => `${year}–${String((year + 1) % 100).padStart(2, '0')}`;

  ngOnInit() {
    return this.load();
  }

  protected async load(year?: number) {
    this.error.set(null);
    try {
      this.report.set(await this.api.spending(year));
    } catch (e) {
      this.error.set(toApiError(e).message);
    }
  }

  protected async download(year: number) {
    this.busy.set(true);
    this.error.set(null);
    try {
      const url = URL.createObjectURL(await this.api.csv(year));
      const a = document.createElement('a');
      a.href = url;
      a.download = `transactions-${year}-${String((year + 1) % 100).padStart(2, '0')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      this.error.set(toApiError(e).message);
    } finally {
      this.busy.set(false);
    }
  }
}
