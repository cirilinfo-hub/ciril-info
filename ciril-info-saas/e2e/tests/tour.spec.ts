import { expect, test, type Page } from '@playwright/test';
import { fixture, linkFromEmail, totp, uniqueEmail } from './support/helpers';

const CUSTOMER_PASSWORD = 'Correct-Horse-42!';
const STAFF_PASSWORD = 'Staff-Strong-Passphrase-9';

// Browsers driven by tests are not shown the tour unless they ask for it.
const askForTour = (page: Page) => page.addInitScript(() => localStorage.setItem('ci.tour.auto', '1'));

async function registerAndSignIn(page: Page, email: string) {
  await page.goto('/portal/register');
  await page.getByLabel('First name').fill('Tour');
  await page.getByLabel('Last name').fill('Taker');
  await page.getByLabel('Business name').fill('Tour Taker Co');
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
}

test.describe('Walkthrough', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1024, 'the full tour is for desktop widths');

  test('a new customer is toured once, can replay it, and Escape ends it', async ({ page }) => {
    test.setTimeout(120_000);
    await askForTour(page);
    await registerAndSignIn(page, uniqueEmail('tour'));

    const card = page.getByRole('dialog', { name: 'Your dashboard' });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('1 of');
    await card.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('dialog', { name: 'Hosting' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('dialog', { name: 'Hosting' })).toBeVisible();
    // Walk to the end.
    for (let i = 0; i < 20; i++) {
      const done = page.getByRole('button', { name: 'Done' });
      if (await done.isVisible()) break;
      await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
    }
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // Seen: it does not come back by itself.
    await page.reload();
    await expect(page.getByRole('heading', { name: /Welcome, Tour/ })).toBeVisible();
    await page.waitForTimeout(2_500);
    await expect(page.getByRole('dialog')).toBeHidden();

    // Replay from the sidebar; Escape ends it.
    await page.getByRole('complementary', { name: 'Client area navigation' }).getByRole('button', { name: 'Take the tour' }).click();
    await expect(page.getByRole('dialog', { name: 'Your dashboard' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // And from the profile menu.
    await page.locator('.hx-profile-btn').click();
    await page.getByRole('menuitem', { name: /Take the tour/ }).click();
    await expect(page.getByRole('dialog', { name: 'Your dashboard' })).toBeVisible();
  });

  test('a new staff member is shown the admin tour', async ({ page }) => {
    test.setTimeout(120_000);
    await askForTour(page);
    const email = uniqueEmail('tourstaff');
    const { secret } = fixture('create-staff-ready', email, STAFF_PASSWORD, 'SUPER_ADMIN') as { secret: string };
    await page.goto('/admin/login');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(STAFF_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.getByLabel('Verification code').fill(totp(secret));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('dialog', { name: 'Dashboard' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Skip tour' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('without asking, a browser driven by a test is left alone', async ({ page }) => {
    test.setTimeout(120_000);
    await registerAndSignIn(page, uniqueEmail('notour'));
    await expect(page.getByRole('heading', { name: /Welcome, Tour/ })).toBeVisible();
    await page.waitForTimeout(2_500);
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});
