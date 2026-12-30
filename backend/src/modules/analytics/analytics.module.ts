import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { supabaseProvider } from '../../common/supabase.provider';

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, supabaseProvider],
})
export class AnalyticsModule {}