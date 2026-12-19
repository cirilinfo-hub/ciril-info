import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { attachmentDisposition } from '../support/attachments.js';
import { PANEL_FILE_MAX_BYTES } from './providers/customer-panel.js';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser, RequestMeta, TenantContext } from '../auth/auth.types.js';
import { CurrentTenant, CurrentUser, ReqMeta, RequirePlatform, RequireTenant } from '../auth/decorators.js';
import { AdminHostingMoveService } from './admin-hosting-move.service.js';
import { AdminHostingService } from './admin-hosting.service.js';
import { AdminHostingListQuery, CannotCompleteDto, CompleteTaskDto, CreateFtpAccountDto, CreateMailboxDto, FTP_KINDS, MoveHostingDto, PanelDeleteFilesDto, PanelFileContentDto, PanelDatabaseDto, PanelNewFolderDto, PanelPasswordDto, PanelPathQuery, PanelRenameDto, PhpSettingsDto, PanelToggleDto, SetUpHostingDto, SuspendDto, UpdateMailboxDto } from './hosting.dto.js';
import { HostingPanelService } from './hosting-panel.service.js';
import { HostingService } from './hosting.service.js';

const uuid = new ParseUUIDPipe({ version: '4' });
const int = new ParseIntPipe();
/** Changes on the server: a steady pace for a person, too slow for a script hammering the panel. */
const PANEL_WRITE = { default: { limit: 20, ttl: 60_000 } };

/** "ftp" or "sftp" from the URL. */
function ftpKind(k: string): 'ftp' | 'sftp' {
  if (!(FTP_KINDS as readonly string[]).includes(k)) throw new BadRequestException({ code: 'FTP_KIND', message: 'Use ftp or sftp.' });
  return k as 'ftp' | 'sftp';
}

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

  /** Where to sign in to the control panel and as whom. Sets and shows no password. */
  @Get(':id/panel-address') @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  panelAddress(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.svc.panelAddress(ctx, id); }

  /** A new control panel password, shown once (FASTPANEL). Never cached; a few per hour at most. */
  @Post(':id/panel-login') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 3_600_000 } }) @RequireTenant('services:manage')
  @Header('Cache-Control', 'no-store')
  panelLogin(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelPasswordDto, @ReqMeta() meta: RequestMeta) { return this.svc.panelLogin(ctx, id, meta, dto.password); }

  /** The account at a glance, read live from its server: website, PHP, disk space and what the plan allows. */
  @Get(':id/panel') @Throttle({ default: { limit: 60, ttl: 60_000 } }) @RequireTenant('services:read')
  @Header('Cache-Control', 'no-store')
  overview(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.overview(ctx, id); }

  @Get(':id/panel/databases') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  databases(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.databases(ctx, id); }

  /** Makes a database and its first user. The password is shown once and never stored. */
  @Post(':id/panel/databases') @HttpCode(201) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  createDatabase(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelDatabaseDto, @ReqMeta() meta: RequestMeta) { return this.panel.createDatabase(ctx, id, dto.name, meta, dto.password); }

  @Post(':id/panel/databases/:databaseId/users') @HttpCode(201) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  addDatabaseUser(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('databaseId', int) databaseId: number, @Body() dto: PanelDatabaseDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.addDatabaseUser(ctx, id, databaseId, dto.name, meta, dto.password);
  }

  @Delete(':id/panel/databases/:databaseId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteDatabase(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('databaseId', int) databaseId: number, @ReqMeta() meta: RequestMeta) { return this.panel.deleteDatabase(ctx, id, databaseId, meta); }

  @Post(':id/panel/database-users/:userId/password') @HttpCode(200) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  resetDatabasePassword(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('userId', int) userId: number, @Body() dto: PanelPasswordDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.resetDatabaseUserPassword(ctx, id, userId, meta, dto.password);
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
  createMailbox(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: CreateMailboxDto, @ReqMeta() meta: RequestMeta) { return this.panel.createMailbox(ctx, id, dto.login, dto.quotaMb, meta, dto.password); }

  @Put(':id/panel/mailboxes/:mailboxId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  updateMailbox(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('mailboxId', int) mailboxId: number, @Body() dto: UpdateMailboxDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.updateMailbox(ctx, id, mailboxId, { quotaMb: dto.quotaMb, aliases: dto.aliases, forwards: dto.forwards }, meta);
  }

  @Post(':id/panel/mailboxes/:mailboxId/password') @HttpCode(200) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  resetMailboxPassword(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('mailboxId', int) mailboxId: number, @Body() dto: PanelPasswordDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.resetMailboxPassword(ctx, id, mailboxId, meta, dto.password);
  }

  @Delete(':id/panel/mailboxes/:mailboxId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteMailbox(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('mailboxId', int) mailboxId: number, @ReqMeta() meta: RequestMeta) { return this.panel.deleteMailbox(ctx, id, mailboxId, meta); }

  // ─── Files (paths inside the account's home folder) ───

  @Get(':id/panel/files') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  listFiles(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Query() q: PanelPathQuery) { return this.panel.listFiles(ctx, id, q.path ?? ''); }

  /** A text file's contents, for the editor (at most 512 KB). */
  @Get(':id/panel/files/content') @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  readFile(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Query() q: PanelPathQuery) { return this.panel.readFile(ctx, id, q.path ?? ''); }

  @Put(':id/panel/files/content') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  writeFile(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelFileContentDto, @ReqMeta() meta: RequestMeta) { return this.panel.writeFile(ctx, id, dto.path, dto.content, meta); }

  /** One file (at most 20 MB) into a folder; a file of the same name is replaced. */
  @Post(':id/panel/files/upload') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PANEL_FILE_MAX_BYTES + 1, files: 1, fields: 2 } }))
  async uploadFile(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @UploadedFile() file: { buffer?: Buffer; originalname?: string; size?: number } | undefined, @Body('folder') folder: string | undefined, @ReqMeta() meta: RequestMeta) {
    if (!file?.buffer || !file.originalname) throw new BadRequestException({ code: 'NO_FILE', message: 'Choose a file to upload.' });
    if (file.buffer.length > PANEL_FILE_MAX_BYTES) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Files over 20 MB cannot be uploaded here. Use FTP or SFTP.' });
    await this.panel.uploadFile(ctx, id, typeof folder === 'string' ? folder : '', Buffer.from(file.originalname, 'latin1').toString('utf8'), file.buffer, meta);
  }

  /** The file as a download (at most 20 MB), never shown in the browser. */
  @Get(':id/panel/files/download') @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequireTenant('services:manage')
  async downloadFile(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Query() q: PanelPathQuery, @Res({ passthrough: true }) res: Response) {
    const f = await this.panel.downloadFile(ctx, id, q.path ?? '');
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(f.bytes.length), 'Content-Disposition': attachmentDisposition(f.name), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    return new StreamableFile(f.bytes);
  }

  @Post(':id/panel/files/folders') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  createFolder(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelNewFolderDto, @ReqMeta() meta: RequestMeta) { return this.panel.createFolder(ctx, id, dto.folder, dto.name, meta); }

  @Post(':id/panel/files/delete') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteFiles(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelDeleteFilesDto, @ReqMeta() meta: RequestMeta) { return this.panel.deleteFiles(ctx, id, dto.paths, meta); }

  @Post(':id/panel/files/rename') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  renameFile(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PanelRenameDto, @ReqMeta() meta: RequestMeta) { return this.panel.renameFile(ctx, id, dto.path, dto.name, meta); }

  // ─── FTP and SFTP ───

  @Get(':id/panel/ftp') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  ftpAccounts(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.ftpAccounts(ctx, id); }

  @Post(':id/panel/ftp') @HttpCode(201) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  createFtp(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: CreateFtpAccountDto, @ReqMeta() meta: RequestMeta) { return this.panel.createFtpAccount(ctx, id, dto.kind, dto.name, dto.folder, meta, dto.password); }

  @Post(':id/panel/ftp/:kind/:ftpId/password') @HttpCode(200) @Throttle(PANEL_WRITE) @RequireTenant('services:manage') @Header('Cache-Control', 'no-store')
  resetFtp(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('kind') kind: string, @Param('ftpId', int) ftpId: number, @Body() dto: PanelPasswordDto, @ReqMeta() meta: RequestMeta) {
    return this.panel.resetFtpPassword(ctx, id, ftpKind(kind), ftpId, meta, dto.password);
  }

  @Delete(':id/panel/ftp/:kind/:ftpId') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  deleteFtp(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Param('kind') kind: string, @Param('ftpId', int) ftpId: number, @ReqMeta() meta: RequestMeta) {
    return this.panel.deleteFtpAccount(ctx, id, ftpKind(kind), ftpId, meta);
  }

  // ─── PHP ───

  @Get(':id/panel/php') @RequireTenant('services:read') @Header('Cache-Control', 'no-store')
  php(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string) { return this.panel.php(ctx, id); }

  @Put(':id/panel/php') @HttpCode(204) @Throttle(PANEL_WRITE) @RequireTenant('services:manage')
  setPhp(@CurrentTenant() ctx: TenantContext, @Param('id', uuid) id: string, @Body() dto: PhpSettingsDto, @ReqMeta() meta: RequestMeta) { return this.panel.setPhpSettings(ctx, id, dto.settings, meta); }
}

/** Admin portal: every hosting account. */
@ApiTags('admin · hosting')
@Controller('admin/hosting')
export class AdminHostingController {
  constructor(
    private readonly svc: AdminHostingService,
    private readonly moves: AdminHostingMoveService,
  ) {}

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

  @Post(':id/move') @HttpCode(200) @RequirePlatform('hosting:write')
  async move(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: MoveHostingDto, @ReqMeta() meta: RequestMeta) {
    await this.moves.start(u, id, dto.serverId, meta);
    return this.svc.get(id);
  }

  @Post(':id/move/retry') @HttpCode(200) @RequirePlatform('hosting:write')
  async retryMove(@Param('id', uuid) id: string) {
    await this.moves.retry(id);
    return this.svc.get(id);
  }

  @Post(':id/move/confirm') @HttpCode(200) @RequirePlatform('hosting:write')
  async confirmMove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) {
    await this.moves.confirm(u, id, meta);
    return this.svc.get(id);
  }

  @Post(':id/move/cancel') @HttpCode(200) @RequirePlatform('hosting:write')
  async cancelMove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) {
    await this.moves.cancel(u, id, meta);
    return this.svc.get(id);
  }

  @Post(':id/unsuspend') @HttpCode(200) @RequirePlatform('hosting:write')
  unsuspend(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @ReqMeta() meta: RequestMeta) { return this.svc.unsuspend(u, id, meta); }
}
