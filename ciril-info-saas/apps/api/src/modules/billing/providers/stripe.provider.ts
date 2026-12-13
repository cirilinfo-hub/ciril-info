import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadGatewayException, HttpException } from '@nestjs/common';
import type {
  CardChargeRequest, CardChargeResult, CardHolder, OrderRequest, OrderResult, PaymentProvider, ProviderDispute, ProviderPayment, RefundRequest, RefundResult, SavedCardInfo, WebhookEvent,
} from './payment-provider.js';

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  /** https://api.stripe.com unless a test points it at a local fake. */
  apiBase: string;
  /** How old a signed webhook may be, in seconds (Stripe's own libraries use 300). */
  toleranceSeconds?: number;
}

interface StripeSession {
  id: string;
  url?: string | null;
  status?: 'open' | 'complete' | 'expired';
  payment_status?: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total?: number | null;
  currency?: string | null;
  payment_intent?: string | null;
  mode?: 'payment' | 'setup';
  customer?: string | null;
  setup_intent?: string | null;
}

interface StripeMethod {
  id: string;
  customer?: string | null;
  card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number } | null;
}

interface StripeError {
  type?: string;
  code?: string;
  message?: string;
  payment_intent?: { id?: string } | null;
}

interface StripeIntent {
  id: string;
  status?: string;
  amount?: number;
  amount_received?: number;
  currency?: string;
  metadata?: Record<string, string>;
  payment_method?: StripeMethod | string | null;
  last_payment_error?: StripeError | null;
}

interface StripeDispute {
  id: string;
  payment_intent?: string | null;
  amount?: number;
  currency?: string;
  reason?: string | null;
  status?: string;
  evidence_details?: { due_by?: number | null } | null;
  balance_transactions?: { amount?: number }[];
}

/** Stripe's form encoding of nested values: a[b][c]=v. */
function form(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) return [];
    if (typeof v === 'object') return form(v as Record<string, unknown>, key);
    return [`${encodeURIComponent(key)}=${encodeURIComponent(String(v as string | number | boolean))}`];
  });
}

const toPayment = (s: StripeSession): ProviderPayment => ({
  providerPaymentId: s.payment_intent ?? s.id,
  providerOrderId: s.id,
  status: s.payment_status === 'paid' ? 'captured' : s.status === 'expired' ? 'failed' : 'created',
  amountPaise: s.amount_total ?? 0,
  currency: (s.currency ?? 'inr').toUpperCase(),
  method: 'card',
  failureReason: s.status === 'expired' ? 'The Stripe checkout expired before it was paid.' : null,
});

const BRANDS: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' };

const toCard = (m: StripeMethod): SavedCardInfo => ({
  tokenId: m.id, state: 'ACTIVE', network: m.card?.brand ? (BRANDS[m.card.brand] ?? m.card.brand) : null, last4: m.card?.last4 ?? null,
  expiryMonth: m.card?.exp_month ?? null, expiryYear: m.card?.exp_year ?? null, failureReason: null,
});

/** An automatic charge has no Checkout Session, so it is known by our own reference, kept in the intent's metadata. */
const isChargeRef = (orderId: string) => orderId.startsWith('auto_');

const declineReason = (e: StripeError | null | undefined) =>
  e?.code === 'authentication_required'
    ? 'Your bank asks you to confirm this payment, so it could not be taken automatically.'
    : e?.type === 'card_error' && e.message ? e.message : 'Your card could not be charged.';

const gaveUp = (i: StripeIntent) => i.status === 'requires_payment_method' || i.status === 'canceled';

const intentPayment = (i: StripeIntent, orderRef: string): ProviderPayment => ({
  providerPaymentId: i.id,
  providerOrderId: orderRef,
  status: i.status === 'succeeded' ? 'captured' : gaveUp(i) ? 'failed' : 'created',
  amountPaise: (i.status === 'succeeded' ? i.amount_received : i.amount) ?? 0,
  currency: (i.currency ?? 'inr').toUpperCase(),
  method: 'card',
  failureReason: gaveUp(i) ? declineReason(i.last_payment_error) : null,
});

/** Stripe's dispute statuses, in our words. "warning_*" are early fraud warnings that may turn into a chargeback. */
const DISPUTE_STATUS: Record<string, ProviderDispute['status']> = {
  warning_needs_response: 'OPEN', needs_response: 'OPEN', warning_under_review: 'UNDER_REVIEW', under_review: 'UNDER_REVIEW',
  won: 'WON', lost: 'LOST', warning_closed: 'CLOSED', charge_refunded: 'CLOSED',
};

/**
 * Stripe (hosted Checkout), used alongside Razorpay for international cards. The customer pays on Stripe's own page and
 * comes back; a payment counts only once Stripe's API (asked by us) or its signed webhook says the session is paid, and
 * the amount and currency match what we asked for. No card data ever reaches this server.
 *
 * A card can be saved here too, with a payment or on its own (a "setup" page), and is then charged for renewals without
 * the customer present. Stripe keeps the card; we keep its payment method id.
 */
export class StripeProvider implements PaymentProvider {
  readonly id = 'STRIPE' as const;
  readonly mode = 'hosted' as const;

  constructor(private readonly cfg: StripeConfig) {}

  private async call<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
    const r = await this.request<T>(method, path, body, idempotencyKey);
    if (!r.ok) throw this.refused(r.status, r.json.error);
    return r.json;
  }

  private refused(status: number, error?: StripeError) {
    return new BadGatewayException({ code: 'PAYMENT_PROVIDER_ERROR', message: 'The payment service could not process this request.', details: { status, reason: error?.message } });
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<{ ok: boolean; status: number; json: { error?: StripeError } & T }> {
    let res: Response;
    try {
      res = await fetch(`${this.cfg.apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.cfg.secretKey}`,
          'content-type': 'application/x-www-form-urlencoded',
          'stripe-version': '2024-06-20',
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(body ? { body: form(body).join('&') } : {}),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new BadGatewayException({ code: 'PAYMENT_PROVIDER_UNREACHABLE', message: 'The payment service could not be reached. Please try again in a moment.' });
    }
    return { ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as { error?: StripeError } & T };
  }

  /** A Checkout Session for the exact amount. The browser is sent to its URL; Stripe sends the customer back to returnUrl. */
  async createOrder(req: OrderRequest): Promise<OrderResult> {
    const back = req.returnUrl ?? '';
    const session = await this.call<StripeSession>('POST', '/v1/checkout/sessions', {
      mode: 'payment',
      line_items: { 0: { quantity: 1, price_data: { currency: req.currency.toLowerCase(), unit_amount: req.amountPaise, product_data: { name: req.description ?? `Invoice ${req.receipt}` } } } },
      success_url: `${back}${back.includes('?') ? '&' : '?'}stripe=success&session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${back}${back.includes('?') ? '&' : '?'}stripe=cancelled`,
      client_reference_id: req.receipt.slice(0, 200),
      // Stripe takes either its own customer (needed to keep the card) or an email to prefill, never both.
      ...(req.saveCard ? { customer: req.saveCard.customerId } : req.customerEmail ? { customer_email: req.customerEmail } : {}),
      metadata: req.notes,
      payment_intent_data: { metadata: req.notes, description: req.description ?? `Invoice ${req.receipt}`, ...(req.saveCard ? { setup_future_usage: 'off_session' } : {}) },
    }, req.idempotencyKey);
    return { providerOrderId: session.id, checkout: { redirectUrl: session.url ?? '' } };
  }

  async fetchPayment(sessionId: string): Promise<ProviderPayment> {
    return toPayment(await this.call<StripeSession>('GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`));
  }

  /** A session is one payment attempt, so "the payments for this order" is just the session's own state. */
  async listOrderPayments(sessionId: string): Promise<ProviderPayment[]> {
    if (isChargeRef(sessionId)) {
      const query = encodeURIComponent(`metadata['orderRef']:'${sessionId.replace(/[^\w-]/g, '')}'`);
      const found = await this.call<{ data?: StripeIntent[] }>('GET', `/v1/payment_intents/search?query=${query}`);
      return (found.data ?? []).map((i) => intentPayment(i, sessionId)).filter((p) => p.status !== 'created');
    }
    const p = await this.fetchPayment(sessionId);
    return p.status === 'created' ? [] : [p];
  }

  /** Stripe-Signature: t=<seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the webhook secret>. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): WebhookEvent | null {
    const header = headers['stripe-signature'];
    if (typeof header !== 'string') return null;
    const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2));
    const t = Number(parts['t']);
    const signatures = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
    if (!Number.isFinite(t) || !signatures.length) return null;
    if (Math.abs(Date.now() / 1000 - t) > (this.cfg.toleranceSeconds ?? 300)) return null;
    const expected = createHmac('sha256', this.cfg.webhookSecret).update(`${t}.`).update(rawBody).digest('hex');
    const ok = signatures.some((s) => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
    if (!ok) return null;

    let body: { id?: string; type?: string; data?: { object?: StripeSession } };
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null;
    }
    const rawType = body.type ?? 'unknown';
    const o = body.data?.object;
    const base = { eventId: body.id ?? `stripe-${t}`, rawType, providerOrderId: null, providerPaymentId: null, amountPaise: null, currency: null, method: null, failureReason: null };
    if (!o) return { ...base, type: 'ignored' };

    // An automatic charge. A checkout's payment intent has no orderRef: its session events speak for it.
    if (rawType === 'payment_intent.succeeded' || rawType === 'payment_intent.payment_failed') {
      const i = o as unknown as StripeIntent;
      const ref = i.metadata?.['orderRef'];
      if (!ref) return { ...base, type: 'ignored' };
      const ok = rawType === 'payment_intent.succeeded';
      return {
        ...base, type: ok ? 'payment.succeeded' : 'payment.failed', providerOrderId: ref, providerPaymentId: i.id,
        amountPaise: (ok ? i.amount_received : i.amount) ?? null, currency: (i.currency ?? 'inr').toUpperCase(), method: 'card',
        failureReason: ok ? null : declineReason(i.last_payment_error),
      };
    }
    if (rawType === 'checkout.session.completed' && o.mode === 'setup') {
      return { ...base, type: 'card.setup', providerOrderId: o.id, customerId: o.customer ?? null };
    }
    if (rawType === 'checkout.session.completed' || rawType === 'checkout.session.async_payment_succeeded') {
      if (o.payment_status !== 'paid') return { ...base, type: 'ignored' }; // a delayed method: wait for async_payment_succeeded
      const p = toPayment(o);
      return { ...base, type: 'payment.succeeded', providerOrderId: p.providerOrderId, providerPaymentId: p.providerPaymentId, amountPaise: p.amountPaise, currency: p.currency, method: 'card' };
    }
    if (rawType === 'checkout.session.async_payment_failed' || rawType === 'checkout.session.expired') {
      return { ...base, type: 'payment.failed', providerOrderId: o.id, failureReason: rawType === 'checkout.session.expired' ? 'The Stripe checkout expired before it was paid.' : 'The payment did not go through.' };
    }
    const d = o as unknown as StripeDispute;
    if (rawType.startsWith('charge.dispute.') && d.payment_intent) {
      const deducted = rawType === 'charge.dispute.funds_withdrawn' || d.status === 'lost' ? (d.amount ?? 0) : 0;
      return {
        ...base, type: 'dispute.updated', providerPaymentId: d.payment_intent,
        dispute: {
          id: d.id, providerPaymentId: d.payment_intent, amountPaise: d.amount ?? 0, amountDeductedPaise: deducted, currency: (d.currency ?? 'inr').toUpperCase(),
          status: DISPUTE_STATUS[d.status ?? ''] ?? 'OPEN', phase: d.status?.startsWith('warning_') ? 'early_warning' : 'chargeback', reasonCode: d.reason ?? null,
          reason: d.reason ? d.reason.replace(/_/g, ' ') : null, respondBy: d.evidence_details?.due_by ? new Date(d.evidence_details.due_by * 1000) : null,
        },
      };
    }
    return { ...base, type: 'ignored' };
  }

  // ───────────────────────────── saved cards ─────────────────────────────

  async ensureCustomer(h: CardHolder): Promise<string> {
    const c = await this.call<{ id: string }>('POST', '/v1/customers', { name: h.name, email: h.email, ...(h.contact ? { phone: h.contact } : {}) });
    return c.id;
  }

  /** Stripe's page for entering a card without paying anything. */
  async createCardSetup(customerId: string, returnUrl: string): Promise<{ redirectUrl: string }> {
    const session = await this.call<StripeSession>('POST', '/v1/checkout/sessions', {
      mode: 'setup', customer: customerId, payment_method_types: { 0: 'card' },
      success_url: `${returnUrl}?card=success&session={CHECKOUT_SESSION_ID}`, cancel_url: `${returnUrl}?card=cancelled`,
    });
    return { redirectUrl: session.url ?? '' };
  }

  /** What became of a card-entry page: whose it is, and the card once it was entered. Null when it is not such a page. */
  async setupSession(sessionId: string): Promise<{ customerId: string | null; card: SavedCardInfo | null } | null> {
    const s = await this.call<StripeSession>('GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
    if (s.mode !== 'setup') return null;
    if (s.status !== 'complete' || !s.setup_intent) return { customerId: s.customer ?? null, card: null };
    const si = await this.call<{ status?: string; payment_method?: StripeMethod | null }>('GET', `/v1/setup_intents/${encodeURIComponent(s.setup_intent)}?expand[]=payment_method`);
    return { customerId: s.customer ?? null, card: si.status === 'succeeded' && si.payment_method ? toCard(si.payment_method) : null };
  }

  async cardForPayment(customerId: string, providerPaymentId: string): Promise<SavedCardInfo | null> {
    const i = await this.call<StripeIntent>('GET', `/v1/payment_intents/${encodeURIComponent(providerPaymentId)}?expand[]=payment_method`);
    const m = i.payment_method;
    return m && typeof m === 'object' && m.customer === customerId ? toCard(m) : null;
  }

  async card(customerId: string, tokenId: string): Promise<SavedCardInfo | null> {
    const r = await this.request<StripeMethod>('GET', `/v1/payment_methods/${encodeURIComponent(tokenId)}`);
    if (r.status === 404) return null;
    if (!r.ok) throw this.refused(r.status, r.json.error);
    return r.json.customer === customerId ? toCard(r.json) : { ...toCard(r.json), state: 'GONE' };
  }

  async removeCard(_customerId: string, tokenId: string): Promise<void> {
    await this.call('POST', `/v1/payment_methods/${encodeURIComponent(tokenId)}/detach`, {});
  }

  /**
   * Charges a saved card with the customer away. A refusal (including a bank that wants the customer to confirm) is a
   * failed result; anything that leaves the outcome unknown throws, and the charge is looked up later.
   */
  async chargeCard(req: CardChargeRequest): Promise<CardChargeResult> {
    const r = await this.request<StripeIntent>('POST', '/v1/payment_intents', {
      amount: req.amountPaise, currency: req.currency.toLowerCase(), customer: req.customerId, payment_method: req.tokenId,
      off_session: true, confirm: true, description: req.description, metadata: { ...req.notes, orderRef: req.providerOrderId },
    }, req.providerOrderId);
    if (!r.ok) {
      if (![400, 402, 404].includes(r.status)) throw this.refused(r.status, r.json.error);
      return { status: 'failed', providerPaymentId: r.json.error?.payment_intent?.id ?? null, failureReason: declineReason(r.json.error) };
    }
    const status = r.json.status === 'succeeded' ? 'captured' : r.json.status === 'processing' ? 'pending' : 'failed';
    return { status, providerPaymentId: r.json.id, failureReason: status === 'failed' ? declineReason({ code: 'authentication_required' }) : null };
  }

  async refund(req: RefundRequest): Promise<RefundResult> {
    if (!req.providerPaymentId) return { ok: false, providerRefundId: null, failureReason: 'The original payment has no provider reference.' };
    try {
      const r = await this.call<{ id: string; status?: string }>('POST', '/v1/refunds', { payment_intent: req.providerPaymentId, amount: req.amountPaise, metadata: { refundId: req.idempotencyKey } }, req.idempotencyKey);
      if (r.status === 'failed' || r.status === 'canceled') return { ok: false, providerRefundId: r.id, failureReason: 'Stripe could not refund this payment.' };
      return { ok: true, providerRefundId: r.id, failureReason: null };
    } catch (e) {
      const body = e instanceof HttpException ? (e.getResponse() as { details?: { reason?: string } }) : undefined;
      return { ok: false, providerRefundId: null, failureReason: body?.details?.reason ?? 'Stripe did not accept the refund.' };
    }
  }
}
