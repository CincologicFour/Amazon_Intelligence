import { Module } from '@nestjs/common';
import { supabaseProvider } from '../../common/supabase.provider';
import { AccountModule } from '../account/account.module';
import { TrackedModule } from '../tracked/tracked.module';
import { DashboardInsightsService } from './dashboard-insights.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [TrackedModule, AccountModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardInsightsService, supabaseProvider],
})
export class DashboardModule {}
