import type { Promotion } from '../admin-promotions.api';

export interface PromotionForm {
  title: string;
  showBanner: boolean;
  bannerText: string;
  showPopup: boolean;
  popupTitle: string;
  popupBody: string;
  ctaLabel: string;
  ctaUrl: string;
  couponCode: string;
  /** Value of an <input type="datetime-local">, in the browser's time zone. */
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** An ISO moment as the browser's datetime-local text. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function emptyForm(now: Date): PromotionForm {
  return {
    title: '', showBanner: true, bannerText: '', showPopup: false, popupTitle: '', popupBody: '', ctaLabel: '', ctaUrl: '', couponCode: '',
    startsAt: toLocalInput(now.toISOString()), endsAt: '', isActive: true,
  };
}

export function formFromPromotion(p: Promotion): PromotionForm {
  return {
    title: p.title, showBanner: p.showBanner, bannerText: p.bannerText ?? '', showPopup: p.showPopup, popupTitle: p.popupTitle ?? '',
    popupBody: p.popupBody ?? '', ctaLabel: p.ctaLabel ?? '', ctaUrl: p.ctaUrl ?? '', couponCode: p.couponCode ?? '',
    startsAt: toLocalInput(p.startsAt), endsAt: p.endsAt ? toLocalInput(p.endsAt) : '', isActive: p.isActive,
  };
}

/** The request body: blank text becomes null (clears it), date-times become ISO. */
export function toPayload(f: PromotionForm): Record<string, unknown> {
  const text = (s: string) => s.trim() || null;
  return {
    title: f.title.trim(),
    showBanner: f.showBanner,
    bannerText: text(f.bannerText),
    showPopup: f.showPopup,
    popupTitle: text(f.popupTitle),
    popupBody: text(f.popupBody),
    ctaLabel: text(f.ctaLabel),
    ctaUrl: text(f.ctaUrl),
    couponCode: text(f.couponCode),
    startsAt: new Date(f.startsAt).toISOString(),
    endsAt: f.endsAt ? new Date(f.endsAt).toISOString() : null,
    isActive: f.isActive,
  };
}

export type PromotionStatus = 'Scheduled' | 'Live' | 'Ended' | 'Off';

export function promotionStatus(p: Pick<Promotion, 'isActive' | 'startsAt' | 'endsAt'>, now: Date): PromotionStatus {
  if (!p.isActive) return 'Off';
  if (new Date(p.startsAt) > now) return 'Scheduled';
  if (p.endsAt && new Date(p.endsAt) <= now) return 'Ended';
  return 'Live';
}
