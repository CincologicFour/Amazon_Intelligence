import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { AnalyticsService } from './analytics.service';

/**
 *   GET /api/analytics/offers  -> every offer seen across ASINs you've checked, newest first
 *   GET /api/analytics/sellers -> every seller seen the same way, with how many offers from each
 */
@Controller('api/analytics')
@UseGuards(SupabaseAuthGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('offers')
  offers(@Query('limit') limit?: string) {
    return this.analytics.getOffers(limit ? Math.min(Math.max(Number(limit) || 100, 1), 500) : 100);
  }

  @Get('sellers')
  sellers(@Query('limit') limit?: string) {
    return this.analytics.getSellers(limit ? Math.min(Math.max(Number(limit) || 100, 1), 500) : 100);
  }
}