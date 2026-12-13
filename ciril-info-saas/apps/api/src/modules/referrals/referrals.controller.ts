import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthUser, RequestMeta, TenantContext } from '../auth/auth.types.js';
import { CurrentTenant, CurrentUser, ReqMeta, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { CancelReferralDto, ReferralListQuery } from './referrals.dto.js';
import { ReferralsService } from './referrals.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Client area: the organisation's referral link and credit. */
@ApiTags('referrals')
@Controller('referrals')
export class ReferralsController {
  constructor(private readonly svc: ReferralsService) {}

  @Get() @RequireTenant('billing:read')
  mine(@CurrentTenant() ctx: TenantContext) { return this.svc.mine(ctx); }
}

/** Admin portal: who referred whom, and the credit it earned. */
@ApiTags('admin · referrals')
@Controller('admin/referrals')
export class ReferralsAdminController {
  constructor(private readonly svc: ReferralsService) {}

  @Get() @RequirePlatform('billing:read')
  list(@Query() q: ReferralListQuery) { return this.svc.list(q); }

  @Post(':id/cancel') @HttpCode(200) @RequirePlatform('billing:write')
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: CancelReferralDto, @ReqMeta() m: RequestMeta) { return this.svc.cancel(u, id, dto.reason, m); }
}
