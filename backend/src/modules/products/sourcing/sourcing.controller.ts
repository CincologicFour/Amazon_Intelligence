import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseAuthGuard } from '../../auth/supabase-auth.guard';
import { SUPABASE_CLIENT } from '../../../common/supabase.provider';
import { consumeUsage } from '../../../common/usage-quota.guard';
import { getMarketplace } from '../../../config/marketplaces.config';
import { parseSourcingFile } from './sourcing-sheet';
import { buildSearchRow, parseSearchCost } from './sourcing-search';
import { SourcingJobsService } from './sourcing-jobs.service';

export const SOURCING_MAX_ROWS = 2000;

/**
 * Supplier-sheet sourcing check. Margin/postage/VAT/Prime/category rules come from
 * your saved Pricing Settings (see /api/pricing-settings) — this endpoint just runs
 * the sheet against them, with an optional one-off override of the max sales rank.
 *   POST /api/sourcing (multipart: file, optional maxRank) -> { jobId, ... }
 *   POST /api/sourcing/search { query, cost? }  -> look up one product by barcode / ASIN / link / description
 *   GET  /api/sourcing/:jobId                -> { status, stage, progress }
 *   GET  /api/sourcing/:jobId/results        -> { rows } — for the editable results view
 *   POST /api/sourcing/:jobId/rows/:index    -> edit one row's Pack/Weight/Cost, recalculates it
 *   GET  /api/sourcing/:jobId/download       -> results .xlsx (reflects any edits made above)
 */
@Controller('api/sourcing')
@UseGuards(SupabaseAuthGuard)
export class SourcingController {
  constructor(
    private readonly jobs: SourcingJobsService,
    @Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient,
  ) {}

  @Post()
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: Record<string, string>, @Req() req: any) {
    if (!file) throw new BadRequestException('Attach an .xlsx or .csv file in the "file" field');
    if (!/\.(xlsx|csv)$/i.test(file.originalname)) throw new BadRequestException('Only .xlsx or .csv files are supported');

    const marketplaceId = (body.marketplace ?? 'UK').toUpperCase();
    try {
      getMarketplace(marketplaceId);
    } catch {
      throw new BadRequestException(`Unsupported marketplace "${marketplaceId}"`);
    }

    let maxRankOverride: number | null = null;
    if (body.maxRank !== undefined && body.maxRank !== '') {
      const n = Math.round(Number(body.maxRank));
      if (!Number.isFinite(n) || n < 1) throw new BadRequestException('"maxRank" must be a positive number');
      maxRankOverride = n;
    }

    let parsed;
    try {
      parsed = await parseSourcingFile(file.buffer, file.originalname);
    } catch (e) {
      throw new BadRequestException((e as Error).message || 'Could not read that file');
    }
    if (parsed.rows.length === 0) throw new BadRequestException('No product rows found under the header row.');
    if (parsed.rows.length > SOURCING_MAX_ROWS) {
      throw new BadRequestException(`Too many rows (${parsed.rows.length}). The limit is ${SOURCING_MAX_ROWS} per upload — split the file.`);
    }

    await consumeUsage(this.supabase, req.user.id, 'ASIN_LOOKUP', parsed.rows.length);
    const job = this.jobs.start(req.user.id, parsed, marketplaceId, maxRankOverride, file.originalname);
    return {
      jobId: job.id,
      rows: parsed.rows.length,
      detected: parsed.detected,
      withoutCost: parsed.rows.filter((r) => r.cost === null).length,
      invalidBarcodes: parsed.rows.filter((r) => r.barcodeRaw && !r.barcode && !r.asin).length,
    };
  }

  /**
   * Look up ONE product by barcode, ASIN, Amazon link or description — runs the same check as a sheet row
   * (so the result opens in the same editable table). Unlike a sheet, a description search shows up to 5
   * candidate matches rather than only the best one, so you can pick the right product yourself.
   *   POST /api/sourcing/search  { query, cost?, marketplace?, maxRank? }  -> same shape as the upload response
   */
  @Post('search')
  @HttpCode(202)
  async search(@Body() body: { query?: string; cost?: string | number; marketplace?: string; maxRank?: string | number }, @Req() req: any) {
    const marketplaceId = String(body.marketplace ?? 'UK').toUpperCase();
    try {
      getMarketplace(marketplaceId);
    } catch {
      throw new BadRequestException(`Unsupported marketplace "${marketplaceId}"`);
    }

    let maxRankOverride: number | null = null;
    if (body.maxRank !== undefined && body.maxRank !== '') {
      const n = Math.round(Number(body.maxRank));
      if (!Number.isFinite(n) || n < 1) throw new BadRequestException('"maxRank" must be a positive number');
      maxRankOverride = n;
    }

    const { row, kind } = buildSearchRow(String(body.query ?? ''), parseSearchCost(body.cost));
    await consumeUsage(this.supabase, req.user.id, 'ASIN_LOOKUP', 1);
    const job = this.jobs.start(req.user.id, { rows: [row], detected: {} }, marketplaceId, maxRankOverride, 'search', {
      keepAllCandidates: true,
      maxDescriptionMatches: 5,
    });
    return { jobId: job.id, rows: 1, detected: {}, withoutCost: row.cost === null ? 1 : 0, invalidBarcodes: 0, kind };
  }

  @Get(':jobId')
  status(@Param('jobId') jobId: string, @Req() req: any) {
    const job = this.jobs.get(jobId, req.user.id);
    if (!job) throw new NotFoundException('Job not found or expired');
    return { status: job.status, stage: job.stage, progress: job.progress, error: job.error };
  }

  @Get(':jobId/results')
  results(@Param('jobId') jobId: string, @Req() req: any) {
    return { rows: this.jobs.getRows(jobId, req.user.id) };
  }

  @Post(':jobId/rows/:index')
  @HttpCode(200)
  async updateRow(
    @Param('jobId') jobId: string,
    @Param('index') index: string,
    @Body() body: { packQty?: number; weightKg?: number; cost?: number },
    @Req() req: any,
  ) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0) throw new BadRequestException('Invalid row index');

    const overrides: { packQty?: number; weightG?: number; cost?: number } = {};
    if (body.packQty !== undefined) {
      if (!Number.isFinite(body.packQty) || body.packQty < 1) throw new BadRequestException('"packQty" must be a positive number');
      overrides.packQty = Math.round(body.packQty);
    }
    if (body.weightKg !== undefined) {
      if (!Number.isFinite(body.weightKg) || body.weightKg <= 0) throw new BadRequestException('"weightKg" must be a positive number');
      overrides.weightG = Math.round(body.weightKg * 1000);
    }
    if (body.cost !== undefined) {
      if (!Number.isFinite(body.cost) || body.cost < 0) throw new BadRequestException('"cost" must be a non-negative number');
      overrides.cost = body.cost;
    }

    return this.jobs.updateRow(jobId, req.user.id, i, overrides);
  }

  @Get(':jobId/download')
  download(@Param('jobId') jobId: string, @Req() req: any, @Res() res: Response) {
    const job = this.jobs.get(jobId, req.user.id);
    if (!job) throw new NotFoundException('Job not found or expired');
    if (job.status !== 'DONE' || !job.result) throw new BadRequestException('Results are not ready yet');
    const base = job.filename.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_') || 'sourcing';
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${base}-sourcing-check.xlsx"`,
    });
    res.send(job.result);
  }
}