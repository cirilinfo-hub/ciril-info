import { expect, test } from '@playwright/test';
import { linkFromEmail, uniqueEmail } from './support/helpers';

const PASSWORD = 'Correct-Horse-42!';

/** A customer opens Reports and downloads the year as a spreadsheet file. The figures themselves are covered by the API tests. */
test.describe('Reports', () => {
  test('open and download', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'full journey runs once');
    const email = uniqueEmail('reports');
    await page.goto('/portal/register');
    await page.getByLabel('First name').fill('Ravi');
    await page.getByLabel('Last name').fill('Iyer');
    await page.getByLabel('Business name').fill('Ravi Iyer Co');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByRole('heading', { name: 'Check Your Email' })).toBeVisible();
    await page.goto((await linkFromEmail(email, 'verify-email')).replace(/^https?:\/\/[^/]+/, ''));
    await expect(page.getByText('Your email is verified')).toBeVisible();
    await page.getByRole('link', { name: 'Sign In' }).click();
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, Ravi' })).toBeVisible();

    await page.getByRole('complementary').getByRole('link', { name: 'Reports' }).click();
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
    await expect(page.getByText('Nothing was billed in this financial year.')).toBeVisible();
    await expect(page.getByLabel('Financial year')).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(/^transactions-\d{4}-\d{2}\.csv$/);
  });
});
