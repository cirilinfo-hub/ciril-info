import { expect, test } from '@playwright/test';
import { fixture, totp, uniqueEmail } from './support/helpers';

const STAFF_PASSWORD = 'Staff-Strong-Passphrase-9';

const FROM = { id: '11111111-1111-4111-8111-111111111111', name: 'Mumbai 1' };
const TO = { id: '22222222-2222-4222-8222-222222222222', name: 'Mumbai 2', ipAddress: '203.0.113.22' };

const account = (move: object | null) => ({
  id: '33333333-3333-4333-8333-333333333333', primaryDomain: 'moving-example.com', status: 'ACTIVE', panelUsername: 'moving1a2b', provisionedAt: '2026-10-01T10:00:00Z',
  suspendedAt: null, suspendReason: null, createdAt: '2026-10-01T10:00:00Z', tenant: { id: 't', name: 'Acme' }, plan: { id: 'p', name: 'Starter', panelPackage: 'Basic' },
  server: { ...FROM, hostname: 'one.example.net' }, jobs: [], move,
});
const move = (status: string) => ({ id: 'm', status, errorMessage: null, oldUsername: 'moving1a2b', newUsername: 'moving9f8e', createdAt: '2026-12-01T10:00:00Z', finishedAt: status === 'COMPLETED' ? '2026-12-02T10:00:00Z' : null, fromServer: FROM, toServer: TO });

/**
 * The move steps in the admin hosting dialog. The browser-test API runs in test mode, where accounts cannot be moved,
 * so the hosting answers are supplied here; the moving itself is covered by the API tests.
 */
test.describe('Moving hosting between servers', () => {
  test('staff start a move, read what to copy, and switch over', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'runs once');
    test.setTimeout(120_000);
    let current: object | null = null;
    await page.route(/\/api\/v1\/admin\/hosting(-servers)?([/?].*)?$/, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/hosting-servers')) return route.fulfill({ json: { inUse: true, data: [FROM, TO].map((s) => ({ ...s, status: 'ACTIVE', credentialsSet: true, accounts: 3, maxAccounts: 100 })) } });
      if (path.endsWith('/hosting')) return route.fulfill({ json: { data: [{ ...account(current), lastJob: null }], meta: { page: 1, pageSize: 20, total: 1, pageCount: 1 } } });
      if (path.endsWith('/move')) current = move('COPYING');
      if (path.endsWith('/move/confirm')) current = move('COMPLETED');
      return route.fulfill({ json: account(current) });
    });

    const email = uniqueEmail('moveadmin');
    const { secret } = fixture('create-staff-ready', email, STAFF_PASSWORD, 'SUPER_ADMIN') as { secret: string };
    await page.goto('/admin/login');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(STAFF_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.getByLabel('Verification code').fill(totp(secret));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, E2E' })).toBeVisible();

    await page.getByRole('complementary', { name: 'Admin navigation' }).getByRole('link', { name: 'Hosting', exact: true }).click();
    await page.getByRole('row', { name: /moving-example\.com/ }).getByRole('button', { name: 'View' }).click();
    const dialog = page.getByRole('dialog', { name: 'moving-example.com' });

    await dialog.getByLabel('Server to move to').selectOption({ label: 'Mumbai 2 (3 / 100 accounts)' });
    await dialog.getByRole('button', { name: 'Start move' }).click();

    await expect(dialog.getByRole('heading', { name: 'Moving to Mumbai 2' })).toBeVisible();
    await expect(dialog).toContainText('moving9f8e');
    await expect(dialog).toContainText(TO.ipAddress);

    await dialog.getByRole('button', { name: 'Switch over' }).click();
    await expect(dialog).toContainText('Have you copied the data and changed the DNS?');
    await dialog.getByRole('button', { name: 'Yes, switch over' }).click();

    await expect(dialog).toContainText('Moved from Mumbai 1 to Mumbai 2');
  });
});
