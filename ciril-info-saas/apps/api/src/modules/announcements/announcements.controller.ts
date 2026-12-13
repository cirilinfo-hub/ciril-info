import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ListQueryDto } from '../../common/http/pagination.js';
import type { AuthUser, RequestMeta } from '../auth/auth.types.js';
import { CurrentUser, ReqMeta, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { AnnouncementDto, AnnouncementListQuery, AnnouncementPatchDto, PublishAnnouncementDto } from './announcements.dto.js';
import { AnnouncementsService } from './announcements.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Admin portal: write and publish service announcements. */
@ApiTags('admin · announcements')
@Controller('admin/announcements')
export class AnnouncementsAdminController {
  constructor(private readonly svc: AnnouncementsService) {}

  @Get() @RequirePlatform('content:read')
  list(@Query() q: AnnouncementListQuery) { return this.svc.list(q); }
  @Get(':id') @RequirePlatform('content:read')
  get(@Param('id', uuid) id: string) { return this.svc.get(id); }
  @Post() @HttpCode(201) @RequirePlatform('content:write')
  create(@CurrentUser() u: AuthUser, @Body() dto: AnnouncementDto, @ReqMeta() m: RequestMeta) { return this.svc.create(u, dto, m); }
  @Patch(':id') @RequirePlatform('content:write')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AnnouncementPatchDto, @ReqMeta() m: RequestMeta) { return this.svc.update(u, id, dto, m); }
  @Post(':id/publish') @HttpCode(200) @RequirePlatform('content:write')
  publish(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: PublishAnnouncementDto, @ReqMeta() m: RequestMeta) { return this.svc.publish(u, id, dto, m); }
  @Post(':id/archive') @HttpCode(200) @RequirePlatform('content:write')
  archive(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() m: RequestMeta) { return this.svc.archive(u, id, m); }
  @Delete(':id') @HttpCode(204) @RequirePlatform('content:write')
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() m: RequestMeta) { await this.svc.remove(u, id, m); }
}

/** Client area: current announcements. The same for every customer, whatever their role. */
@ApiTags('announcements')
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly svc: AnnouncementsService) {}

  @Get() @RequireTenant('account:read')
  current(@Query() q: ListQueryDto) { return this.svc.current(q); }
}
