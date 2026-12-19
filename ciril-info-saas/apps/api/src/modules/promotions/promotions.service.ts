import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { page, skipTake } from '../../common/http/pagination.js';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import type { PromotionDto, PromotionListQuery, PromotionPatchDto } from './promotions.dto.js';
import { isLive, isSafeLink, newest } from './promotion-rules.js';

type Row = Prisma.PromotionGetPayload<object>;

const invalid = (message: string) => new BadRequestException({ code: 'PROMOTION_INVALID', message });

/** What a promotion looks like once merged: the fields the checks care about. */
type Merged = Pick<Row, 'showBanner' | 'bannerText' | 'showPopup' | 'popupTitle' | 'ctaLabel' | 'ctaUrl' | 'startsAt' | 'endsAt'>;

/**
 * Promotions shown on the public website. Staff with pricing:write manage them; visitors only
 * ever see what is live right now (see {@link active}). Every write is audited.
 */
@Injectable()
export class PromotionsService {
  constructor(
    private readonly db: PlatformPrisma,
    private readonly audit: AuditService,
  ) {}

  private async view(row: Row) {
    const coupon = row.couponId ? await this.db.coupon.findUnique({ where: { id: row.couponId }, select: { code: true } }) : null;
    return { ...row, couponCode: coupon?.code ?? null };
  }

  private check(m: Merged) {
    if (!m.showBanner && !m.showPopup) throw invalid('Choose a banner, a popup, or both.');
    if (m.showBanner && !m.bannerText) throw invalid('Write the banner text.');
    if (m.showPopup && !m.popupTitle) throw invalid('Write the popup title.');
    if (m.endsAt && m.endsAt <= m.startsAt) throw invalid('The end must be after the start.');
    if (m.ctaUrl) {
      if (!isSafeLink(m.ctaUrl)) throw invalid('Use a page on this site, like /pricing, or an https:// address.');
      if (!m.ctaLabel) throw invalid('Write the button text.');
    } else if (m.ctaLabel) {
      throw invalid('Add the page the button opens, or clear the button text.');
    }
  }

  private async couponId(code: string | null | undefined) {
    if (code === undefined) return undefined;
    if (code === null) return null;
    const c = await this.db.coupon.findUnique({ where: { code }, select: { id: true } });
    if (!c) throw invalid('No coupon has that code.');
    return c.id;
  }

  private async find(id: string) {
    const row = await this.db.promotion.findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Promotion not found.' });
    return row;
  }

  private data(dto: PromotionPatchDto, couponId: string | null | undefined): Prisma.PromotionUncheckedUpdateInput {
    return {
      title: dto.title,
      description: dto.description,
      showBanner: dto.showBanner,
      bannerText: dto.bannerText,
      showPopup: dto.showPopup,
      popupTitle: dto.popupTitle,
      popupBody: dto.popupBody,
      ctaLabel: dto.ctaLabel,
      ctaUrl: dto.ctaUrl,
      couponId,
      startsAt: dto.startsAt === undefined ? undefined : new Date(dto.startsAt),
      endsAt: dto.endsAt === undefined ? undefined : dto.endsAt === null ? null : new Date(dto.endsAt),
      isActive: dto.isActive,
    };
  }

  private log(user: AuthUser, meta: RequestMeta, action: string, id: string, title: string) {
    return this.audit.record({ action, actorId: user.id, entityType: 'promotion', entityId: id, metadata: { title }, meta });
  }

  // ------------------------------------------------------------ staff
  async list(q: PromotionListQuery) {
    const where: Prisma.PromotionWhereInput = q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {};
    const [rows, total] = await Promise.all([
      this.db.promotion.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.db.promotion.count({ where }),
    ]);
    return page(await Promise.all(rows.map((r) => this.view(r))), total, q);
  }

  async get(id: string) {
    return this.view(await this.find(id));
  }

  async create(user: AuthUser, dto: PromotionDto, meta: RequestMeta) {
    const couponId = await this.couponId(dto.couponCode);
    this.check({
      showBanner: dto.showBanner ?? false,
      bannerText: dto.bannerText ?? null,
      showPopup: dto.showPopup ?? false,
      popupTitle: dto.popupTitle ?? null,
      ctaLabel: dto.ctaLabel ?? null,
      ctaUrl: dto.ctaUrl ?? null,
      startsAt: new Date(dto.startsAt),
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
    });
    const row = await this.db.promotion.create({ data: { ...(this.data(dto, couponId) as Prisma.PromotionUncheckedCreateInput), title: dto.title, startsAt: new Date(dto.startsAt) } });
    await this.log(user, meta, 'promotion.create', row.id, row.title);
    return this.view(row);
  }

  async update(user: AuthUser, id: string, dto: PromotionPatchDto, meta: RequestMeta) {
    const current = await this.find(id);
    const couponId = await this.couponId(dto.couponCode);
    const data = this.data(dto, couponId);
    this.check({
      showBanner: dto.showBanner ?? current.showBanner,
      bannerText: dto.bannerText === undefined ? current.bannerText : dto.bannerText,
      showPopup: dto.showPopup ?? current.showPopup,
      popupTitle: dto.popupTitle === undefined ? current.popupTitle : dto.popupTitle,
      ctaLabel: dto.ctaLabel === undefined ? current.ctaLabel : dto.ctaLabel,
      ctaUrl: dto.ctaUrl === undefined ? current.ctaUrl : dto.ctaUrl,
      startsAt: (data.startsAt as Date | undefined) ?? current.startsAt,
      endsAt: data.endsAt === undefined ? current.endsAt : (data.endsAt as Date | null),
    });
    const row = await this.db.promotion.update({ where: { id }, data });
    await this.log(user, meta, 'promotion.update', id, row.title);
    return this.view(row);
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const row = await this.find(id);
    await this.db.promotion.delete({ where: { id } });
    await this.log(user, meta, 'promotion.delete', id, row.title);
  }

  // ------------------------------------------------------------ visitors
  /** The one banner and one popup that are live now. Only what the website needs. */
  async active(now: Date = new Date()) {
    const candidates = await this.db.promotion.findMany({
      where: { isActive: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }], AND: [{ OR: [{ showBanner: true }, { showPopup: true }] }] },
      orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });
    const live = candidates.filter((p) => isLive(p, now));
    const banner = newest(live.filter((p) => p.showBanner && p.bannerText));
    const popup = newest(live.filter((p) => p.showPopup && p.popupTitle));
    const ids = [banner?.couponId, popup?.couponId].filter((x): x is string => !!x);
    const coupons = ids.length
      ? await this.db.coupon.findMany({ where: { id: { in: ids }, isActive: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] }, select: { id: true, code: true } })
      : [];
    const codeOf = (id: string | null | undefined) => coupons.find((c) => c.id === id)?.code ?? null;
    const button = (p: Row) => (p.ctaLabel && p.ctaUrl && isSafeLink(p.ctaUrl) ? { ctaLabel: p.ctaLabel, ctaUrl: p.ctaUrl } : { ctaLabel: null, ctaUrl: null });
    return {
      banner: banner ? { id: banner.id, text: banner.bannerText as string, ...button(banner), couponCode: codeOf(banner.couponId) } : null,
      popup: popup
        ? { id: popup.id, version: popup.updatedAt.getTime(), title: popup.popupTitle as string, body: popup.popupBody, ...button(popup), couponCode: codeOf(popup.couponId) }
        : null,
    };
  }
}
