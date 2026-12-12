import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

export type ReferralStatus = 'PENDING' | 'EARNED' | 'CANCELLED';

export interface ReferralSummary {
  code: string;
  link: string;
  percent: number;
  waitDays: number;
  credit: { currency: string; earned: string; used: string; available: string }[];
  referrals: { status: ReferralStatus; creditAmount: string | null; currency: string | null; createdAt: string; earnedAt: string | null }[];
}

/** The organisation's referral link and credit. Needs billing:read. */
@Injectable()
export class ReferralsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/referrals`;

  summary = () => firstValueFrom(this.http.get<ReferralSummary>(this.base));
}
