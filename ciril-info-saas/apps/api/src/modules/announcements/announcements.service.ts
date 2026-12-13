import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { page, skipTake, type ListQueryDto } from '../../common/http/pagination.js';
import { PlatformPrisma, type Tx } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import { parseKbBody } from '../kb/kb-body.js';
import { MailService } from '../mail/mail.service.js';
import type { AnnouncementDto, AnnouncementListQuery, AnnouncementPatchDto, PublishAnnouncementDto } from './announcements.dto.js';

/** Today's date in India, as the database stores a day (midnight UTC). */
const today = () => new Date(`${new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`);

/** Active people in active organisations. */
const ACTIVE_MEMBER: Prisma.TenantMembershipWhereInput = { status: 'ACTIVE', tenant: { status: 'ACTIVE' } };
/** Who is emailed: the people who run the account. */
const EMAIL_ROLES = ['TENANT_OWNER', 'TENANT_ADMIN'];

type Row = Prisma.AnnouncementGetPayload<object>;

/**
 * Service announcements. Staff with content:write write and publish them; customers
 * only ever see PUBLISHED ones that have not passed their last day. Every write is audited.
 */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private view(a: Row) {
    return { ...a, expiresOn: a.expiresOn?.toISOString().slice(0, 10) ?? null };
  }
  private day(value: string | null | undefined) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const at = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException({ code: 'ANNOUNCEMENT_INVALID', message: 'Enter a real last day.' });
    }
    return at;
  }
  private async find(id: string, tx: Tx | PlatformPrisma = this.db) {
    const row = await tx.announcement.findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Announcement not found.' });
    return row;
  }
  private log(user: AuthUser, meta: RequestMeta, action: string, entityId: string, metadata?: Record<string, unknown>) {
    return this.audit.record({ action, actorId: user.id, entityType: 'announcement', entityId, metadata, meta });
  }

  // ------------------------------------------------------------ staff
  async list(q: AnnouncementListQuery) {
    const where: Prisma.AnnouncementWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.announcement.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.db.announcement.count({ where }),
    ]);
    return page(rows.map((r) => this.view(r)), total, q);
  }

  async get(id: string) {
    return this.view(await this.find(id));
  }

  async create(user: AuthUser, dto: AnnouncementDto, meta: RequestMeta) {
    const row = await this.db.announcement.create({ data: { title: dto.title, body: dto.body, expiresOn: this.day(dto.expiresOn) } });
    await this.log(user, meta, 'announcement.create', row.id, { title: row.title });
    return this.view(row);
  }

  async update(user: AuthUser, id: string, dto: AnnouncementPatchDto, meta: RequestMeta) {
    await this.find(id);
    const row = await this.db.announcement.update({ where: { id }, data: { title: dto.title, body: dto.body, expiresOn: this.day(dto.expiresOn) } });
    await this.log(user, meta, 'announcement.update', id, { title: row.title });
    return this.view(row);
  }

  async publish(user: AuthUser, id: string, dto: PublishAnnouncementDto, meta: RequestMeta) {
    const result = await this.db.$transaction(
      async (tx) => {
        const current = await this.find(id, tx);
        if (current.expiresOn && current.expiresOn < today()) {
          throw new ConflictException({ code: 'ANNOUNCEMENT_EXPIRED', message: 'The last day has passed. Change it or remove it first.' });
        }
        const row = await tx.announcement.update({
          where: { id },
          data: { status: 'PUBLISHED', publishedAt: current.status === 'PUBLISHED' ? current.publishedAt : new Date() },
        });
        let sent = { bell: 0, email: 0 };
        if (dto.bell || dto.email) {
          // Claiming notifiedAt in one statement stops two clicks at once from sending twice.
          const claim = await tx.announcement.updateMany({ where: { id, notifiedAt: null }, data: { notifiedAt: new Date() } });
          if (claim.count) sent = await this.send(tx, row, dto);
        }
        return { row: await this.find(id, tx), sent };
      },
      { timeout: 60_000 },
    );
    await this.log(user, meta, 'announcement.publish', id, { title: result.row.title, ...result.sent });
    return { ...this.view(result.row), sent: result.sent };
  }

  private async send(tx: Tx, a: Row, dto: PublishAnnouncementDto) {
    const sent = { bell: 0, email: 0 };
    if (dto.bell) {
      const members = await tx.tenantMembership.findMany({
        where: { ...ACTIVE_MEMBER, user: { status: 'ACTIVE' } },
        distinct: ['userId'],
        select: { userId: true },
      });
      // No organisation on the notice: a person in several organisations gets it once, and sees it in each.
      const created = await tx.notification.createMany({
        data: members.map((m) => ({ userId: m.userId, type: 'announcement', title: a.title, link: '/announcements' })),
      });
      sent.bell = created.count;
    }
    if (dto.email) {
      const owners = await tx.tenantMembership.findMany({
        where: { ...ACTIVE_MEMBER, role: { key: { in: EMAIL_ROLES } }, user: { status: 'ACTIVE', emailVerifiedAt: { not: null } } },
        distinct: ['userId'],
        select: { user: { select: { email: true } } },
      });
      const link = `${this.config.getOrThrow<string>('CUSTOMER_PORTAL_URL').replace(/\/$/, '')}/announcements`;
      await this.mail.enqueueMany(owners.map((o) => ({ template: 'announcement', to: o.user.email, data: { title: a.title, body: a.body, link } })), tx);
      sent.email = owners.length;
    }
    return sent;
  }

  async archive(user: AuthUser, id: string, meta: RequestMeta) {
    await this.find(id);
    const row = await this.db.announcement.update({ where: { id }, data: { status: 'ARCHIVED' } });
    await this.log(user, meta, 'announcement.archive', id, { title: row.title });
    return this.view(row);
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const row = await this.find(id);
    if (row.status === 'PUBLISHED') {
      throw new ConflictException({ code: 'ANNOUNCEMENT_PUBLISHED', message: 'Archive this announcement before deleting it.' });
    }
    await this.db.announcement.delete({ where: { id } });
    await this.log(user, meta, 'announcement.delete', id, { title: row.title });
  }

  // ------------------------------------------------------------ customers
  async current(q: ListQueryDto) {
    const where: Prisma.AnnouncementWhereInput = { status: 'PUBLISHED', OR: [{ expiresOn: null }, { expiresOn: { gte: today() } }] };
    const [rows, total] = await Promise.all([
      this.db.announcement.findMany({ where, orderBy: { publishedAt: 'desc' }, ...skipTake(q) }),
      this.db.announcement.count({ where }),
    ]);
    return page(
      rows.map((r) => ({ id: r.id, title: r.title, blocks: parseKbBody(r.body), publishedAt: r.publishedAt })),
      total,
      q,
    );
  }
}
