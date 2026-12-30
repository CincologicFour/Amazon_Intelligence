import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ProductsModule } from '../products/products.module';
import { supabaseProvider } from '../../common/supabase.provider';
import { SpApiAuthService } from '../provider/spapi-auth.service';
import { SpApiReportsService } from '../provider/spapi-reports.service';
import { ListingsImportService } from './listings-import.service';
import { TrackedController } from './tracked.controller';
import { TrackedCronController, TrackedScheduler } from './tracked-cron';
import { TrackedService } from './tracked.service';

@Module({
  imports: [ScheduleModule.forRoot(), ProductsModule],
  controllers: [TrackedController, TrackedCronController],
  providers: [TrackedService, TrackedScheduler, ListingsImportService, SpApiReportsService, SpApiAuthService, supabaseProvider],
  exports: [TrackedService],
})
export class TrackedModule {}
