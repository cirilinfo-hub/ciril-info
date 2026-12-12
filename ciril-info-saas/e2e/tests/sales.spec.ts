import { expect, test, type Page } from '@playwright/test';
import { API, fixture, linkFromEmail, totp, uniqueEmail } from './support/helpers';

const STAFF_PASSWORD = 'Staff-Strong-Passphrase-9';
const CUSTOMER_PASSWORD = 'Correct-Horse-42!';

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await fetch(`${API}/api/v1/${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
};

async function staffSignIn(page: Page, email: string, secret: string) {
  await page.goto('/admin/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByLabel('Verification code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, E2E' })).toBeVisible();
}

/** From a website enquiry to an invoice: staff follow it up and quote, the customer accepts in the client area. */
test.describe('Enquiries and quotes', () => {
  test('staff follow up an enquiry, link the customer and send a quote; the customer accepts it and gets the invoice', async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'runs once');
    test.setTimeout(180_000);
    const tag = Math.random().toString(36).slice(2, 8);
    const org = `PW Quote Org ${tag}`;
    const email = uniqueEmail('quote');
    await call('POST', 'auth/register', { firstName: 'Asha', lastName: 'Rao', email, password: CUSTOMER_PASSWORD, organisationName: org, acceptTerms: true });
    await call('POST', 'auth/verify-email', { token: new URL(await linkFromEmail(email, 'verify-email')).searchParams.get('token') });
    const token = (await call('POST', 'auth/login', { email, password: CUSTOMER_PASSWORD, portal: 'customer' }))['accessToken'] as string;
    await call('POST', 'organisation/addresses', { line1: '9 Temple Street', city: 'Madurai', stateCode: '33', postalCode: '625001' }, token);
    // The same person asks through the website.
    const { id: inquiryId } = fixture('add-inquiry', email, 'Asha Rao', org) as { id: string };

    // --- Staff: follow up, link the customer, write and send a quote.
    const staffEmail = uniqueEmail('quoteadmin');
    const { secret } = fixture('create-staff-ready', staffEmail, STAFF_PASSWORD, 'SUPER_ADMIN') as { secret: string };
    const ctx = await browser.newContext();
    const staff = await ctx.newPage();
    await staffSignIn(staff, staffEmail, secret);
    await staff.goto(`/admin/inquiries?open=${inquiryId}`);
    const dlg = staff.getByRole('dialog', { name: `Asha Rao · ${org}` });
    await expect(dlg).toBeVisible();
    await dlg.getByLabel('Assigned to').selectOption({ label: 'E2E Staff (you)' });
    await dlg.getByLabel('New note').fill('Called her. Five-page site plus monthly SEO.');
    await dlg.getByRole('button', { name: 'Add note' }).click();
    await expect(dlg.getByText('Called her. Five-page site plus monthly SEO.')).toBeVisible();
    await expect(dlg.getByLabel('Status')).toHaveValue('CONTACTED');
    // She already has an account with this email: link it instead of creating a duplicate.
    await dlg.getByRole('button', { name: 'Link' }).click();
    await expect(staff.getByText('Enquiry linked to the customer.')).toBeVisible();
    await expect(dlg.getByText(org, { exact: true })).toBeVisible();
    await dlg.getByRole('link', { name: 'New quote' }).click();

    await expect(staff.getByRole('heading', { name: 'New quote', level: 1 })).toBeVisible();
    await expect(staff.getByText(org, { exact: true })).toBeVisible(); // the customer came from the enquiry
    await staff.getByLabel('Title').fill(`Website and SEO ${tag}`);
    await staff.locator('#ql-d0').fill('Website design and build');
    await staff.locator('#ql-s0').fill('998314');
    await staff.locator('#ql-p0').fill('25000');
    await staff.getByRole('button', { name: 'Add line' }).click();
    await staff.locator('#ql-d1').fill('SEO retainer');
    await staff.locator('#ql-p1').fill('8000');
    await staff.getByRole('row', { name: /SEO retainer/ }).getByLabel('Every period').check();
    await expect(staff.getByLabel('Recurring lines are billed')).toHaveValue('MONTHLY');
    await staff.getByRole('button', { name: 'Save and send' }).click();
    await staff.getByRole('dialog', { name: 'Send this quote?' }).getByRole('button', { name: 'Send quote' }).click();
    await expect(staff.getByText(/^Quote QT-\d{4}-\d{2}-\d{6} sent to /)).toBeVisible();
    const heading = staff.getByRole('heading', { level: 1, name: /^QT-\d{4}-\d{2}-\d{6}:/ });
    await expect(heading).toBeVisible();
    const number = (await heading.textContent())!.split(':')[0]!.trim();
    await expect(staff.locator('.cf-badge', { hasText: /^Sent$/ })).toBeVisible();

    // --- Customer: the quote is waiting; accepting issues the invoice.
    await linkFromEmail(email, '/quotes/');
    await page.goto('/portal/login');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(CUSTOMER_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, Asha' })).toBeVisible();
    await page.getByRole('complementary').getByRole('link', { name: 'Quotes' }).click();
    await page.getByRole('row', { name: new RegExp(number) }).getByRole('link', { name: 'Review' }).click();
    await expect(page.getByRole('heading', { name: number, level: 1 })).toBeVisible();
    await expect(page.getByText('SEO retainer')).toBeVisible();
    await expect(page.getByText(/every month for the recurring items/)).toBeVisible();
    await page.getByRole('button', { name: 'Accept quote' }).click();
    await page.getByRole('dialog', { name: 'Accept this quote?' }).getByRole('button', { name: 'Accept and get invoice' }).click();

    await expect(page.getByRole('heading', { name: /^INV-/, level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: number })).toBeVisible();
    await expect(page.getByText('SAC 998314')).toBeVisible();
    await expect(page.getByText('SEO retainer (monthly)')).toBeVisible();

    // --- Staff see it accepted.
    await staff.reload();
    await expect(staff.locator('.cf-badge', { hasText: /^Accepted$/ })).toBeVisible();
    await ctx.close();
  });
});
