import { Injectable } from '@nestjs/common';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import { StaffNotifier } from '../notifications/staff-notifier.service.js';
import { OPEN_INQUIRY } from './inquiries.service.js';

/**
 * Worker: on an open enquiry's follow-up day, its assignee gets one notice ("Follow up with Asha today"); an enquiry
 * nobody has taken goes to everyone who works enquiries. Marked as sent in the same step, so each date reminds once.
 */
@Injectable()
export class FollowUpRemindersService {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly staff: StaffNotifier,
  ) {}

  async run(now = new Date()): Promise<number> {
    const due = await this.db.contactInquiry.findMany({
      where: { status: { in: OPEN_INQUIRY }, nextFollowUpAt: { lte: now }, followUpNotifiedAt: null },
      select: { id: true, name: true, company: true, assignedToId: true },
      orderBy: { nextFollowUpAt: 'asc' },
      take: 200,
    });
    let n = 0;
    for (const q of due) {
      // Claim it first: two workers never remind twice.
      const claimed = await this.db.contactInquiry.updateMany({ where: { id: q.id, followUpNotifiedAt: null }, data: { followUpNotifiedAt: now } });
      if (!claimed.count) continue;
      n++;
      await this.staff.notify(
        'inquiries:read',
        { type: 'inquiry.follow_up', title: `Follow up with ${q.name}${q.company ? ` (${q.company})` : ''} today`.slice(0, 200), link: `/inquiries?open=${q.id}` },
        { onlyUserId: q.assignedToId },
      );
    }
    return n;
  }
}
