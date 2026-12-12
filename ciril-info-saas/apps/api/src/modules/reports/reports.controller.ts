import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { TenantContext } from '../auth/auth.types.js';
import { CurrentTenant, RequireTenant } from '../auth/decorators.js';
import { ReportQuery } from './reports.dto.js';
import { ReportsService } from './reports.service.js';

/** Client area: the organisation's own spending and tax figures. */
@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get('spending') @RequireTenant('billing:read')
  spending(@CurrentTenant() ctx: TenantContext, @Query() q: ReportQuery) { return this.svc.spending(ctx, q.year); }

  @Get('transactions.csv') @RequireTenant('billing:read')
  async csv(@CurrentTenant() ctx: TenantContext, @Query() q: ReportQuery, @Res({ passthrough: true }) res: Response) {
    const file = await this.svc.csv(ctx, q.year);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    return file.body;
  }
}
