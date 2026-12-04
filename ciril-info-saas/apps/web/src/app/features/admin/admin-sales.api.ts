import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { Paged } from './admin-content.api';

export type InquiryStatus = 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'CLOSED' | 'SPAM';
export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN' | 'EXPIRED';
export type RecurringCycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'BIENNIAL' | 'TRIENNIAL';

export interface StaffRef { id: string; firstName: string; lastName: string; email: string }

export interface Inquiry {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  service: string | null;
  budget: string | null;
  message: string;
  status: InquiryStatus;
  createdAt: string;
  assignedTo: StaffRef | null;
  /** The IST day of the next follow-up, YYYY-MM-DD. */
  nextFollowUpOn: string | null;
  tenant: { id: string; name: string } | null;
  _count?: { notes: number; quotes: number };
}

export interface InquiryDetail extends Inquiry {
  tenant: { id: string; name: string; status: string; customerAccount: { accountNo: string; billingEmail: string } | null } | null;
  notes: { id: string; body: string; createdAt: string; author: StaffRef | null }[];
  quotes: { id: string; number: string; title: string; status: QuoteStatus; createdAt: string }[];
  /** Existing customers using the same email, when the enquiry is not linked yet. */
  matches: { id: string; name: string; customerAccount: { accountNo: string } | null }[];
}

export interface InquiryPatch {
  status?: InquiryStatus;
  assignedToId?: string | null;
  nextFollowUpOn?: string | null;
}

export type ConvertBody =
  | { tenantId: string }
  | { organisationName: string; owner: { email: string; firstName: string; lastName: string }; phone?: string | null; country?: string };

export interface LineTotals { description: string; quantity: number; unitPrice: string; taxRate: string; taxAmount: string; lineTotal: string }
export interface Totals { lines: LineTotals[]; subtotal: string; discountTotal: string; taxTotal: string; total: string }

export interface QuoteItem { id?: string; description: string; sacCode: string | null; quantity: number; unitPrice: string; recurring: boolean }

export interface QuoteRow {
  id: string;
  number: string;
  title: string;
  status: QuoteStatus;
  currency: string;
  billingCycle: RecurringCycle | null;
  validUntil: string;
  sentAt: string | null;
  createdAt: string;
  total: string;
  recurringTotal: string | null;
  tenant: { id: string; name: string };
  invoice: { id: string; number: string; status: string } | null;
}

export interface QuoteDetail extends Omit<QuoteRow, 'total' | 'recurringTotal' | 'tenant'> {
  notes: string | null;
  validUntilOn: string;
  decidedAt: string | null;
  declineReason: string | null;
  items: QuoteItem[];
  tenant: { id: string; name: string; customerAccount: { accountNo: string; billingEmail: string } | null };
  inquiry: { id: string; name: string; email: string } | null;
  invoice: { id: string; number: string; status: string; total: string } | null;
  createdBy: { id: string; firstName: string; lastName: string } | null;
  taxName: string | null;
  totals: { first: Totals; recurring: Totals | null };
}

export interface QuoteBody {
  title: string;
  notes: string | null;
  billingCycle: RecurringCycle | null;
  validUntil: string;
  items: { description: string; sacCode: string | null; quantity: number; unitPrice: number; recurring: boolean }[];
}

export interface CustomerOption { id: string; name: string; customerAccount: { accountNo: string; billingEmail: string } | null }

export const INQUIRY_STATUS: Record<InquiryStatus, { label: string; cls: string }> = {
  NEW: { label: 'New', cls: 'cf-badge-brand' },
  CONTACTED: { label: 'Contacted', cls: 'cf-badge-info' },
  QUALIFIED: { label: 'Qualified', cls: 'cf-badge-success' },
  CLOSED: { label: 'Closed', cls: 'cf-badge-neutral' },
  SPAM: { label: 'Spam', cls: 'cf-badge-error' },
};

export const QUOTE_STATUS: Record<QuoteStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Draft', cls: 'cf-badge-neutral' },
  SENT: { label: 'Sent', cls: 'cf-badge-info' },
  ACCEPTED: { label: 'Accepted', cls: 'cf-badge-success' },
  DECLINED: { label: 'Declined', cls: 'cf-badge-error' },
  WITHDRAWN: { label: 'Withdrawn', cls: 'cf-badge-neutral' },
  EXPIRED: { label: 'Expired', cls: 'cf-badge-warning' },
};

export const CYCLES: { key: RecurringCycle; label: string; every: string }[] = [
  { key: 'MONTHLY', label: 'Monthly', every: 'every month' },
  { key: 'QUARTERLY', label: 'Quarterly', every: 'every quarter' },
  { key: 'YEARLY', label: 'Yearly', every: 'every year' },
  { key: 'BIENNIAL', label: 'Every 2 years', every: 'every 2 years' },
  { key: 'TRIENNIAL', label: 'Every 3 years', every: 'every 3 years' },
];
export const every = (c: RecurringCycle | null) => CYCLES.find((x) => x.key === c)?.every ?? '';

/** Today in India, YYYY-MM-DD, for date inputs. */
export const istToday = (plusDays = 0) => new Date(Date.now() + plusDays * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

export const staffName = (s: { firstName: string; lastName: string } | null | undefined) => (s ? `${s.firstName} ${s.lastName}`.trim() : '');

/** Admin portal: enquiry follow-up and quotes. */
@Injectable()
export class AdminSalesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/admin`;

  // enquiries
  inquiries = (q: { page?: number; status?: InquiryStatus | ''; search?: string; assigned?: 'me' | 'none' | ''; due?: boolean }) =>
    firstValueFrom(
      this.http.get<Paged<Inquiry> & { counts: Partial<Record<InquiryStatus, number>>; due: number }>(`${this.base}/inquiries`, {
        params: { page: q.page ?? 1, pageSize: 20, ...(q.status ? { status: q.status } : {}), ...(q.search ? { search: q.search } : {}), ...(q.assigned ? { assigned: q.assigned } : {}), ...(q.due ? { due: 'true' } : {}) },
      }),
    );
  inquiry = (id: string) => firstValueFrom(this.http.get<InquiryDetail>(`${this.base}/inquiries/${id}`));
  assignees = () => firstValueFrom(this.http.get<StaffRef[]>(`${this.base}/inquiries/assignees`));
  updateInquiry = (id: string, body: InquiryPatch) => firstValueFrom(this.http.patch<void>(`${this.base}/inquiries/${id}`, body));
  addNote = (id: string, body: string) => firstValueFrom(this.http.post<InquiryDetail['notes'][number]>(`${this.base}/inquiries/${id}/notes`, { body }));
  convert = (id: string, body: ConvertBody) => firstValueFrom(this.http.post<{ tenantId: string; ownerInvited: boolean }>(`${this.base}/inquiries/${id}/convert`, body));

  // quotes
  quotes = (q: { page?: number; status?: QuoteStatus | ''; search?: string; tenantId?: string }) =>
    firstValueFrom(
      this.http.get<Paged<QuoteRow> & { counts: Partial<Record<QuoteStatus, number>> }>(`${this.base}/quotes`, {
        params: { page: q.page ?? 1, pageSize: 20, ...(q.status ? { status: q.status } : {}), ...(q.search ? { search: q.search } : {}), ...(q.tenantId ? { tenantId: q.tenantId } : {}) },
      }),
    );
  quote = (id: string) => firstValueFrom(this.http.get<QuoteDetail>(`${this.base}/quotes/${id}`));
  /** The customer's currency and the tax a quote for them would carry (GST in India, none abroad unless registered). */
  taxPreview = (tenantId: string) => firstValueFrom(this.http.get<{ percent: number; name: string | null; currency: string; exportSale: boolean }>(`${this.base}/quotes/tax`, { params: { tenantId } }));
  customers = (search: string) => firstValueFrom(this.http.get<CustomerOption[]>(`${this.base}/quotes/customers`, { params: search ? { search } : {} }));
  createQuote = (body: QuoteBody & { tenantId: string; inquiryId?: string }) => firstValueFrom(this.http.post<QuoteDetail>(`${this.base}/quotes`, body));
  updateQuote = (id: string, body: QuoteBody) => firstValueFrom(this.http.put<QuoteDetail>(`${this.base}/quotes/${id}`, body));
  sendQuote = (id: string) => firstValueFrom(this.http.post<QuoteDetail>(`${this.base}/quotes/${id}/send`, {}));
  withdrawQuote = (id: string, reason: string | null) => firstValueFrom(this.http.post<QuoteDetail>(`${this.base}/quotes/${id}/withdraw`, { reason }));
  deleteQuote = (id: string) => firstValueFrom(this.http.delete<void>(`${this.base}/quotes/${id}`));
}
