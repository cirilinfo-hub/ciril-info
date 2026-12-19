import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { page, skipTake } from '../../common/http/pagination.js';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthUser, TenantContext } from '../auth/auth.types.js';
import { StaffNotifier } from '../notifications/staff-notifier.service.js';
import type { FeedbackListQuery, SubmitFeedbackDto } from './feedback.dto.js';
import { FEEDBACK_DAILY_LIMIT, cleanPage } from './feedback-rules.js';

const DAY_MS = 24 * 3_600_000;
const LABEL: Record<string, string> = { PORTAL: 'Portal', HOSTING: 'Hosting', DOMAINS: 'Domains', BILLING: 'Billing', SUPPORT: 'Support', OTHER: 'Other' };

/** What customers tell us. Customers can send; only staff with support:read can read. */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly staff: StaffNotifier,
  ) {}

  async submit(ctx: TenantContext, dto: SubmitFeedbackDto, now: Date = new Date()): Promise<{ received: true }> {
    const recent = await this.db.feedback.count({ where: { userId: ctx.userId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } } });
    if (recent >= FEEDBACK_DAILY_LIMIT) {
      throw new HttpException({ code: 'FEEDBACK_LIMIT', message: 'You have sent a lot of feedback today. Please try again tomorrow.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    // Who it is from comes from the session; nothing about identity is taken from the request.
    const row = await this.db.feedback.create({
      data: {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        rating: dto.rating,
        category: dto.category,
        message: dto.message,
        page: cleanPage(dto.page),
        contactOk: dto.contactOk ?? true,
      },
    });
    // No customer words in the notice: it only says that something arrived.
    await this.staff.notify('support:read', {
      type: 'feedback.new',
      title: 'New customer feedback',
      body: `Rating ${row.rating} of 5, ${LABEL[row.category] ?? row.category}`,
      link: '/feedback',
    });
    return { received: true };
  }

  async list(q: FeedbackListQuery) {
    const where: Prisma.FeedbackWhereInput = {
      ...(q.category ? { category: q.category } : {}),
      ...(q.rating ? { rating: q.rating } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.feedback.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        select: {
          id: true, rating: true, category: true, message: true, page: true, contactOk: true, status: true, createdAt: true,
          user: { select: { firstName: true, lastName: true, email: true } },
          tenant: { select: { name: true } },
        },
      }),
      this.db.feedback.count({ where }),
    ]);
    return page(rows.map(({ user, ...r }) => ({ ...r, user: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email } })), total, q);
  }

  async summary(now: Date = new Date()) {
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [agg, unread] = await Promise.all([
      this.db.feedback.aggregate({ where: { createdAt: { gte: since } }, _avg: { rating: true }, _count: { _all: true } }),
      this.db.feedback.count({ where: { status: 'NEW' } }),
    ]);
    const avg = agg._avg.rating;
    return { last30Days: { count: agg._count._all, average: avg === null ? null : Math.round(avg * 10) / 10 }, unread };
  }

  async markRead(user: AuthUser, id: string) {
    const found = await this.db.feedback.findUnique({ where: { id }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Feedback not found.' });
    await this.db.feedback.update({ where: { id }, data: { status: 'READ', readById: user.id, readAt: new Date() } });
    return { id, status: 'READ' as const };
  }
}
