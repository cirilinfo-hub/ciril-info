import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import { CurrentUser, Public, ReqMeta, RequirePlatform } from '../auth/decorators.js';
import { PromotionDto, PromotionListQuery, PromotionPatchDto } from './promotions.dto.js';
import { PromotionsService } from './promotions.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Admin portal: promotions for the public website. */
@ApiTags('admin · promotions')
@Controller('admin/promotions')
export class PromotionsAdminController {
  constructor(private readonly svc: PromotionsService) {}

  @Get() @RequirePlatform('pricing:write')
  list(@Query() q: PromotionListQuery) { return this.svc.list(q); }
  @Get(':id') @RequirePlatform('pricing:write')
  get(@Param('id', uuid) id: string) { return this.svc.get(id); }
  @Post() @HttpCode(201) @RequirePlatform('pricing:write')
  create(@CurrentUser() u: AuthUser, @Body() dto: PromotionDto, @ReqMeta() m: RequestMeta) { return this.svc.create(u, dto, m); }
  @Patch(':id') @RequirePlatform('pricing:write')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: PromotionPatchDto, @ReqMeta() m: RequestMeta) { return this.svc.update(u, id, dto, m); }
  @Delete(':id') @HttpCode(204) @RequirePlatform('pricing:write')
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() m: RequestMeta) { await this.svc.remove(u, id, m); }
}

/** The public website: what is live now. Nothing here is private. */
@ApiTags('public')
@Public()
@Controller('public/promotions')
export class PromotionsPublicController {
  constructor(private readonly svc: PromotionsService) {}

  @Get('active')
  @Header('Cache-Control', 'public, max-age=60')
  active() { return this.svc.active(); }
}
