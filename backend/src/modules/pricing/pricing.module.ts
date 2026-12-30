import { Module } from '@nestjs/common';
import { PricingSettingsController } from './pricing-settings.controller';
import { PricingSettingsService } from './pricing-settings.service';
import { supabaseProvider } from '../../common/supabase.provider';

@Module({
  controllers: [PricingSettingsController],
  providers: [PricingSettingsService, supabaseProvider],
  exports: [PricingSettingsService],
})
export class PricingModule {}
