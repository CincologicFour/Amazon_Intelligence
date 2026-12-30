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
  Query,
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
import { parseAsinFile } from './asin-sheet';
import { BulkJobsService } from './bulk-jobs.service';

export const BULK_MAX_ASINS = 1000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Bulk ASIN lookup via Excel/CSV.
 *   POST /api/bulk-products              (multipart: file, marketplace) -> { jobId, ... }
 *   GET  /api/bulk-products/:jobId       -> progress
 *   GET  /api/bulk-products/:jobId/download -> results .xlsx
 */
@Controller('api/bulk-products')
@UseGuards(SupabaseAuthGuard)
export class BulkController {
  constructor(
    private readonly jobs: BulkJobsService,
    @Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient,
  ) {}

  @Post()
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('marketplace') marketplaceBody: string | undefined,
    @Query('marketplace') marketplaceQuery: string | undefined,
    @Req() req: any,
  ) {
    if (!file) throw new BadRequestException('Attach an .xlsx or .csv file in the "file" field');
    if (!/\.(xlsx|csv)$/i.test(file.originalname)) {
      throw new BadRequestException('Only .xlsx or .csv files are supported (save .xls files as .xlsx first)');
    }

    const marketplaceId = (marketplaceBody ?? marketplaceQuery ?? 'UK').toUpperCase();
    try {
      getMarketplace(marketplaceId);
    } catch {
      throw new BadRequestException(`Unsupported marketplace "${marketplaceId}"`);
    }

    let parsed;
    try {
      parsed = await parseAsinFile(file.buffer, file.originalname);
    } catch {
      throw new BadRequestException('Could not read that file — is it a valid .xlsx or .csv?');
    }

    const validCount = parsed.entries.filter((e) => e.valid).length;
    if (parsed.entries.length === 0) {
      throw new BadRequestException('No ASINs found. Put them in a column headed "ASIN" (or in the first column).');
    }
    if (validCount === 0) {
      throw new BadRequestException('None of the values in the file are valid 10-character ASINs.');
    }
    if (validCount > BULK_MAX_ASINS) {
      throw new BadRequestException(`Too many ASINs (${validCount}). The limit is ${BULK_MAX_ASINS} per upload — split the file.`);
    }

    // One ASIN lookup credit per valid ASIN (same unit the single lookup uses).
    await consumeUsage(this.supabase, req.user.id, 'ASIN_LOOKUP', validCount);

    const job = this.jobs.start(req.user.id, parsed, marketplaceId, file.originalname);
    return {
      jobId: job.id,
      total: parsed.entries.length,
      valid: validCount,
      invalid: parsed.entries.length - validCount,
      duplicatesSkipped: parsed.duplicatesSkipped,
    };
  }

  @Get(':jobId')
  status(@Param('jobId') jobId: string, @Req() req: any) {
    const job = this.jobs.get(jobId, req.user.id);
    if (!job) throw new NotFoundException('Job not found or expired');
    return { status: job.status, processed: job.processed, total: job.total, error: job.error };
  }

  @Get(':jobId/download')
  download(@Param('jobId') jobId: string, @Req() req: any, @Res() res: Response) {
    const job = this.jobs.get(jobId, req.user.id);
    if (!job) throw new NotFoundException('Job not found or expired');
    if (job.status !== 'DONE' || !job.result) throw new BadRequestException('Results are not ready yet');

    const base = job.filename.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_') || 'asins';
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${base}-results.xlsx"`,
    });
    res.send(job.result);
  }
}
