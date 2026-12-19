import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { Paged } from './admin-content.api';

export interface Promotion {
  id: string;
  title: string;
  description: string | null;
  showBanner: boolean;
  bannerText: string | null;
  showPopup: boolean;
  popupTitle: string | null;
  popupBody: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  couponCode: string | null;
  startsAt: string;
  endsAt: string | null;
  isActive: boolean;
  createdAt: string;
}

/** Admin promotions API (pricing:write for everything). */
@Injectable()
export class AdminPromotionsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/admin/promotions`;

  list = (page = 1) => firstValueFrom(this.http.get<Paged<Promotion>>(this.base, { params: { page, pageSize: 20 } }));
  create = (body: object) => firstValueFrom(this.http.post<Promotion>(this.base, body));
  update = (id: string, body: object) => firstValueFrom(this.http.patch<Promotion>(`${this.base}/${id}`, body));
  remove = (id: string) => firstValueFrom(this.http.delete<void>(`${this.base}/${id}`));
}
