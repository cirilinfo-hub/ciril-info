import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import type { InquiryStatus, Prisma } from '../../generated/prisma/client.js';
import { page, skipTake } from '../../common/http/pagination.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import { AdminTenantsService } from '../tenants/admin-tenants.service.js';
import type { InquiryConvertDto, InquiryListQuery, InquiryPatchDto } from './sales.dto.js';

/** Enquiries still being worked: a follow-up date on these is a reminder; on closed or spam ones it is ignored. */
export const OPEN_INQUIRY: InquiryStatus[] = ['NEW', 'CONTACTED', 'QUALIFIED'];

/** A follow-up is "on" a day in India: 2026-12-02 means from 00:00 IST that day. */
export const followUpAt = (day: string) => new Date(`${day}T00:00:00+05:30`);
/** The IST calendar day of a follow-up, as the admin form shows it. */
export const followUpDay = (at: Date | null) => (at ? new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) : null);

const person = { select: { id: true, firstName: true, lastName: true, email: true } } as const;

/**
 * Following up website enquiries: who is on it, when to contact them next, notes of every conversation, and turning the
 * enquiry into a customer (a new organisation whose owner is invited, or an existing one). Staff only; all changes audited.
 */
@Injectable()
export class InquiriesService {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly audit: AuditService,
    private readonly tenants: AdminTenantsService,
  ) {}

  async list(user: AuthUser, q: InquiryListQuery) {
    const where: Prisma.ContactInquiryWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.assigned === 'me' ? { assignedToId: user.id } : q.assigned === 'none' ? { assignedToId: null } : {}),
      ...(q.due ? { status: { in: q.status ? [q.status].filter((s) => OPEN_INQUIRY.includes(s)) : OPEN_INQUIRY }, nextFollowUpAt: { lte: new Date() } } : {}),
      ...(q.search
        ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }, { company: { contains: q.search, mode: 'insensitive' } }, { message: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    };
    const [rows, total, counts, due] = await Promise.all([
      this.db.contactInquiry.findMany({
        where,
        // Due follow-ups first, so the list doubles as today's call list; then newest.
        orderBy: q.due ? [{ nextFollowUpAt: 'asc' }] : [{ createdAt: 'desc' }],
        ...skipTake(q),
        omit: { ipAddress: true },
        include: { assignedTo: person, tenant: { select: { id: true, name: true } }, _count: { select: { notes: true, quotes: true } } },
      }),
      this.db.contactInquiry.count({ where }),
      this.db.contactInquiry.groupBy({ by: ['status'], _count: true }),
      this.db.contactInquiry.count({ where: { status: { in: OPEN_INQUIRY }, nextFollowUpAt: { lte: new Date() } } }),
    ]);
    return {
      ...page(rows.map((r) => ({ ...r, nextFollowUpOn: followUpDay(r.nextFollowUpAt) })), total, q),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      due,
    };
  }

  async get(id: string) {
    const q = await this.db.contactInquiry.findUnique({
      where: { id },
      omit: { ipAddress: true },
      include: {
        assignedTo: person,
        tenant: { select: { id: true, name: true, status: true, customerAccount: { select: { accountNo: true, billingEmail: true } } } },
        notes: { orderBy: { createdAt: 'desc' }, select: { id: true, body: true, createdAt: true, author: person } },
        quotes: { orderBy: { createdAt: 'desc' }, select: { id: true, number: true, title: true, status: true, createdAt: true } },
      },
    });
    if (!q) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Enquiry not found.' });
    // Not linked yet: customers who already use this email, so staff link them instead of making a duplicate.
    const matches = q.tenantId
      ? []
      : await this.db.tenant.findMany({
          where: { status: { not: 'CLOSED' }, OR: [{ customerAccount: { billingEmail: { equals: q.email, mode: 'insensitive' } } }, { memberships: { some: { status: 'ACTIVE', user: { email: { equals: q.email, mode: 'insensitive' } } } } }] },
          select: { id: true, name: true, customerAccount: { select: { accountNo: true } } },
          take: 5,
        });
    return { ...q, nextFollowUpOn: followUpDay(q.nextFollowUpAt), matches };
  }

  /** Staff who can work enquiries: the choices for "assigned to". */
  assignees() {
    return this.db.user.findMany({
      where: { status: 'ACTIVE', platformRole: { permissions: { some: { permission: { key: 'platform:inquiries:read' } } } } },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, email: true },
    });
  }

  async update(user: AuthUser, id: string, dto: InquiryPatchDto, meta: RequestMeta) {
    const before = await this.db.contactInquiry.findUnique({ where: { id }, select: { status: true, assignedToId: true, nextFollowUpAt: true } });
    if (!before) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Enquiry not found.' });
    if (dto.status === undefined && dto.assignedToId === undefined && dto.nextFollowUpOn === undefined) {
      throw new BadRequestException({ code: 'NOTHING_TO_CHANGE', message: 'Nothing to change.' });
    }
    if (dto.assignedToId) {
      const ok = await this.db.user.count({ where: { id: dto.assignedToId, status: 'ACTIVE', platformRole: { permissions: { some: { permission: { key: 'platform:inquiries:read' } } } } } });
      if (!ok) throw new BadRequestException({ code: 'INVALID_ASSIGNEE', message: 'Choose a staff member who can see enquiries.' });
    }
    let next: Date | null | undefined;
    if (dto.nextFollowUpOn !== undefined) {
      next = dto.nextFollowUpOn === null ? null : followUpAt(dto.nextFollowUpOn);
      if (next && (Number.isNaN(next.getTime()) || followUpDay(next) !== dto.nextFollowUpOn)) {
        throw new BadRequestException({ code: 'INVALID_DATE', message: 'Enter a real follow-up date.' });
      }
    }
    const data: Prisma.ContactInquiryUncheckedUpdateInput = {
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.assignedToId !== undefined ? { assignedToId: dto.assignedToId } : {}),
      // A new date re-arms the reminder; the same date leaves it as it was.
      ...(next !== undefined && next?.getTime() !== before.nextFollowUpAt?.getTime() ? { nextFollowUpAt: next, followUpNotifiedAt: null } : {}),
    };
    await this.db.contactInquiry.update({ where: { id }, data });
    await this.audit.record({
      action: dto.status !== undefined && dto.assignedToId === undefined && dto.nextFollowUpOn === undefined ? 'inquiry.status' : 'inquiry.update',
      actorId: user.id, entityType: 'inquiry', entityId: id, meta,
      metadata: { ...(dto.status !== undefined ? { status: dto.status } : {}), ...(dto.assignedToId !== undefined ? { assignedToId: dto.assignedToId } : {}), ...(dto.nextFollowUpOn !== undefined ? { nextFollowUpOn: dto.nextFollowUpOn } : {}) },
    });
    // Telling the new assignee is a courtesy, as everywhere else: it never fails the change.
    if (dto.assignedToId && dto.assignedToId !== before.assignedToId && dto.assignedToId !== user.id) {
      const q = await this.db.contactInquiry.findUniqueOrThrow({ where: { id }, select: { name: true } });
      await this.db.notification.create({ data: { userId: dto.assignedToId, type: 'inquiry.assigned', title: `Enquiry from ${q.name} assigned to you`.slice(0, 200), link: `/inquiries?open=${id}` } }).catch(() => undefined);
    }
  }

  async addNote(user: AuthUser, id: string, body: string, meta: RequestMeta) {
    const exists = await this.db.contactInquiry.count({ where: { id } });
    if (!exists) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Enquiry not found.' });
    const note = await this.db.$transaction(async (tx) => {
      const n = await tx.inquiryNote.create({ data: { inquiryId: id, authorId: user.id, body }, select: { id: true, body: true, createdAt: true, author: person } });
      // A first note means someone has been in touch.
      await tx.contactInquiry.updateMany({ where: { id, status: 'NEW' }, data: { status: 'CONTACTED' } });
      // The note text is not copied into the audit log: it can hold personal details.
      await this.audit.record({ action: 'inquiry.note', actorId: user.id, entityType: 'inquiry', entityId: id, metadata: { noteId: n.id }, meta }, tx);
      return n;
    });
    return note;
  }

  /**
   * Turns the enquiry into a customer. With `tenantId` it is linked to that existing organisation. Otherwise a new
   * organisation is created and its owner invited by email (or added at once if they already have a customer login),
   * exactly like Admin > Customers > New. A NEW or CONTACTED enquiry becomes QUALIFIED.
   */
  async convert(user: AuthUser, id: string, dto: InquiryConvertDto, meta: RequestMeta) {
    const q = await this.db.contactInquiry.findUnique({ where: { id }, select: { id: true, tenantId: true, status: true } });
    if (!q) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Enquiry not found.' });
    if (q.tenantId) throw new ConflictException({ code: 'ALREADY_LINKED', message: 'This enquiry is already linked to a customer.' });
    const status = q.status === 'NEW' || q.status === 'CONTACTED' ? { status: 'QUALIFIED' as const } : {};

    if (dto.tenantId) {
      const t = await this.db.tenant.findUnique({ where: { id: dto.tenantId }, select: { id: true, status: true } });
      if (!t || t.status === 'CLOSED') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Customer not found.' });
      await this.db.$transaction(async (tx) => {
        const r = await tx.contactInquiry.updateMany({ where: { id, tenantId: null }, data: { tenantId: t.id, ...status } });
        if (r.count === 0) throw new ConflictException({ code: 'ALREADY_LINKED', message: 'This enquiry is already linked to a customer.' });
        await this.audit.record({ action: 'inquiry.link', actorId: user.id, tenantId: t.id, entityType: 'inquiry', entityId: id, metadata: { tenantId: t.id }, meta }, tx);
      });
      return { tenantId: t.id, ownerInvited: false };
    }

    const r = await this.tenants.create(
      user,
      { name: dto.organisationName!, owner: { email: dto.owner!.email, firstName: dto.owner!.firstName, lastName: dto.owner!.lastName }, phone: dto.phone ?? null, country: dto.country },
      meta,
      async (tx, tenantId) => {
        // Inside the same transaction: a customer is never created without the enquiry knowing, or twice.
        const linked = await tx.contactInquiry.updateMany({ where: { id, tenantId: null }, data: { tenantId, ...status } });
        if (linked.count === 0) throw new ConflictException({ code: 'ALREADY_LINKED', message: 'This enquiry is already linked to a customer.' });
        await this.audit.record({ action: 'inquiry.convert', actorId: user.id, tenantId, entityType: 'inquiry', entityId: id, metadata: { tenantId }, meta }, tx);
      },
    );
    return { tenantId: r.id, ownerInvited: r.ownerInvited };
  }
}
