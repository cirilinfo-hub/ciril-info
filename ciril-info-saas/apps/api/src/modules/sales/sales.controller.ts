import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ListQueryDto } from '../../common/http/pagination.js';
import type { AuthUser, RequestMeta, TenantContext } from '../auth/auth.types.js';
import { CurrentTenant, CurrentUser, ReqMeta, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { AdminQuotesService } from './admin-quotes.service.js';
import { InquiriesService } from './inquiries.service.js';
import { QuotesService } from './quotes.service.js';
import { InquiryConvertDto, InquiryListQuery, InquiryNoteDto, InquiryPatchDto, QuoteDto, QuoteListQuery, QuotePatchDto, QuoteReasonDto } from './sales.dto.js';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Admin portal: following up website enquiries and turning them into customers. */
@ApiTags('admin · enquiries')
@Controller('admin/inquiries')
export class AdminInquiriesController {
  constructor(private readonly svc: InquiriesService) {}

  @Get() @RequirePlatform('inquiries:read')
  list(@CurrentUser() u: AuthUser, @Query() q: InquiryListQuery) { return this.svc.list(u, q); }

  @Get('assignees') @RequirePlatform('inquiries:read')
  assignees() { return this.svc.assignees(); }

  @Get(':id') @RequirePlatform('inquiries:read')
  get(@Param('id', uuid) id: string) { return this.svc.get(id); }

  @Patch(':id') @HttpCode(204) @RequirePlatform('inquiries:write')
  async update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: InquiryPatchDto, @ReqMeta() m: RequestMeta) { await this.svc.update(u, id, dto, m); }

  @Post(':id/notes') @HttpCode(201) @RequirePlatform('inquiries:write')
  note(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: InquiryNoteDto, @ReqMeta() m: RequestMeta) { return this.svc.addNote(u, id, dto.body, m); }

  /** Creating or linking a customer needs customer-management rights as well. */
  @Post(':id/convert') @HttpCode(200) @RequirePlatform('inquiries:write', 'tenants:write')
  convert(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: InquiryConvertDto, @ReqMeta() m: RequestMeta) { return this.svc.convert(u, id, dto, m); }
}

/** Admin portal: quotes for custom work. Finance-level rights write and send them. */
@ApiTags('admin · quotes')
@Controller('admin/quotes')
export class AdminQuotesController {
  constructor(private readonly svc: AdminQuotesService) {}

  @Get() @RequirePlatform('billing:read')
  list(@Query() q: QuoteListQuery) { return this.svc.list(q); }

  /** The default GST rate, so the editor can preview totals as staff type. */
  @Get('tax') @RequirePlatform('billing:read')
  tax(@Query('tenantId', new ParseUUIDPipe({ version: '4', optional: true })) tenantId?: string) { return this.svc.tax(tenantId); }

  @Get('customers') @RequirePlatform('billing:write')
  customers(@Query() q: ListQueryDto) { return this.svc.customers(q.search); }

  @Get(':id') @RequirePlatform('billing:read')
  get(@Param('id', uuid) id: string) { return this.svc.get(id); }

  @Post() @HttpCode(201) @RequirePlatform('billing:write')
  create(@CurrentUser() u: AuthUser, @Body() dto: QuoteDto, @ReqMeta() m: RequestMeta) { return this.svc.create(u, dto, m); }

  @Put(':id') @RequirePlatform('billing:write')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: QuotePatchDto, @ReqMeta() m: RequestMeta) { return this.svc.update(u, id, dto, m); }

  @Post(':id/send') @HttpCode(200) @RequirePlatform('billing:write')
  send(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() m: RequestMeta) { return this.svc.send(u, id, m); }

  @Post(':id/withdraw') @HttpCode(200) @RequirePlatform('billing:write')
  withdraw(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: QuoteReasonDto, @ReqMeta() m: RequestMeta) { return this.svc.withdraw(u, id, dto.reason, m); }

  @Delete(':id') @HttpCode(204) @RequirePlatform('billing:write')
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() m: RequestMeta) { await this.svc.remove(u, id, m); }
}

/** Client area: the organisation's quotes. Anyone who sees billing can read them; accepting or declining is ordering. */
@ApiTags('quotes')
@Controller('quotes')
export class QuotesController {
  constructor(private readonly svc: QuotesService) {}

  @Get() @RequireTenant('billing:read')
  list(@CurrentTenant() ctx: TenantContext, @Query() q: ListQueryDto) { return this.svc.list(ctx, q); }

  @Get(':id') @RequireTenant('billing:read')
  get(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.svc.get(ctx, id); }

  @Post(':id/accept') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } }) @RequireTenant('services:order')
  accept(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @ReqMeta() m: RequestMeta) { return this.svc.accept(ctx, id, m); }

  @Post(':id/decline') @HttpCode(204) @RequireTenant('services:order')
  async decline(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: QuoteReasonDto, @ReqMeta() m: RequestMeta) { await this.svc.decline(ctx, id, dto.reason, m); }
}
