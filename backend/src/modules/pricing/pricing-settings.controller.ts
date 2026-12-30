import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { PricingSettingsService } from './pricing-settings.service';
import { PricingSettings } from './channel-pricing.types';

/**
 * Your editable per-channel pricing rules (margin, postage, packaging cost, fee rate)
 * plus global settings (VAT, Prime/FBA, Large Letter, category, max sales rank).
 *   GET   /api/pricing-settings        -> current settings (defaults if never saved)
 *   POST  /api/pricing-settings        -> save (full replace)
 *   POST  /api/pricing-settings/reset  -> back to the original calculator's defaults
 */
@Controller('api/pricing-settings')
@UseGuards(SupabaseAuthGuard)
export class PricingSettingsController {
  constructor(private readonly settings: PricingSettingsService) {}

  @Get()
  get(@Req() req: any) {
    return this.settings.get(req.user.id);
  }

  @Post()
  save(@Body() body: PricingSettings, @Req() req: any) {
    return this.settings.save(req.user.id, body);
  }

  @Post('reset')
  reset(@Req() req: any) {
    return this.settings.reset(req.user.id);
  }
}
