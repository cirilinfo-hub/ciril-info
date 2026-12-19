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
  await page.getByLabel('First name').fill('Feedback');
  await page.getByLabel('Last name').fill('Giver');
  await page.getByLabel('Business name').fill('Feedback Giver Co');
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
  await expect(page.getByRole('heading', { name: 'Welcome, Feedback' })).toBeVisible();
}

/** A customer sends feedback from the portal; staff read it in the admin inbox. */
test.describe('Customer feedback', () => {
  test('send, read and mark as read', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const customerEmail = uniqueEmail('feedback');
    await registerAndSignIn(page, customerEmail);

    await page.getByRole('button', { name: 'Give feedback' }).click();
    const dialog = page.getByRole('dialog', { name: 'Give feedback' });
    // Sending with nothing filled in explains what is missing and sends nothing.
    await dialog.getByRole('button', { name: 'Send feedback' }).click();
    await expect(dialog.getByRole('alert')).toContainText('rating');
    await dialog.getByLabel('4 stars').check();
    await dialog.getByLabel('About', { exact: true }).selectOption('HOSTING');
    await dialog.getByLabel('Your feedback').fill('PW feedback <b>message</b>');
    await dialog.getByRole('button', { name: 'Send feedback' }).click();
    await expect(dialog.getByText('Thank you')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(dialog).toBeHidden();

    // Staff see it, with the customer's organisation, and can mark it read.
    const staffEmail = uniqueEmail('feedback-staff');
    const { secret } = fixture('create-staff-ready', staffEmail, STAFF_PASSWORD, 'SUPER_ADMIN') as { secret: string };
    const staff = await (await browser.newContext()).newPage();
    await staffSignIn(staff, staffEmail, secret);
    await staff.getByRole('complementary', { name: 'Admin navigation' }).getByRole('link', { name: 'Feedback' }).click();
    await expect(staff.getByRole('heading', { name: 'Feedback', level: 1 })).toBeVisible();
    const row = staff.getByRole('row', { name: /PW feedback/ });
    await expect(row).toContainText('Hosting');
    await expect(row).toContainText('Feedback Giver Co');
    await expect(row.getByLabel('4 out of 5')).toBeVisible();
    // The message is plain text, not HTML.
    await expect(row).toContainText('<b>message</b>');
    await row.getByRole('button', { name: 'Mark as read' }).click();
    await expect(row.getByRole('button', { name: 'Mark as read' })).toBeHidden();
    await expect(row).toContainText('Read');
  });
});
