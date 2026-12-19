import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthUser, TenantContext } from '../auth/auth.types.js';
import { CurrentTenant, CurrentUser, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { FeedbackListQuery, SubmitFeedbackDto } from './feedback.dto.js';
import { FeedbackService } from './feedback.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Client area: send feedback. There is no way to read it back. */
@ApiTags('feedback')
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly svc: FeedbackService) {}

  @Post() @HttpCode(201) @RequireTenant('account:read')
  submit(@CurrentTenant() ctx: TenantContext, @Body() dto: SubmitFeedbackDto) { return this.svc.submit(ctx, dto); }
}

/** Admin portal: read what customers sent. */
@ApiTags('admin · feedback')
@Controller('admin/feedback')
export class FeedbackAdminController {
  constructor(private readonly svc: FeedbackService) {}

  @Get() @RequirePlatform('support:read')
  list(@Query() q: FeedbackListQuery) { return this.svc.list(q); }
  @Get('summary') @RequirePlatform('support:read')
  summary() { return this.svc.summary(); }
  @Post(':id/read') @HttpCode(200) @RequirePlatform('support:read')
  markRead(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) { return this.svc.markRead(u, id); }
}
