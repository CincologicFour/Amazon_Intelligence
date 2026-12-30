import { Module } from '@nestjs/common';
import { MistralService } from './mistral.service';
import { AiCacheService } from './ai-cache.service';
import { supabaseProvider } from '../../common/supabase.provider';

@Module({
  providers: [MistralService, AiCacheService, supabaseProvider],
  exports: [MistralService, AiCacheService],
})
export class AiModule {}
