import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { DashboardInsightsService, INSIGHT_KEYS, InsightKey } from './dashboard-insights.service';
import { DashboardService } from './dashboard.service';

/**
 *   GET /api/dashboard                     -> watchlist health, plan usage and the insight counts
 *   GET /api/dashboard/insights/:key       -> one insight's count + top items (above | near | amazon | nobb | failed | best)
 *   GET /api/dashboard/buybox-trend?days=  -> Buy Box won/lost per day (7, 14 or 30 days)
 *   GET /api/dashboard/competitors         -> sellers holding the Buy Box on ASINs you don't hold
 */
@Controller('api/dashboard')
@UseGuards(SupabaseAuthGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService, private readonly insights: DashboardInsightsService) {}

  @Get()
  summary(@Req() req: any) {
    return this.dashboard.summary(req.user.id);
  }

  @Get('insights/:key')
  insight(@Param('key') key: string, @Query('limit') limit: string | undefined, @Req() req: any) {
    if (!(INSIGHT_KEYS as readonly string[]).includes(key)) throw new BadRequestException(`Unknown insight "${key}"`);
    const n = Math.min(Math.max(Math.round(Number(limit)) || 10, 1), 25);
    return this.insights.list(req.user.id, key as InsightKey, n);
  }

  @Get('buybox-trend')
  trend(@Query('days') days: string | undefined, @Req() req: any) {
    return this.insights.trend(req.user.id, Number(days));
  }

  @Get('competitors')
  competitors(@Req() req: any) {
    return this.insights.competitors(req.user.id);
  }
}
