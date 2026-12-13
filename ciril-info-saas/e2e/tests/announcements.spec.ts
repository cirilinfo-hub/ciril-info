import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { fixture, linkFromEmail, totp, uniqueEmail } from './support/helpers';

const CUSTOMER_PASSWORD = 'Correct-Horse-42!';
const STAFF_PASSWORD = 'Staff-Strong-Passphrase-9';

async function staffSignIn(page: Page, email: string, secret: string) {
  await page.goto('/admin/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByLabel('Verification code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, E2E' })).toBeVisible();
}

async function registerAndSignIn(page: Page, email: string) {
  await page.goto('/portal/register');
  await page.getByLabel('First name').fill('Hema');
  await page.getByLabel('Last name').fill('Kumar');
  await page.getByLabel('Business name').fill('Hema Kumar Co');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(CUSTOMER_PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByRole('heading', { name: 'Check Your Email' })).toBeVisible();
  const link = await linkFromEmail(email, 'verify-email');
  await page.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(page.getByText('Your email is verified')).toBeVisible();
  await page.getByRole('link', { name: 'Sign In' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(CUSTOMER_PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Hema' })).toBeVisible();
}

/** Staff write and publish a service notice; a customer sees it on the dashboard and in the list. */
test.describe('Announcements', () => {
  test('write, publish, read and archive', async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'full journey runs once');
    test.setTimeout(150_000);
    const title = `Maintenance ${randomUUID().slice(0, 6)}`;
    const staffEmail = uniqueEmail('newsadmin');
    const { secret } = fixture('create-staff-ready', staffEmail, STAFF_PASSWORD, 'PLATFORM_ADMIN') as { secret: string };

    await staffSignIn(page, staffEmail, secret);
    await page.getByRole('complementary').getByRole('link', { name: 'Announcements' }).click();
    await expect(page.getByRole('heading', { name: 'Announcements', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'New announcement' }).click();
    const dialog = page.getByRole('dialog', { name: 'New announcement' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText('Enter a title.')).toBeVisible();
    await dialog.getByLabel(/^Title\b/).fill(title);
    await dialog.getByLabel(/^Message\b/).fill('We will move our servers on Sunday.\n\n- Websites stay online');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Announcement saved.')).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(title) });
    await expect(row.getByText('Draft')).toBeVisible();

    await row.getByRole('button', { name: 'Publish' }).click();
    const confirm = page.getByRole('dialog', { name: 'Publish this announcement?' });
    // Untick the notices: this test runs beside others that count their own bell notices.
    await confirm.getByLabel(/notification bell/).uncheck();
    await confirm.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText('Announcement published.')).toBeVisible();
    await expect(row.getByText('Published', { exact: true })).toBeVisible();

    const customer = await browser.newPage();
    await registerAndSignIn(customer, uniqueEmail('newscust'));
    await expect(customer.getByRole('link', { name: title })).toBeVisible();
    await customer.getByRole('complementary').getByRole('link', { name: 'Announcements' }).click();
    await expect(customer.getByRole('heading', { name: title })).toBeVisible();
    await expect(customer.getByRole('listitem').filter({ hasText: 'Websites stay online' })).toBeVisible();

    await row.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText('Announcement archived.')).toBeVisible();
    await customer.reload();
    await expect(customer.getByRole('heading', { name: 'Announcements', level: 1 })).toBeVisible();
    await expect(customer.getByRole('heading', { name: title })).toHaveCount(0);
    await customer.close();
  });
});
