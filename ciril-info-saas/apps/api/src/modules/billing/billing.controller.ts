import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser, RequestMeta, TenantContext } from '../auth/auth.types.js';
import { AssistantAllowed, CurrentTenant, CurrentUser, ReqMeta, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { ListQueryDto } from '../../common/http/pagination.js';
import { CouponDto, CouponPatchDto } from './admin-coupons.dto.js';
import { AdminCouponsService } from './admin-coupons.service.js';
import { AdminBillingService } from './admin-billing.service.js';
import { AdminInvoiceListQuery, AdminSubscriptionListQuery, DisputeListQuery, EndDiscountDto, RecordPaymentDto, RefundDto, TdsCertificateDto, TdsListQuery, VoidInvoiceDto } from './admin-billing.dto.js';
import { DisputesService } from './disputes.service.js';
import { AutoPayDto, BillingListQuery, CancelSubscriptionDto, ChangePlanDto, ConfirmPaymentDto, ConfirmStripeDto, OrderDto, PayInvoiceDto, QuoteDto } from './billing.dto.js';
import { SavedCardsService } from './saved-cards.service.js';
import { PlanChangeService } from './plan-change.service.js';
import { BillingService } from './billing.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Customer portal: ordering, subscriptions and invoices for the caller's organisation. */
@ApiTags('billing')
@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly planChange: PlanChangeService,
    private readonly cards: SavedCardsService,
  ) {}

  /** The organisation's saved card for automatic renewal payments, if any, and whether cards can be saved at all. */
  @Get('billing/saved-card')
  @RequireTenant('billing:read')
  savedCard(@CurrentTenant() ctx: TenantContext) {
    return this.cards.view(ctx);
  }

  /** Stripe's page for adding an international card without paying anything. */
  @Post('billing/saved-card/setup')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @RequireTenant('billing:pay')
  setUpCard(@CurrentTenant() ctx: TenantContext, @ReqMeta() meta: RequestMeta) {
    return this.cards.startSetup(ctx, meta);
  }

  @Post('billing/saved-card/confirm')
  @HttpCode(200)
  @RequireTenant('billing:pay')
  confirmCard(@CurrentTenant() ctx: TenantContext, @Body() dto: ConfirmStripeDto) {
    return this.cards.confirmSetup(ctx, dto.sessionId);
  }

  @Patch('billing/saved-card')
  @RequireTenant('billing:pay')
  setAutoPay(@CurrentTenant() ctx: TenantContext, @Body() dto: AutoPayDto, @ReqMeta() meta: RequestMeta) {
    return this.cards.setAutoPay(ctx, dto.autoPay, meta);
  }

  @Delete('billing/saved-card')
  @RequireTenant('billing:pay')
  removeCard(@CurrentTenant() ctx: TenantContext, @ReqMeta() meta: RequestMeta) {
    return this.cards.remove(ctx, meta);
  }

  @Post('orders/quote')
  @AssistantAllowed() // prices an order; changes nothing
  @HttpCode(200)
  @RequireTenant('services:order')
  quote(@CurrentTenant() ctx: TenantContext, @Body() dto: QuoteDto) {
    return this.billing.quote(ctx, dto);
  }

  @Post('orders')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireTenant('services:order')
  order(@CurrentTenant() ctx: TenantContext, @Body() dto: OrderDto, @ReqMeta() meta: RequestMeta) {
    return this.billing.order(ctx, dto, meta);
  }

  @Get('subscriptions')
  @RequireTenant('services:read')
  subscriptions(@CurrentTenant() ctx: TenantContext, @Query() q: BillingListQuery) {
    return this.billing.listSubscriptions(ctx, q);
  }

  @Post('subscriptions/:id/cancel')
  @HttpCode(200)
  @RequireTenant('services:manage')
  cancel(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: CancelSubscriptionDto, @ReqMeta() meta: RequestMeta) {
    return this.billing.cancel(ctx, id, dto.reason, meta);
  }

  @Get('subscriptions/:id/plan-options')
  @RequireTenant('services:read')
  planOptions(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) {
    return this.planChange.options(ctx, id);
  }

  @Post('subscriptions/:id/plan-change')
  @HttpCode(200)
  @RequireTenant('services:manage')
  schedulePlanChange(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: ChangePlanDto, @ReqMeta() meta: RequestMeta) {
    return this.planChange.schedule(ctx, id, dto, meta);
  }

  @Delete('subscriptions/:id/plan-change')
  @HttpCode(204)
  @RequireTenant('services:manage')
  async cancelPlanChange(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) {
    await this.planChange.cancel(ctx, id, meta);
  }

  @Get('invoices')
  @RequireTenant('billing:read')
  invoices(@CurrentTenant() ctx: TenantContext, @Query() q: BillingListQuery) {
    return this.billing.listInvoices(ctx, q);
  }

  @Get('invoices/:id')
  @RequireTenant('billing:read')
  invoice(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) {
    return this.billing.getInvoice(ctx, id);
  }

  @Post('invoices/:id/confirm-payment')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireTenant('billing:pay')
  confirm(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: ConfirmPaymentDto, @ReqMeta() meta: RequestMeta) {
    return this.billing.confirmPayment(ctx, id, dto, meta);
  }

  /** The customer is back from Stripe's checkout page; we look the session up and settle it if it is paid. */
  @Post('invoices/:id/confirm-stripe')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireTenant('billing:pay')
  confirmStripe(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: ConfirmStripeDto) {
    return this.billing.confirmStripe(ctx, id, dto.sessionId);
  }

  @Get('credit-notes/:id')
  @RequireTenant('billing:read')
  creditNote(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) {
    return this.billing.getCreditNote(ctx, id);
  }

  @Post('invoices/:id/pay')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireTenant('billing:pay')
  pay(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PayInvoiceDto, @ReqMeta() meta: RequestMeta) {
    return this.billing.pay(ctx, id, dto, meta);
  }
}

/** Admin portal: invoices and subscriptions across all customers. */
@ApiTags('admin · billing')
@Controller('admin')
export class AdminBillingController {
  constructor(
    private readonly svc: AdminBillingService,
    private readonly disputes: DisputesService,
  ) {}

  /** Chargebacks raised against payments, newest first. Answered in the payment provider's dashboard. */
  @Get('disputes') @RequirePlatform('billing:read')
  listDisputes(@Query() q: DisputeListQuery) { return this.disputes.list(q); }

  @Get('billing/summary') @RequirePlatform('billing:read')
  summary() { return this.svc.summary(); }

  @Get('invoices') @RequirePlatform('billing:read')
  invoices(@Query() q: AdminInvoiceListQuery) { return this.svc.listInvoices(q); }

  @Get('invoices/:id') @RequirePlatform('billing:read')
  invoice(@Param('id', uuid) id: string) { return this.svc.getInvoice(id); }

  @Post('invoices/:id/void') @HttpCode(200) @RequirePlatform('billing:write')
  voidInvoice(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: VoidInvoiceDto, @ReqMeta() meta: RequestMeta) { return this.svc.voidInvoice(u, id, dto.reason, meta); }

  @Post('invoices/:id/payments') @HttpCode(200) @RequirePlatform('billing:write')
  recordPayment(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: RecordPaymentDto, @ReqMeta() meta: RequestMeta) { return this.svc.recordManualPayment(u, id, dto, meta); }

  @Get('tds') @RequirePlatform('billing:read')
  tds(@Query() q: TdsListQuery) { return this.svc.listTds(q); }

  @Post('invoices/:id/tds-certificate') @HttpCode(200) @RequirePlatform('billing:write')
  tdsCertificate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: TdsCertificateDto, @ReqMeta() meta: RequestMeta) { return this.svc.recordTdsCertificate(u, id, dto.certificateNumber, meta); }

  @Post('invoices/:id/refunds') @HttpCode(200) @RequirePlatform('billing:refund')
  refund(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: RefundDto, @ReqMeta() meta: RequestMeta) { return this.svc.refundInvoice(u, id, dto, meta); }

  @Get('credit-notes/:id') @RequirePlatform('billing:read')
  creditNote(@Param('id', uuid) id: string) { return this.svc.getCreditNote(id); }

  @Get('subscriptions') @RequirePlatform('subscriptions:read')
  subscriptions(@Query() q: AdminSubscriptionListQuery) { return this.svc.listSubscriptions(q); }

  /** Ends a recurring discount on one subscription: later renewals are full price. */
  @Post('subscriptions/:id/end-discount') @HttpCode(200) @RequirePlatform('billing:write')
  endDiscount(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: EndDiscountDto, @ReqMeta() meta: RequestMeta) { return this.svc.endDiscount(u, id, dto.reason, meta); }
}

/** Admin portal: discount codes. Reading needs product access; creating and editing needs pricing access. */
@ApiTags('admin · coupons')
@Controller('admin/coupons')
export class AdminCouponsController {
  constructor(private readonly svc: AdminCouponsService) {}

  @Get() @RequirePlatform('products:read')
  list(@Query() q: ListQueryDto) { return this.svc.list(q); }

  @Post() @RequirePlatform('pricing:write')
  create(@CurrentUser() u: AuthUser, @Body() dto: CouponDto, @ReqMeta() meta: RequestMeta) { return this.svc.create(u, dto, meta); }

  @Patch(':id') @RequirePlatform('pricing:write')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: CouponPatchDto, @ReqMeta() meta: RequestMeta) { return this.svc.update(u, id, dto, meta); }
}
