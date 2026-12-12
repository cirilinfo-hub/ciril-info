import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { Paged } from './billing.api';

export type CustomerQuoteStatus = 'SENT' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN' | 'EXPIRED';
export type QuoteCycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'BIENNIAL' | 'TRIENNIAL';

interface Totals { subtotal: string; taxTotal: string; total: string; lines: { description: string; quantity: number; unitPrice: string; taxAmount: string; lineTotal: string }[] }

export interface CustomerQuoteRow {
  id: string;
  number: string;
  title: string;
  status: CustomerQuoteStatus;
  currency: string;
  billingCycle: QuoteCycle | null;
  validUntil: string;
  sentAt: string;
  total: string;
  recurringTotal: string | null;
  invoice: { id: string; number: string; status: string; total: string } | null;
}

export interface CustomerQuote extends Omit<CustomerQuoteRow, 'total' | 'recurringTotal'> {
  notes: string | null;
  decidedAt: string | null;
  declineReason: string | null;
  items: { id: string; description: string; sacCode: string | null; quantity: number; unitPrice: string; recurring: boolean }[];
  taxName: string | null;
  totals: { first: Totals; recurring: Totals | null };
}

export const CUSTOMER_QUOTE_STATUS: Record<CustomerQuoteStatus, { label: string; cls: string }> = {
  SENT: { label: 'Awaiting your answer', cls: 'cf-badge-info' },
  ACCEPTED: { label: 'Accepted', cls: 'cf-badge-success' },
  DECLINED: { label: 'Declined', cls: 'cf-badge-neutral' },
  WITHDRAWN: { label: 'Withdrawn', cls: 'cf-badge-neutral' },
  EXPIRED: { label: 'Expired', cls: 'cf-badge-warning' },
};

export const EVERY: Record<QuoteCycle, string> = {
  MONTHLY: 'every month', QUARTERLY: 'every quarter', YEARLY: 'every year', BIENNIAL: 'every 2 years', TRIENNIAL: 'every 3 years',
};

/** Client area: quotes the organisation has been sent (X-Tenant-Id is added by the interceptor). */
@Injectable()
export class QuotesApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(AuthService).api;

  list = (page = 1) => firstValueFrom(this.http.get<Paged<CustomerQuoteRow>>(`${this.base}/quotes`, { params: { page, pageSize: 20 } }));
  get = (id: string) => firstValueFrom(this.http.get<CustomerQuote>(`${this.base}/quotes/${id}`));
  accept = (id: string) => firstValueFrom(this.http.post<{ invoice: { id: string; number: string; total: string }; subscriptionId: string | null }>(`${this.base}/quotes/${id}/accept`, {}));
  decline = (id: string, reason: string | null) => firstValueFrom(this.http.post<void>(`${this.base}/quotes/${id}/decline`, { reason }));
}
