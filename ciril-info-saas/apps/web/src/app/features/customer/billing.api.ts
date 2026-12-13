import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { formatAmount } from '../../core/markets/markets';

export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PAID' | 'PARTIALLY_PAID' | 'OVERDUE' | 'VOID' | 'REFUNDED';
export type SubscriptionStatus = 'PENDING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED' | 'SUSPENDED';

export interface Quote {
  planId: string;
  planName: string;
  billingCycle: string;
  currency: string;
  taxName: string | null;
  couponCode: string | null;
  /** How many renewals the coupon also discounts: 0 for the first term only, a number, or null for every renewal. */
  couponRenewals?: number | null;
  lines: { description: string; quantity: number; unitPrice: string; discount: string; taxRate: string; taxAmount: string; lineTotal: string }[];
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

export interface InvoiceRow {
  id: string;
  number: string;
  status: InvoiceStatus;
  currency: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  issuedAt: string | null;
  dueAt: string | null;
  paidAt: string | null;
  subscriptionId: string | null;
}

export interface InvoiceDetail extends InvoiceRow {
  testMode: boolean;
  billingSnapshot: { tax?: { name?: string | null; rate?: string; export?: boolean; lut?: string | null; country?: string } | null; quote?: { id: string; number: string; title: string } | null; coupon?: { code: string; discount: string } | null; seller?: { name?: string; gstin?: string; email?: string; phone?: string; address?: { line1?: string; line2?: string; city?: string; state?: string; stateCode?: string; postalCode?: string }; bank?: { accountName?: string; bankName?: string; accountNumber?: string; ifsc?: string; upiId?: string } }; buyer?: { accountNo?: string; name?: string | null; email?: string; gstin?: string | null; taxId?: string | null; country?: string; address?: { line1: string; line2?: string | null; city: string; state: string; stateCode?: string | null; postalCode: string } | null } } | null;
  discountTotal: string;
  items: (Quote['lines'][number] & { sacCode?: string | null })[];
  /** Account credit that will come off when this invoice is paid. */
  credit?: string | null;
  payments: { id: string; provider: string; status: string; amount: string; method: string | null; failureReason: string | null; createdAt: string }[];
  refunds: { id: string; amount: string; reason: string; createdAt: string; creditNote: { id: string; number: string } | null }[];
  /** TDS the organisation deducted and paid to the government. */
  tdsDeduction: { amount: string; section: string | null; certificateAt: string | null } | null;
  /** Saved cards: whether one can be saved when paying, whether one is saved, and when this invoice will be charged to it. */
  cards?: { available: boolean; saved: boolean; autoPay: { card: string; on: string } | null };
  /** Stripe is connected too, for international cards. */
  stripe?: boolean;
}

export interface SavedCardView {
  available: boolean;
  /** Stripe is connected: an international card can be added without paying. */
  stripe?: boolean;
  card: {
    id: string;
    status: 'PENDING' | 'ACTIVE';
    network: string | null;
    last4: string | null;
    expiryMonth: number | null;
    expiryYear: number | null;
    maxAmount: string | null;
    autoPay: boolean;
  } | null;
}

export interface CreditNoteDetail {
  id: string;
  number: string;
  currency: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  reason: string;
  issuedAt: string;
  invoice: { id: string; number: string };
  snapshot: {
    seller?: { name?: string; gstin?: string; address?: { line1?: string; line2?: string; city?: string; state?: string; postalCode?: string }; bank?: { accountName?: string; bankName?: string; accountNumber?: string; ifsc?: string; upiId?: string } };
    buyer?: { name?: string | null; gstin?: string | null; address?: { line1?: string; line2?: string | null; city?: string; state?: string; stateCode?: string | null; postalCode?: string } | null };
    original?: { number: string; issuedAt: string | null };
    gst?: { kind: 'INTRA' | 'INTER' | 'UNKNOWN'; cgst: string; sgst: string; igst: string; gst: string };
  };
}

export interface SubscriptionRow {
  id: string;
  status: SubscriptionStatus;
  billingCycle: string;
  currency: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  autoRenew: boolean;
  cancelAtPeriodEnd: boolean;
  createdAt: string;
  scheduledAt: string | null;
  scheduledPlan: { id: string; name: string } | null;
  /** A recurring discount, and how many more renewals it covers (null: every renewal). */
  coupon?: { code: string; discountType: 'PERCENT' | 'FIXED'; discountValue: string } | null;
  couponPeriodsLeft?: number | null;
  items: { description: string; unitPrice: string; renewalPrice: string }[];
}

export interface PlanOption {
  planId: string;
  name: string;
  description: string | null;
  renewalPrice: string;
  currency: string;
  isCurrent: boolean;
}

export interface PayResult {
  paymentId: string;
  status: string;
  failureReason: string | null;
  invoice: InvoiceRow;
  /** CHECKOUT: pay in the provider's window on this page. REDIRECT: go to the provider's page (Stripe). */
  action?: 'CHECKOUT' | 'REDIRECT';
  redirectUrl?: string;
  checkout?: { keyId: string; orderId: string; amountPaise: number; currency: string; description: string; name: string; prefillEmail?: string; customerId?: string; recurring?: string };
}

export interface Paged<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; pageCount: number };
}

/** A plan chosen on the website: "product-slug/plan-slug" plus a billing cycle. */
export interface PlanChoice {
  planRef: string;
  billingCycle: string;
  couponCode?: string;
}

/** Customer-portal ordering, invoices and subscriptions (X-Tenant-Id is added by the interceptor). */
@Injectable()
export class BillingApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(AuthService).api;

  quote(choice: PlanChoice) {
    return firstValueFrom(this.http.post<Quote>(`${this.base}/orders/quote`, choice));
  }
  order(choice: PlanChoice) {
    return firstValueFrom(this.http.post<{ subscriptionId: string; invoice: InvoiceRow }>(`${this.base}/orders`, choice));
  }
  invoices(page = 1, status = '') {
    return firstValueFrom(this.http.get<Paged<InvoiceRow>>(`${this.base}/invoices`, { params: { page, pageSize: 20, ...(status ? { status } : {}) } }));
  }
  invoice(id: string) {
    return firstValueFrom(this.http.get<InvoiceDetail>(`${this.base}/invoices/${id}`));
  }
  /** Test mode answers at once. A real provider answers with CHECKOUT details to open the provider's payment window. */
  pay(id: string, body: { idempotencyKey: string; simulate?: 'fail'; saveCard?: boolean; gateway?: 'STRIPE' }) {
    return firstValueFrom(this.http.post<PayResult>(`${this.base}/invoices/${id}/pay`, body));
  }
  confirmStripe(id: string, sessionId: string) {
    return firstValueFrom(this.http.post<PayResult>(`${this.base}/invoices/${id}/confirm-stripe`, { sessionId }));
  }
  confirmPayment(id: string, body: { providerOrderId: string; providerPaymentId: string; signature: string }) {
    return firstValueFrom(this.http.post<PayResult>(`${this.base}/invoices/${id}/confirm-payment`, body));
  }
  savedCard() {
    return firstValueFrom(this.http.get<SavedCardView>(`${this.base}/billing/saved-card`));
  }
  setAutoPay(autoPay: boolean) {
    return firstValueFrom(this.http.patch<SavedCardView>(`${this.base}/billing/saved-card`, { autoPay }));
  }
  removeSavedCard() {
    return firstValueFrom(this.http.delete<SavedCardView>(`${this.base}/billing/saved-card`));
  }
  /** Stripe's page for adding an international card without paying. */
  setUpCard() {
    return firstValueFrom(this.http.post<{ redirectUrl: string }>(`${this.base}/billing/saved-card/setup`, {}));
  }
  confirmCard(sessionId: string) {
    return firstValueFrom(this.http.post<SavedCardView>(`${this.base}/billing/saved-card/confirm`, { sessionId }));
  }
  subscriptions(page = 1) {
    return firstValueFrom(this.http.get<Paged<SubscriptionRow>>(`${this.base}/subscriptions`, { params: { page, pageSize: 20 } }));
  }
  creditNote(id: string) {
    return firstValueFrom(this.http.get<CreditNoteDetail>(`${this.base}/credit-notes/${id}`));
  }
  planOptions(id: string) {
    return firstValueFrom(this.http.get<{ billingCycle: string; scheduledPlanId: string | null; plans: PlanOption[] }>(`${this.base}/subscriptions/${id}/plan-options`));
  }
  schedulePlanChange(id: string, planId: string) {
    return firstValueFrom(this.http.post<{ scheduledPlanName: string; effectiveAt: string }>(`${this.base}/subscriptions/${id}/plan-change`, { planId }));
  }
  cancelPlanChange(id: string) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/subscriptions/${id}/plan-change`));
  }
  cancel(id: string, reason?: string) {
    return firstValueFrom(this.http.post<{ id: string; status: SubscriptionStatus; cancelAtPeriodEnd: boolean }>(`${this.base}/subscriptions/${id}/cancel`, { reason }));
  }
}

export const INVOICE_BADGE: Record<InvoiceStatus, { cls: string; label: string }> = {
  DRAFT: { cls: 'cf-badge-neutral', label: 'Draft' },
  ISSUED: { cls: 'cf-badge-warning', label: 'Unpaid' },
  PARTIALLY_PAID: { cls: 'cf-badge-warning', label: 'Part paid' },
  OVERDUE: { cls: 'cf-badge-danger', label: 'Overdue' },
  PAID: { cls: 'cf-badge-success', label: 'Paid' },
  VOID: { cls: 'cf-badge-neutral', label: 'Cancelled' },
  REFUNDED: { cls: 'cf-badge-neutral', label: 'Refunded' },
};

export const SUBSCRIPTION_BADGE: Record<SubscriptionStatus, { cls: string; label: string }> = {
  PENDING: { cls: 'cf-badge-warning', label: 'Awaiting payment' },
  ACTIVE: { cls: 'cf-badge-success', label: 'Active' },
  PAST_DUE: { cls: 'cf-badge-danger', label: 'Past due' },
  SUSPENDED: { cls: 'cf-badge-danger', label: 'Suspended' },
  CANCELLED: { cls: 'cf-badge-neutral', label: 'Cancelled' },
  EXPIRED: { cls: 'cf-badge-neutral', label: 'Expired' },
};

/** An amount in its own currency's style (₹ in Indian grouping, $, CA$, A$). */
export const money = (amount: string | number, currency = 'INR') => formatAmount(amount, currency);
