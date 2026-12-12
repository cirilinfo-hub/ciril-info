import { createHmac, randomUUID } from 'node:crypto';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';

export interface FakeSession { id: string; url: string; status: 'open' | 'complete' | 'expired'; payment_status: 'paid' | 'unpaid' | 'no_payment_required'; amount_total: number; currency: string; payment_intent: string | null; mode: string; customer: string | null; setup_intent: string | null; form: URLSearchParams }
export interface FakeCard { brand: string; last4: string; exp_month: number; exp_year: number }
export interface FakeMethod { id: string; customer: string | null; card: FakeCard }
export interface FakeIntent { id: string; status: string; amount: number; amount_received: number; currency: string; customer: string | null; payment_method: string | null; metadata: Record<string, string>; form: URLSearchParams; idempotency?: string }

/** A stand-in for api.stripe.com: Checkout Sessions, saved cards and refunds, with the secret key checked on every call. */
export class FakeStripe {
  server!: Server;
  sessions = new Map<string, FakeSession>();
  refunds: { form: URLSearchParams; idempotency: string | undefined }[] = [];
  idempotencyKeys: string[] = [];
  customers = new Map<string, URLSearchParams>();
  methods = new Map<string, FakeMethod>();
  intents = new Map<string, FakeIntent>();
  setups = new Map<string, { id: string; status: string; payment_method: string }>();
  /** Saved cards whose bank asks the customer to confirm: a charge without them is refused. */
  needsConfirmation = new Set<string>();
  /** The next charge is left processing. */
  processingNext = false;
  /** The next charge goes through, but the answer is lost on the way back. */
  loseNextAnswer = false;

  constructor(private readonly port: number, private readonly secretKey: string) {}

  async start() {
    this.server = createServer((req, res) => void this.route(req, res));
    await new Promise<void>((r) => this.server.listen(this.port, '127.0.0.1', r));
  }
  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }
  /** The customer paid on Stripe's page. Asked to keep the card, Stripe attaches it to the customer. */
  pay(id: string, card?: Partial<FakeCard>) {
    const s = this.sessions.get(id)!;
    s.status = 'complete';
    s.payment_status = 'paid';
    s.payment_intent = `pi_${randomUUID().slice(0, 12)}`;
    const kept = s.form.get('payment_intent_data[setup_future_usage]') ? this.newMethod(s.customer, card) : null;
    this.intents.set(s.payment_intent, { id: s.payment_intent, status: 'succeeded', amount: s.amount_total, amount_received: s.amount_total, currency: s.currency, customer: s.customer, payment_method: kept?.id ?? null, metadata: {}, form: s.form });
    return s;
  }
  /** The customer typed a card on Stripe's page without paying anything. */
  completeSetup(id: string, card?: Partial<FakeCard>) {
    const s = this.sessions.get(id)!;
    const method = this.newMethod(s.customer, card);
    s.status = 'complete';
    s.payment_status = 'no_payment_required';
    s.setup_intent = `seti_${randomUUID().slice(0, 12)}`;
    this.setups.set(s.setup_intent, { id: s.setup_intent, status: 'succeeded', payment_method: method.id });
    return { session: s, method };
  }
  private newMethod(customer: string | null, card?: Partial<FakeCard>): FakeMethod {
    const m = { id: `pm_${randomUUID().slice(0, 12)}`, customer, card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2032, ...card } };
    this.methods.set(m.id, m);
    return m;
  }

  private async route(req: IncomingMessage, res: ServerResponse) {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${this.secretKey}`) return send(401, { error: { message: 'Invalid API Key provided' } });
    let raw = '';
    for await (const c of req) raw += c;
    const form = new URLSearchParams(raw);
    const idem = req.headers['idempotency-key'] as string | undefined;
    if (idem) this.idempotencyKeys.push(idem);
    const url = new URL(req.url ?? '', 'http://stripe.local');
    const path = url.pathname;
    const expand = url.searchParams.get('expand[]') === 'payment_method';
    const method = (id: string | null) => (id && expand ? this.methods.get(id) : id);
    if (req.method === 'POST' && path === '/v1/customers') {
      const id = `cus_${randomUUID().slice(0, 12)}`;
      this.customers.set(id, form);
      return send(200, { id });
    }
    if (req.method === 'POST' && path === '/v1/checkout/sessions') {
      const id = `cs_test_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const s: FakeSession = { id, url: `https://checkout.stripe.test/pay/${id}`, status: 'open', payment_status: 'unpaid', amount_total: Number(form.get('line_items[0][price_data][unit_amount]')), currency: form.get('line_items[0][price_data][currency]')!, payment_intent: null, mode: form.get('mode')!, customer: form.get('customer'), setup_intent: null, form };
      this.sessions.set(id, s);
      return send(200, { ...s, form: undefined });
    }
    const m = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && m) {
      const s = this.sessions.get(decodeURIComponent(m[1]!));
      return s ? send(200, { ...s, form: undefined }) : send(404, { error: { message: 'No such checkout.session' } });
    }
    const si = /^\/v1\/setup_intents\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && si) {
      const s = this.setups.get(decodeURIComponent(si[1]!));
      return s ? send(200, { ...s, payment_method: method(s.payment_method) }) : send(404, { error: { message: 'No such setupintent' } });
    }
    if (req.method === 'GET' && path === '/v1/payment_intents/search') {
      const ref = /metadata\['orderRef'\]:'([^']+)'/.exec(url.searchParams.get('query') ?? '')?.[1];
      return send(200, { data: [...this.intents.values()].filter((i) => ref && i.metadata['orderRef'] === ref).map((i) => ({ ...i, form: undefined })) });
    }
    const pi = /^\/v1\/payment_intents\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && pi) {
      const i = this.intents.get(decodeURIComponent(pi[1]!));
      return i ? send(200, { ...i, form: undefined, payment_method: method(i.payment_method) }) : send(404, { error: { message: 'No such payment_intent' } });
    }
    if (req.method === 'POST' && path === '/v1/payment_intents') {
      const again = [...this.intents.values()].find((i) => idem && i.idempotency === idem);
      if (again) return send(200, { ...again, form: undefined });
      const card = this.methods.get(form.get('payment_method') ?? '');
      if (!card || card.customer !== form.get('customer')) return send(400, { error: { type: 'invalid_request_error', message: 'No such PaymentMethod for this customer' } });
      const metadata = Object.fromEntries([...form].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
      const amount = Number(form.get('amount'));
      const intent: FakeIntent = { id: `pi_${randomUUID().slice(0, 12)}`, status: 'succeeded', amount, amount_received: amount, currency: form.get('currency')!, customer: card.customer, payment_method: card.id, metadata, form, ...(idem ? { idempotency: idem } : {}) };
      if (this.needsConfirmation.has(card.id)) {
        this.intents.set(intent.id, { ...intent, status: 'requires_payment_method', amount_received: 0 });
        return send(402, { error: { type: 'card_error', code: 'authentication_required', message: 'Your card was declined. This transaction requires authentication.', payment_intent: { id: intent.id, status: 'requires_payment_method' } } });
      }
      if (this.processingNext) {
        this.processingNext = false;
        intent.status = 'processing';
        intent.amount_received = 0;
      }
      this.intents.set(intent.id, intent);
      if (this.loseNextAnswer) {
        this.loseNextAnswer = false;
        return send(500, { error: { type: 'api_error', message: 'Something went wrong' } });
      }
      return send(200, { ...intent, form: undefined });
    }
    const pm = /^\/v1\/payment_methods\/([^/]+?)(\/detach)?$/.exec(path);
    if (pm) {
      const found = this.methods.get(decodeURIComponent(pm[1]!));
      if (!found) return send(404, { error: { message: 'No such PaymentMethod' } });
      if (req.method === 'POST' && pm[2]) found.customer = null;
      return send(200, found);
    }
    if (req.method === 'POST' && path === '/v1/refunds') {
      this.refunds.push({ form, idempotency: idem });
      return send(200, { id: `re_${this.refunds.length}`, status: 'succeeded' });
    }
    return send(404, { error: { message: 'Unknown route' } });
  }
}

/** A Stripe-Signature header for this body, as Stripe would send it. */
export function stripeSignature(secret: string, body: string, at = Math.floor(Date.now() / 1000)) {
  return `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`;
}
