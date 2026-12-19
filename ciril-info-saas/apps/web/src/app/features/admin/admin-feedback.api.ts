import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { Paged } from './admin-content.api';

export interface FeedbackItem {
  id: string;
  rating: number;
  category: string;
  message: string;
  page: string | null;
  contactOk: boolean;
  status: 'NEW' | 'READ';
  createdAt: string;
  user: { name: string | null; email: string };
  tenant: { name: string };
}
export interface FeedbackSummary {
  last30Days: { count: number; average: number | null };
  unread: number;
}
export interface FeedbackFilters {
  category?: string;
  rating?: number;
  status?: 'NEW' | 'READ';
}

/** Admin feedback inbox. Needs support:read. */
@Injectable()
export class AdminFeedbackApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/admin/feedback`;

  list = (filters: FeedbackFilters, page = 1) => {
    const params: Record<string, string | number> = { page, pageSize: 20 };
    if (filters.category) params['category'] = filters.category;
    if (filters.rating) params['rating'] = filters.rating;
    if (filters.status) params['status'] = filters.status;
    return firstValueFrom(this.http.get<Paged<FeedbackItem>>(this.base, { params }));
  };
  summary = () => firstValueFrom(this.http.get<FeedbackSummary>(`${this.base}/summary`));
  markRead = (id: string) => firstValueFrom(this.http.post<{ id: string; status: 'READ' }>(`${this.base}/${id}/read`, {}));
}
