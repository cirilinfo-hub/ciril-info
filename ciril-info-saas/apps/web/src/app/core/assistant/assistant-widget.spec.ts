import { assistantEnabled } from './assistant-widget';

describe('assistantEnabled', () => {
  it('shows the assistant on the website and the customer portal only', () => {
    expect(assistantEnabled('public')).toBe(true);
    expect(assistantEnabled('customer')).toBe(true);
    expect(assistantEnabled('admin')).toBe(false);
    expect(assistantEnabled('local')).toBe(false);
  });
});
