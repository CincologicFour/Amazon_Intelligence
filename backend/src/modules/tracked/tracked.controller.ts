import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
import { AdminGuard } from '../../common/admin.guard';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { getMarketplace } from '../../config/marketplaces.config';
import { parseAsinFile } from '../products/bulk/asin-sheet';
import { ListingsImportService } from './listings-import.service';
import { parseFilters, parseListParams } from './tracked-query';
import { TrackedService } from './tracked.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REMOVE_AT_ONCE = 18000;

function marketplaceFrom(value: unknown): string {
  const code = String(value ?? 'UK').toUpperCase();
  try {
    getMarketplace(code);
  } catch {
    throw new BadRequestException(`Unsupported marketplace "${code}"`);
  }
  return code;
}

/**
 * Your watchlist. Lists are paged, searched, filtered and sorted in the database, so this stays fast with thousands of ASINs.
 *   GET    /api/tracked-products?page&pageSize&search&status&label&sort -> one page + totals + refresh progress
 *   GET    /api/tracked-products/labels      -> labels in use, with counts
 *   GET    /api/tracked-products/ids?...     -> ids of EVERYTHING matching the search/filters (for "select all N")
 *   GET    /api/tracked-products/export?...  -> everything matching the search/filters, as a CSV file
 *   POST   /api/tracked-products            -> add one or many ASINs  { asins: string | string[], label? }
 *   POST   /api/tracked-products/upload     -> add many from an .xlsx/.csv sheet (multipart: file, label?)
 *   POST   /api/tracked-products/remove-many -> stop tracking several  { ids: string[] }
 *   DELETE /api/tracked-products/:id        -> stop tracking one
 *   POST   /api/tracked-products/refresh    -> re-check your whole list now (runs in the background)
 *   GET    /api/tracked-products/import-listings  -> progress / result of the Amazon listings import (owner only)
 *   POST   /api/tracked-products/import-listings  -> import every listing on your seller account { includeInactive? } (owner only)
 */
@Controller('api/tracked-products')
@UseGuards(SupabaseAuthGuard)
export class TrackedController {
  constructor(private readonly tracked: TrackedService, private readonly imports: ListingsImportService) {}

  @Get()
  async list(@Query() query: Record<string, unknown>, @Req() req: any) {
    const page = await this.tracked.list(req.user.id, parseListParams(query));
    return { ...page, refreshing: this.tracked.isRefreshing(), progress: this.tracked.getRefreshProgress(), max: this.tracked.maxPerUser };
  }

  @Get('labels')
  labels(@Req() req: any) {
    return this.tracked.labelInfo(req.user.id);
  }

  @Get('ids')
  async ids(@Query() query: Record<string, unknown>, @Req() req: any) {
    return { ids: await this.tracked.listIds(req.user.id, parseFilters(query)) };
  }

  @Get('export')
  async export(@Query() query: Record<string, unknown>, @Req() req: any, @Res() res: Response) {
    const { sort } = parseListParams(query);
    const { csv } = await this.tracked.exportCsv(req.user.id, parseFilters(query), sort);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="tracked-products-${new Date().toISOString().slice(0, 10)}.csv"`,
    });
    res.send(csv);
  }

  @Post()
  add(@Body() body: { asins?: string | string[]; label?: string; marketplace?: string }, @Req() req: any) {
    const raw = Array.isArray(body.asins) ? body.asins : String(body.asins ?? '').split(/[\s,;]+/);
    return this.tracked.add(req.user.id, raw, marketplaceFrom(body.marketplace), body.label);
  }

  /** Same rules as pasting them in: bad ASINs and ones you already track are reported, not fatal. */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: { label?: string; marketplace?: string }, @Req() req: any) {
    if (!file) throw new BadRequestException('Attach an .xlsx or .csv file in the "file" field');
    if (!/\.(xlsx|csv)$/i.test(file.originalname)) throw new BadRequestException('Only .xlsx or .csv files are supported');
    const marketplace = marketplaceFrom(body.marketplace);

    let parsed;
    try {
      parsed = await parseAsinFile(file.buffer, file.originalname);
    } catch {
      throw new BadRequestException('Could not read that file — is it a valid .xlsx or .csv?');
    }
    if (parsed.entries.length === 0) {
      throw new BadRequestException('No ASINs found. Put them in a column headed "ASIN" (or in the first column).');
    }

    const raw = parsed.entries.map((e) => (e.valid ? e.asin : e.input));
    const result = await this.tracked.add(req.user.id, raw, marketplace, body.label);
    return { ...result, rowsInFile: parsed.entries.length + parsed.duplicatesSkipped, duplicatesInFile: parsed.duplicatesSkipped };
  }

  @Post('remove-many')
  @HttpCode(200)
  async removeMany(@Body() body: { ids?: unknown }, @Req() req: any) {
    const ids = Array.isArray(body.ids) ? body.ids : [];
    if (ids.length === 0) throw new BadRequestException('Select at least one item to remove');
    if (ids.length > MAX_REMOVE_AT_ONCE) throw new BadRequestException(`Remove at most ${MAX_REMOVE_AT_ONCE} at a time`);
    if (!ids.every((id) => typeof id === 'string' && UUID.test(id))) throw new BadRequestException('Invalid item id in the selection');
    return { removed: await this.tracked.removeMany(req.user.id, ids as string[]) };
  }

  @Get('import-listings')
  @UseGuards(AdminGuard)
  importStatus() {
    return this.imports.getStatus();
  }

  @Post('import-listings')
  @UseGuards(AdminGuard)
  @HttpCode(202)
  importListings(@Body() body: { includeInactive?: boolean }, @Req() req: any) {
    return this.imports.start(req.user.id, { includeInactive: body?.includeInactive === true });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: any) {
    await this.tracked.remove(req.user.id, id);
  }

  @Post('refresh')
  @HttpCode(202)
  refresh(@Req() req: any) {
    return this.tracked.startRefreshForUser(req.user.id);
  }
}
