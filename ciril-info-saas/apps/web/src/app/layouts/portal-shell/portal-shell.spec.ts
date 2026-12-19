import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { AssistantWidget } from '../../core/assistant/assistant-widget';
import { AuthService } from '../../core/auth/auth.service';
import { FeedbackApi } from '../../features/customer/feedback.api';
import { NotificationsApi } from '../../features/customer/notifications.api';
import { type NavSection, PortalShell } from './portal-shell';

@Component({ template: '' })
class Blank {}

const NAV: NavSection[] = [
  { label: 'Overview', items: [{ path: '/', label: 'Dashboard', icon: 'home', exact: true }] },
  { label: 'Billing', items: [{ path: '/invoices', label: 'Invoices', icon: 'file' }, { path: '/quotes', label: 'Quotes', icon: 'tag' }] },
  { label: 'Help', items: [{ path: '/support', label: 'Support', icon: 'life-buoy' }] },
];

const KEY = 'ci.portal.nav.customer';

/** The test environment has no browser storage of its own. */
class FakeStorage {
  private data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}
const store = new FakeStorage();

async function shell(opts: { saved?: string; rail?: boolean; at?: string; portal?: 'customer' | 'admin'; can?: (permission: string) => boolean } = {}) {
  localStorage.clear();
  if (opts.saved) localStorage.setItem(KEY, opts.saved);
  if (opts.rail) localStorage.setItem('ci.portal.rail', '1');
  const auth = {
    portal: opts.portal ?? 'customer',
    api: '/api/v1',
    link: (p: string) => p,
    can: opts.can ?? (() => true),
    me: signal({ user: { firstName: 'Priya', lastName: 'Tester', email: 'p@example.test' }, memberships: [], platform: null }),
    tenantId: signal<string | null>(null),
    currentMembership: () => ({ tenant: { name: 'Acme' }, role: { name: 'Owner' } }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: '**', component: Blank }]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: auth },
      { provide: FeedbackApi, useValue: { send: async () => undefined } },
      { provide: NotificationsApi, useValue: { unread: signal(0), refreshCount: async () => undefined } },
      { provide: AssistantWidget, useValue: { mount: () => undefined, unmount: () => undefined } },
    ],
  });
  // The shell is created once the page is already routed, as in the app.
  await TestBed.inject(Router).navigateByUrl(opts.at ?? '/');
  const fixture = TestBed.createComponent(PortalShell);
  fixture.componentRef.setInput('nav', NAV);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

const heading = (f: ComponentFixture<PortalShell>, label: string) =>
  [...f.nativeElement.querySelectorAll('button.cf-side-toggle')].find((b: HTMLElement) => b.textContent?.trim() === label) as HTMLButtonElement;
const itemsOf = (f: ComponentFixture<PortalShell>, label: string) =>
  document.getElementById(heading(f, label).getAttribute('aria-controls')!) as HTMLElement;
const click = async (f: ComponentFixture<PortalShell>, b: HTMLElement) => {
  b.click();
  f.detectChanges();
  await f.whenStable();
};

describe('PortalShell sidebar groups', () => {
  beforeEach(() => vi.stubGlobal('localStorage', store));
  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  it('shows every group open to begin with, each heading a button that says so', async () => {
    const f = await shell();
    for (const label of ['Overview', 'Billing', 'Help']) {
      expect(heading(f, label).getAttribute('aria-expanded')).toBe('true');
      expect(itemsOf(f, label).hidden).toBe(false);
    }
  });

  it('closing a group hides its pages, remembers it, and opening shows them again', async () => {
    const f = await shell();
    await click(f, heading(f, 'Help'));
    expect(heading(f, 'Help').getAttribute('aria-expanded')).toBe('false');
    expect(itemsOf(f, 'Help').hidden).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('["Help"]');
    await click(f, heading(f, 'Help'));
    expect(itemsOf(f, 'Help').hidden).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('[]');
  });

  it('starts with the groups the user closed last time', async () => {
    const f = await shell({ saved: '["Help"]' });
    expect(itemsOf(f, 'Help').hidden).toBe(true);
    expect(itemsOf(f, 'Billing').hidden).toBe(false);
  });

  it('the group holding the current page stays open even when it was closed before', async () => {
    const f = await shell({ saved: '["Billing"]', at: '/invoices/abc' });
    expect(heading(f, 'Billing').getAttribute('aria-expanded')).toBe('true');
    expect(itemsOf(f, 'Billing').hidden).toBe(false);
    await click(f, heading(f, 'Billing'));
    expect(itemsOf(f, 'Billing').hidden).toBe(false);
  });

  it('in the icon rail every page is still there, even in a closed group', async () => {
    const f = await shell({ saved: '["Help"]', rail: true });
    expect(itemsOf(f, 'Help').hidden).toBe(false);
  });

  it('a saved name that is no longer a group, or unreadable storage, changes nothing', async () => {
    const gone = await shell({ saved: '["Removed group"]' });
    expect(itemsOf(gone, 'Billing').hidden).toBe(false);
    TestBed.resetTestingModule();
    const spy = vi.spyOn(store, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      const f = await shell();
      expect(itemsOf(f, 'Help').hidden).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('PortalShell refer pill', () => {
  beforeEach(() => vi.stubGlobal('localStorage', store));
  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  const pill = (f: ComponentFixture<PortalShell>) => f.nativeElement.querySelector('a.ci-refer-pill') as HTMLAnchorElement | null;

  it('a customer who can see billing gets a link to the referral page at the top of the sidebar', async () => {
    const f = await shell();
    expect(pill(f)?.getAttribute('href')).toBe('/referrals');
    expect(pill(f)?.textContent?.trim()).toBe('Invite friends, earn credit');
    expect(pill(f)?.compareDocumentPosition(f.nativeElement.querySelector('nav.hx-side-nav')) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is not offered to someone without billing access, to staff, or in the icon rail', async () => {
    expect(pill(await shell({ can: (p) => p !== 'billing:read' }))).toBeNull();
    TestBed.resetTestingModule();
    expect(pill(await shell({ portal: 'admin' }))).toBeNull();
    TestBed.resetTestingModule();
    expect(pill(await shell({ rail: true }))).toBeNull();
  });

  it('its wording does not repeat the menu entry, so the two links can be told apart', async () => {
    const f = await shell();
    expect(pill(f)?.textContent).not.toContain('Refer and earn');
  });
});


describe('PortalShell feedback button', () => {
  beforeEach(() => vi.stubGlobal('localStorage', store));
  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
    document.querySelectorAll('ci-feedback-dialog').forEach((d) => d.remove());
  });
  const button = (f: ComponentFixture<PortalShell>) =>
    Array.from(f.nativeElement.querySelectorAll('.hx-side-foot button') as NodeListOf<HTMLButtonElement>).find((b) => b.textContent?.includes('Give feedback')) ?? null;

  it('is pinned in the customer sidebar and opens the form', async () => {
    const f = await shell();
    expect(button(f)).not.toBeNull();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    button(f)!.click();
    f.detectChanges();
    await f.whenStable();
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('Give feedback');
  });

  it('is not in the admin sidebar', async () => {
    expect(button(await shell({ portal: 'admin' }))).toBeNull();
  });
});
