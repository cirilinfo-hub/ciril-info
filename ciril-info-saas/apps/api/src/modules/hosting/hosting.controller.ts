import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser, RequestMeta, TenantContext } from '../auth/auth.types.js';
import { CurrentTenant, CurrentUser, ReqMeta, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { AdminHostingService } from './admin-hosting.service.js';
import { AdminHostingListQuery, CannotCompleteDto, CompleteTaskDto, CreateMailboxDto, PanelNameDto, PanelToggleDto, SetUpHostingDto, SuspendDto, UpdateMailboxDto } from './hosting.dto.js';
import { HostingPanelService } from './hosting-panel.service.js';
import { HostingService } from './hosting.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });
const int = new ParseIntPipe();
/** Changes on the server: a steady pace for a person, too slow for a script hammering the panel. */
const PANEL_WRITE = { default: { limit: 20, ttl: 60_000 } };

/** Customer portal: the organisation's hosting. */
@ApiTags('hosting')
@Controller('hosting')
export class HostingController {
  constructor(
    private readonly svc: HostingService,
    private readonly panel: HostingPanelService,
  ) {}

  @Get() @RequireTenant('services:read')
  list(@CurrentTenant() ctx: TenantContext) { return this.svc.list(ctx); }

  @Post() @HttpCode(201) @Throttle({ default: { limit: 10, ttl: 60_000 } }) @RequireTenant('services:manage')
  setUp(@CurrentTenant() ctx: TenantContext, @Body() dto: SetUpHostingDto, @ReqMeta() meta: RequestMeta) { return this.svc.setUp(ctx, dto, meta); }

  @Get(':id') @RequireTenant('services:read')
  get(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.svc.get(ctx, id); }

  /** A new control panel password, shown once (FASTPANEL). Never cached; a few per hour at most. */
  @Post(':id/panel-login') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 3_600_000 } }) @RequireTenant('services:manage')
  @Header('Cache-Control', 'no-store')
  panelLogin(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) { return this.svc.panelLogin(ctx, id, meta); }

  /** The account at a glance, read live from its server: website, PHP, disk space and what the plan allows. */
  @Get(':id/panel') @Throttle({ default: { limit: 60, ttl: 60_000 } }) @RequireTenant('services:read')
  @Header('Cache-Control', 'no-store')
  overview(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.overview(ctx, id); }

  @Get(':id/panel/databases') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  databases(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.databases(ctx, id); }

  /** Makes a database and its first user. The password is shown once and never stored. */
  @Post(':id/panel/databases') @HttpCode(201) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  createDatabase(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelNameDto, @ReqMeta() meta: RequestMeta) { return this.panel.createDatabase(ctx, id, dto.name, meta); }

  @Post(':id/panel/databases/:databaseId/users') @HttpCode(201) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  addDatabaseUser(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('databaseId', int) databaseId: number, @Body() dto: PanelNameDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.addDatabaseUser(ctx, id, databaseId, dto.name, meta);
  }

  @Delete(':id/panel/databases/:databaseId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteDatabase(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('databaseId', int) databaseId: number, @ReqMeta() meta: RequestMeta) { return this.panel.deleteDatabase(ctx, id, databaseId, meta); }

  @Post(':id/panel/database-users/:userId/password') @HttpCode(200) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  resetDatabasePassword(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('userId', int) userId: number, @ReqMeta() meta: RequestMeta) {
    return this.panel.resetDatabaseUserPassword(ctx, id, userId, meta);
  }

  @Delete(':id/panel/database-users/:userId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteDatabaseUser(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('userId', int) userId: number, @ReqMeta() meta: RequestMeta) { return this.panel.deleteDatabaseUser(ctx, id, userId, meta); }

  @Get(':id/panel/ssl') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  ssl(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.ssl(ctx, id); }

  /** Asks for a free Let's Encrypt certificate; the server gets it in the background, usually within a minute. */
  @Post(':id/panel/ssl') @HttpCode(202) @Throttle({ default: { limit: 5, ttl: 3_600_000 } }) @RequireTenant('services:manage')
  issueCertificate(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) { return this.panel.issueCertificate(ctx, id, meta); }

  @Put(':id/panel/ssl/redirect') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  httpsRedirect(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelToggleDto, @ReqMeta() meta: RequestMeta) { return this.panel.setHttpsRedirect(ctx, id, dto.enabled, meta); }

  @Get(':id/panel/email') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  email(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.email(ctx, id); }

  @Post(':id/panel/email') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  enableEmail(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) { return this.panel.enableEmail(ctx, id, meta); }

  /** Makes an email account. Its password is shown once and never stored. */
  @Post(':id/panel/mailboxes') @HttpCode(201) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  createMailbox(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: CreateMailboxDto, @ReqMeta() meta: RequestMeta) { return this.panel.createMailbox(ctx, id, dto.login, dto.quotaMb, meta); }

  @Put(':id/panel/mailboxes/:mailboxId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  updateMailbox(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('mailboxId', int) mailboxId: number, @Body() dto: UpdateMailboxDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.updateMailbox(ctx, id, mailboxId, { quotaMb: dto.quotaMb, aliases: dto.aliases, forwards: dto.forwards }, meta);
  }

  @Post(':id/panel/mailboxes/:mailboxId/password') @HttpCode(200) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  resetMailboxPassword(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('mailboxId', int) mailboxId: number, @ReqMeta() meta: RequestMeta) {
    return this.panel.resetMailboxPassword(ctx, id, mailboxId, meta);
  }

  @Delete(':id/panel/mailboxes/:mailboxId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteMailbox(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('mailboxId', int) mailboxId: number, @ReqMeta() meta: RequestMeta) { return this.panel.deleteMailbox(ctx, id, mailboxId, meta); }
}

/** Admin portal: every hosting account. */
@ApiTags('admin · hosting')
@Controller('admin/hosting')
export class AdminHostingController {
  constructor(private readonly svc: AdminHostingService) {}

  @Get() @RequirePlatform('hosting:read')
  list(@Query() q: AdminHostingListQuery) { return this.svc.list(q); }

  @Get(':id') @RequirePlatform('hosting:read')
  get(@Param('id', uuid) id: string) { return this.svc.get(id); }

  @Post(':id/jobs/:jobId/retry') @HttpCode(200) @RequirePlatform('hosting:write')
  retry(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('jobId', uuid) jobId: string, @ReqMeta() meta: RequestMeta) { return this.svc.retry(u, id, jobId, meta); }

  @Post(':id/jobs/:jobId/complete') @HttpCode(200) @RequirePlatform('hosting:write')
  complete(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('jobId', uuid) jobId: string, @Body() dto: CompleteTaskDto, @ReqMeta() meta: RequestMeta) { return this.svc.completeTask(u, id, jobId, dto, meta); }

  @Post(':id/jobs/:jobId/cannot-complete') @HttpCode(200) @RequirePlatform('hosting:write')
  cannotComplete(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('jobId', uuid) jobId: string, @Body() dto: CannotCompleteDto, @ReqMeta() meta: RequestMeta) { return this.svc.declineTask(u, id, jobId, dto.reason, meta); }

  @Post(':id/suspend') @HttpCode(200) @RequirePlatform('hosting:write')
  suspend(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: SuspendDto, @ReqMeta() meta: RequestMeta) { return this.svc.suspend(u, id, dto.reason, meta); }

  @Post(':id/unsuspend') @HttpCode(200) @RequirePlatform('hosting:write')
  unsuspend(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) { return this.svc.unsuspend(u, id, meta); }
}
