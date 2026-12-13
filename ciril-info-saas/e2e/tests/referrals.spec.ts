import { expect, test, type Page } from '@playwright/test';
import { fixture, linkFromEmail, totp, uniqueEmail } from './support/helpers';

const PASSWORD = 'Correct-Horse-42!';
const STAFF_PASSWORD = 'Staff-Strong-Passphrase-9';

async function register(page: Page, path: string, first: string, business: string, email: string) {
  await page.goto(path);
  await page.getByLabel('First name').fill(first);
  await page.getByLabel('Last name').fill('Rao');
  await page.getByLabel('Business name').fill(business);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByRole('heading', { name: 'Check Your Email' })).toBeVisible();
  await page.goto((await linkFromEmail(email, 'verify-email')).replace(/^https?:\/\/[^/]+/, ''));
  await expect(page.getByText('Your email is verified')).toBeVisible();
}

async function signIn(page: Page, email: string, first: string) {
  await page.getByRole('link', { name: 'Sign In' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: `Welcome, ${first}` })).toBeVisible();
}

/** A customer shares their link; a friend signs up through it; the customer and staff both see the referral. */
test.describe('Referrals', () => {
  test('share a link and see the sign-up', async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'full journey runs once');
    test.setTimeout(180_000);
    const email = uniqueEmail('referrer');
    const business = `Referrer ${Date.now()}`;
    await register(page, '/portal/register', 'Meena', business, email);
    await signIn(page, email, 'Meena');
    await page.getByRole('complementary').getByRole('link', { name: 'Refer and earn' }).click();
    await expect(page.getByRole('heading', { name: 'Refer and earn', level: 1 })).toBeVisible();
    await expect(page.getByText('Nobody has signed up through your link yet.')).toBeVisible();
    const link = await page.getByLabel('Your referral link').inputValue();
    expect(link).toMatch(/\/register\?ref=[A-Z0-9]{8}$/);

    const friend = await browser.newPage();
    const url = new URL(link);
    await register(friend, `${url.pathname}${url.search}`, 'Farah', 'Friend Traders', uniqueEmail('friend'));
    await friend.close();

    await page.reload();
    await expect(page.getByRole('row', { name: /Waiting for their first payment/ })).toBeVisible();

    const staffEmail = uniqueEmail('refadmin');
    const { secret } = fixture('create-staff-ready', staffEmail, STAFF_PASSWORD, 'PLATFORM_ADMIN') as { secret: string };
    const staff = await browser.newPage();
    await staff.goto('/admin/login');
    await staff.getByLabel('Email address').fill(staffEmail);
    await staff.getByLabel('Password').fill(STAFF_PASSWORD);
    await staff.getByRole('button', { name: 'Sign In' }).click();
    await staff.getByLabel('Verification code').fill(totp(secret));
    await staff.getByRole('button', { name: 'Verify' }).click();
    await expect(staff.getByRole('heading', { name: 'Welcome, E2E' })).toBeVisible();
    await staff.getByRole('complementary').getByRole('link', { name: 'Referrals' }).click();
    const row = staff.getByRole('row', { name: new RegExp(business) });
    await row.getByRole('button', { name: 'Cancel' }).click();
    const dialog = staff.getByRole('dialog', { name: 'Cancel this referral?' });
    await dialog.getByLabel(/^Reason/).fill('Browser test');
    await dialog.getByRole('button', { name: 'Cancel referral' }).click();
    await expect(row.getByText('Cancelled', { exact: true })).toBeVisible();
    await staff.close();
  });
});
