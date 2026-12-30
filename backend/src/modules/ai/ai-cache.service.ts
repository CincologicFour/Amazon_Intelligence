import { Inject, Injectable, Logger } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { MistralService } from './mistral.service';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Shared cache-then-call-then-store logic for ai_analyses rows (§31).
 * Extracted from ListingsService once a second consumer (ProductsService's
 * AI Product Analysis) needed the identical pattern — avoids duplicating
 * the same caching logic across modules.
 */
@Injectable()
export class AiCacheService {
  private readonly logger = new Logger(AiCacheService.name);

  constructor(
    private readonly mistral: MistralService,
    @Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient,
  ) {}

  async cachedCall<T>(
    analysisType: string,
    structuredInput: unknown,
    model: string,
    userId: string,
    productId: string | null,
    call: () => Promise<T>,
  ): Promise<T> {
    const inputHash = this.mistral.hashInput(analysisType, structuredInput);

    const { data: cached } = await this.supabase
      .from('ai_analyses')
      .select('response, expires_at')
      .eq('analysis_type', analysisType)
      .eq('input_hash', inputHash)
      .eq('model', model)
      .maybeSingle();

    if (cached && new Date(cached.expires_at) > new Date()) {
      this.logger.debug(`AI cache hit for ${analysisType} hash ${inputHash}`);
      return cached.response;
    }

    const response = await call();

    await this.supabase.from('ai_analyses').upsert(
      {
        user_id: userId,
        product_id: productId,
        analysis_type: analysisType,
        input_hash: inputHash,
        model,
        response,
        expires_at: new Date(Date.now() + CACHE_TTL_MS).toISOString(),
      },
      { onConflict: 'analysis_type,input_hash,model' },
    );

    return response;
  }
}
