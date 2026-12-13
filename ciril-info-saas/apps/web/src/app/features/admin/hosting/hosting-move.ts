import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import { Icon } from '../../../design-system/icon/icon';
import { type AdminHostingDetail, type AdminServerOption, AdminHostingApi } from '../admin-hosting.api';
import { AdminPage } from '../shared/admin-page';

/** Moving one hosting account to another server, inside its detail dialog: start, copy the data by hand, switch over. */
@Component({
  selector: 'ci-admin-hosting-move',
  imports: [DatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; margin-top: var(--space-4); }
    h3 { margin: 0 0 var(--space-2); }
    ol { margin: var(--space-2) 0 var(--space-3); padding-left: 1.25rem; display: grid; gap: var(--space-2); overflow-wrap: anywhere; }
    .row { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
    .row select { flex: 1 1 220px; max-width: 360px; }
    p { margin: 0 0 var(--space-3); }
    .muted { color: var(--color-text-secondary); }
  `,
  template: `
    @if (live(); as m) {
      <h3 class="ts-heading-6">Moving to {{ m.toServer.name }}</h3>
      @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
      @if (m.errorMessage) { <div class="cf-alert cf-alert-warning" role="alert"><ci-icon name="warning" /><span>{{ m.errorMessage }}</span></div> }
      @if (m.status === 'CREATING') {
        <p>The account on {{ m.toServer.name }} has not been set up yet. {{ m.fromServer.name }} still serves the website.</p>
      } @else {
        <p>The account is ready on {{ m.toServer.name }}. {{ m.fromServer.name }} still serves the website until you switch over.</p>
        <ol>
          <li>Copy the files, databases and mail from <b>{{ m.oldUsername }}</b> on {{ m.fromServer.name }} to <b>{{ m.newUsername }}</b> on {{ m.toServer.name }}.</li>
          <li>Point the domain's DNS at <b>{{ m.toServer.ipAddress }}</b> and check the website works there.</li>
          <li>Switch over. The app then manages the new account, suspends the old one and tells the customer.</li>
        </ol>
      }
      @if (canWrite()) {
        @if (asking(); as a) {
          <p role="alert">{{ a === 'confirm' ? 'The old account on ' + m.fromServer.name + ' is suspended. Have you copied the data and changed the DNS?' : 'The new account on ' + m.toServer.name + ' is removed, with anything already copied to it.' }}</p>
          <div class="row">
            <button type="button" class="cf-btn cf-btn-primary cf-btn-sm" [disabled]="busy()" (click)="answer(a)">{{ a === 'confirm' ? 'Yes, switch over' : 'Yes, cancel the move' }}</button>
            <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" (click)="asking.set(null)">Not yet</button>
          </div>
        } @else {
          <div class="row">
            @if (m.status === 'CREATING') {
              <button type="button" class="cf-btn cf-btn-primary cf-btn-sm" [disabled]="busy()" (click)="retry()">{{ busy() ? 'Trying…' : 'Try again' }}</button>
            } @else {
              <button type="button" class="cf-btn cf-btn-primary cf-btn-sm" (click)="asking.set('confirm')">Switch over</button>
            }
            <button type="button" class="cf-btn cf-btn-tertiary cf-btn-sm" (click)="asking.set('cancel')">Cancel move</button>
          </div>
        }
      }
    } @else {
      @if (account().move; as last) {
        @if (last.status === 'COMPLETED') { <p class="muted">Moved from {{ last.fromServer.name }} to {{ last.toServer.name }} on {{ last.finishedAt | date: 'd MMM y' }}.</p> }
        @if (last.errorMessage) { <div class="cf-alert cf-alert-warning" role="alert"><ci-icon name="warning" /><span>{{ last.errorMessage }}</span></div> }
      }
      @if (targets().length) {
        <h3 class="ts-heading-6">Move to another server</h3>
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div> }
        <div class="row">
          <label for="move-to" class="cx-sr">Server to move to</label>
          <select id="move-to" class="cf-input" [value]="chosen()" (change)="chosen.set($any($event.target).value)">
            <option value="">Choose a server</option>
            @for (s of targets(); track s.id) { <option [value]="s.id">{{ s.name }} ({{ s.accounts }} / {{ s.maxAccounts }} accounts)</option> }
          </select>
          <button type="button" class="cf-btn cf-btn-secondary cf-btn-sm" [disabled]="busy() || !chosen()" (click)="start()">{{ busy() ? 'Setting up…' : 'Start move' }}</button>
        </div>
      }
    }
  `,
})
export class AdminHostingMove extends AdminPage implements OnInit {
  private readonly api = inject(AdminHostingApi);
  readonly account = input.required<AdminHostingDetail>();
  readonly canWrite = input(false);
  readonly changed = output<AdminHostingDetail>();
  private readonly servers = signal<AdminServerOption[]>([]);
  protected readonly chosen = signal('');
  protected readonly asking = signal<'confirm' | 'cancel' | null>(null);
  protected readonly live = computed(() => {
    const m = this.account().move;
    return m && (m.status === 'CREATING' || m.status === 'COPYING') ? m : null;
  });
  /** Servers it can go to. Empty (so nothing is offered) unless the account can be moved. */
  protected readonly targets = computed(() => {
    const a = this.account();
    if (!this.canWrite() || a.status !== 'ACTIVE' || !a.server) return [];
    return this.servers().filter((s) => s.status === 'ACTIVE' && s.credentialsSet && s.id !== a.server!.id);
  });

  async ngOnInit() {
    if (!this.canWrite()) return;
    const list = await this.api.servers().catch(() => null);
    if (list?.inUse) this.servers.set(list.data);
  }

  protected start() {
    return this.act(() => this.api.startMove(this.account().id, this.chosen()));
  }
  protected retry() {
    return this.act(() => this.api.retryMove(this.account().id));
  }
  protected async answer(what: 'confirm' | 'cancel') {
    await this.act(() => (what === 'confirm' ? this.api.confirmMove(this.account().id) : this.api.cancelMove(this.account().id)));
    this.asking.set(null);
  }

  private act(call: () => Promise<AdminHostingDetail>) {
    return this.run(async () => this.changed.emit(await call()));
  }
}
