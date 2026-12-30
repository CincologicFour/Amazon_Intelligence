import { Controller, Get, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../../common/admin.guard';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { LinnworksService } from './linnworks.service';

/** Owner-only: this reads your private stock data. */
@Controller('api/integrations/linnworks')
@UseGuards(SupabaseAuthGuard, AdminGuard)
export class LinnworksController {
  constructor(private readonly linnworks: LinnworksService) {}

  @Get('test')
  test() {
    return this.linnworks.testConnection();
  }

  @Get('test-stock')
  testStock() {
    return this.linnworks.testStock();
  }
}
