import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { Paged } from './admin-content.api';

export interface AdminReferral {
  id: string;
  status: 'PENDING' | 'EARNED' | 'CANCELLED';
  creditAmount: string | null;
  currency: string | null;
  createdAt: string;
  earnedAt: string | null;
  cancelReason: string | null;
  referrer: { id: string; name: string };
  referred: { id: string; name: string };
}

/** Admin referrals API. Reading needs billing:read, cancelling billing:write. */
@Injectable()
export class AdminReferralsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/admin/referrals`;

  list = (page = 1) => firstValueFrom(this.http.get<Paged<AdminReferral>>(this.base, { params: { page, pageSize: 20 } }));
  cancel = (id: string, reason: string) => firstValueFrom(this.http.post<{ id: string }>(`${this.base}/${id}/cancel`, { reason }));
}
