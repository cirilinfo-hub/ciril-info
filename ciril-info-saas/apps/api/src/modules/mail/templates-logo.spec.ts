import { describe, expect, it } from 'vitest';
import { renderEmail } from './templates.js';

const msg = { to: 'asha@example.test', template: 'verify-email', data: { firstName: 'Asha', link: 'https://app.cirilinfo.com/v' } } as const;

describe('email logo', () => {
  it('shows the logo from the public website, with the company name as alternative text', () => {
    expect(renderEmail(msg, 'https://cirilinfo.com').html).toContain('<img src="https://cirilinfo.com/brand/logo.png" alt="Ciril Info"');
  });

  it('does not double the slash when the website address ends with one', () => {
    expect(renderEmail(msg, 'https://cirilinfo.com/').html).toContain('src="https://cirilinfo.com/brand/logo.png"');
  });
});
