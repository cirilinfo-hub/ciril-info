import type { PlatformPrisma } from '../../database/prisma-clients.js';
import type { StaffNotifier } from '../notifications/staff-notifier.service.js';
import { ServiceOrdersHandler } from './service-orders.handler.js';

function setup(type: string | null) {
  const findUnique = vi.fn().mockResolvedValue(
    type === null ? null : { tenant: { name: 'Sharma Textiles' }, items: [{ plan: { name: 'Business Website', product: { name: 'Website Design', type } } }] },
  );
  const notify = vi.fn().mockResolvedValue(1);
  const handler = new ServiceOrdersHandler({ subscription: { findUnique } } as unknown as PlatformPrisma, { notify } as unknown as StaffNotifier);
  return { handler, notify };
}

describe('service orders', () => {
  it('tells staff about a first payment for a website design plan', async () => {
    const { handler, notify } = setup('WEBSITE_DESIGN');
    expect(await handler.handle('subscription.activated', { subscriptionId: 's1', renewal: false })).toBe(true);
    expect(notify).toHaveBeenCalledWith('subscriptions:write', expect.objectContaining({ type: 'service.order', title: 'New Website Design order: Business Website', link: '/subscriptions' }));
  });

  it('tells staff what to do for business email and WordPress hosting', async () => {
    for (const [type, step] of [['BUSINESS_EMAIL', 'Create their mailboxes'], ['WORDPRESS_HOSTING', 'install WordPress']] as const) {
      const { handler, notify } = setup(type);
      expect(await handler.handle('subscription.activated', { subscriptionId: 's1', renewal: false })).toBe(true);
      expect(notify.mock.calls[0]![1].body).toContain(step);
    }
  });

  it('stays quiet for hosting, renewals, other events and missing subscriptions', async () => {
    for (const [type, event, renewal] of [['WEB_HOSTING', 'subscription.activated', false], ['WEBSITE_DESIGN', 'subscription.activated', true], ['WEBSITE_DESIGN', 'subscription.cancelled', false], [null, 'subscription.activated', false]] as const) {
      const { handler, notify } = setup(type);
      expect(await handler.handle(event, { subscriptionId: 's1', renewal })).toBe(false);
      expect(notify).not.toHaveBeenCalled();
    }
  });
});
