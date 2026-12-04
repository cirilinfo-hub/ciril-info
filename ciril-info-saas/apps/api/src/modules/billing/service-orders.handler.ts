import { Injectable } from '@nestjs/common';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import type { ProductType } from '../../generated/prisma/client.js';
import { StaffNotifier } from '../notifications/staff-notifier.service.js';

/** Work our team delivers by hand: nothing sets these up automatically, so a paid order must reach a person. */
export const SERVICE_PRODUCT_TYPES: readonly ProductType[] = ['WEBSITE_DESIGN', 'WEBSITE_DEVELOPMENT', 'WEBSITE_MAINTENANCE', 'SEO', 'DIGITAL_MARKETING'];

/**
 * A first payment for a service plan (website design, development, SEO…) tells staff to start the project.
 * Renewals are not new work, so they send nothing. Running twice only sends a second notice.
 */
@Injectable()
export class ServiceOrdersHandler {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly staff: StaffNotifier,
  ) {}

  /** Returns true when the event was a new service order and staff were told. */
  async handle(type: string, payload: unknown): Promise<boolean> {
    if (type !== 'subscription.activated') return false;
    const p = payload as { subscriptionId?: string; renewal?: boolean } | null;
    if (!p?.subscriptionId || p.renewal) return false;
    const sub = await this.db.subscription.findUnique({
      where: { id: p.subscriptionId },
      select: { tenant: { select: { name: true } }, items: { take: 1, orderBy: { createdAt: 'asc' }, select: { plan: { select: { name: true, product: { select: { name: true, type: true } } } } } } },
    });
    const plan = sub?.items[0]?.plan;
    if (!sub || !plan || !SERVICE_PRODUCT_TYPES.includes(plan.product.type)) return false;
    await this.staff.notify('subscriptions:write', {
      type: 'service.order',
      title: `New ${plan.product.name} order: ${plan.name}`.slice(0, 190),
      body: `${sub.tenant.name} has paid. Contact them to start the project.`.slice(0, 500),
      link: '/subscriptions',
    });
    return true;
  }
}
