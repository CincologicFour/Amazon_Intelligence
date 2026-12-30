import { Inject, Injectable } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';
import { defaultPricingSettings, mergeWithDefaults, PricingSettings } from './channel-pricing.types';

/**
 * Per-user pricing settings (channel margins/postage/fees + global VAT/Prime/LL/category/rank),
 * stored as one JSON row per user. Falls back to your original calculator's defaults for
 * anything the user hasn't customised yet, including new channels added after they last saved.
 */
@Injectable()
export class PricingSettingsService {
  constructor(@Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient) {}

  async get(userId: string): Promise<PricingSettings> {
    const { data } = await this.supabase.from('pricing_settings').select('settings').eq('user_id', userId).single();
    return mergeWithDefaults(data?.settings ?? null);
  }

  async save(userId: string, settings: PricingSettings): Promise<PricingSettings> {
    const merged = mergeWithDefaults(settings);
    const { error } = await this.supabase
      .from('pricing_settings')
      .upsert({ user_id: userId, settings: merged, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) throw new Error(`Could not save pricing settings: ${error.message}`);
    return merged;
  }

  async reset(userId: string): Promise<PricingSettings> {
    const fresh = defaultPricingSettings();
    await this.save(userId, fresh);
    return fresh;
  }
}
