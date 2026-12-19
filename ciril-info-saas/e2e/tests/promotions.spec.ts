import { expect, test, type Page } from '@playwright/test';
import { API, fixture, totp, uniqueEmail } from './support/helpers';

const PASSWORD = 'Staff-Strong-Passphrase-9';

async function signIn(page: Page, email: string, secret: string) {
  await page.goto('/admin/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
  await page.getByLabel('Verification code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, E2E' })).toBeVisible();
}

const active = async () => (await (await fetch(`${API}/api/v1/public/promotions/active`)).json()) as { banner: { text: string } | null; popup: { title: string } | null };

/** Staff publish a promotion; the public website shows a banner and a popup, and stops when it is switched off. */
test.describe('Public promotions', () => {
  test('a promotion made in the admin portal appears on the website and goes away when switched off', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const email = uniqueEmail('promo');
    const { secret } = fixture('create-staff-ready', email, PASSWORD, 'SUPER_ADMIN') as { secret: string };
    await signIn(page, email, secret);

    await page.getByRole('complementary', { name: 'Admin navigation' }).getByRole('link', { name: 'Promotions' }).click();
    await expect(page.getByRole('heading', { name: 'Promotions', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'New promotion' }).click();
    const dialog = page.getByRole('dialog', { name: 'New promotion' });
    await dialog.getByLabel('Name (for you)').fill('PW Year-end sale');
    await dialog.getByLabel('Banner text').fill('PW 20% off all hosting plans');
    await dialog.getByLabel('Show a popup on the landing page').check();
    await dialog.getByLabel('Popup title').fill('PW Year-end sale');
    await dialog.getByLabel('Button text').fill('See plans');
    // An unsafe link is refused, a page on this site is accepted.
    await dialog.getByLabel('Button opens').fill('javascript:alert(1)');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Use a page on this site');
    await dialog.getByLabel('Button opens').fill('/pricing');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Promotion saved.')).toBeVisible();
    const row = page.getByRole('row', { name: /PW Year-end sale/ });
    await expect(row.getByText('Live', { exact: true })).toBeVisible();
    expect((await active()).banner?.text).toBe('PW 20% off all hosting plans');

    // A new visitor sees the banner, then the popup on the landing page.
    const visitor = await browser.newContext();
    const site = await visitor.newPage();
    await site.goto('/');
    await expect(site.getByRole('region', { name: 'Promotion' })).toContainText('PW 20% off all hosting plans');
    const popup = site.getByRole('dialog', { name: 'PW Year-end sale' });
    await expect(popup).toBeVisible({ timeout: 10_000 });
    await popup.getByRole('button', { name: 'Not now' }).click();
    await expect(popup).toBeHidden();
    // Closing the banner hides it for the rest of the visit.
    await site.getByRole('button', { name: 'Close promotion' }).click();
    await expect(site.getByRole('region', { name: 'Promotion' })).toBeHidden();
    // The popup does not come back after a reload; the banner is closed for this visit too.
    await site.reload();
    await site.waitForTimeout(4_000);
    await expect(site.getByRole('dialog')).toBeHidden();
    await expect(site.getByRole('region', { name: 'Promotion' })).toBeHidden();
    await visitor.close();

    // Switching it off removes it for everyone.
    await row.getByRole('button', { name: 'Switch off' }).click();
    await expect(page.getByText('Promotion switched off.')).toBeVisible();
    expect(await active()).toEqual({ banner: null, popup: null });
    const fresh = await browser.newContext();
    const again = await fresh.newPage();
    await again.goto('/');
    await again.waitForTimeout(4_000);
    await expect(again.getByRole('region', { name: 'Promotion' })).toBeHidden();
    await expect(again.getByRole('dialog')).toBeHidden();
    await fresh.close();

    // Clean up.
    await row.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: 'Delete this promotion?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Promotion deleted.')).toBeVisible();
  });
});
