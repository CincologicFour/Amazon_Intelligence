import { Module } from '@nestjs/common';
import { ListingsController } from './listings.controller';
import { ListingsService } from './listings.service';
import { AiModule } from '../ai/ai.module';
import { KeepaProvider } from '../provider/keepa.provider';
import { RapidApiProvider } from '../provider/rapidapi.provider';
import { MockAmazonDataProvider } from '../provider/mock.provider';
import { SpApiProvider } from '../provider/spapi.provider';
import { SpApiAuthService } from '../provider/spapi-auth.service';
import { amazonDataProviderFactory } from '../provider/provider.factory';
import { supabaseProvider } from '../../common/supabase.provider';
import { forAction } from '../../common/usage-quota.guard';

@Module({
  imports: [AiModule],
  controllers: [ListingsController],
  providers: [
    ListingsService,
    KeepaProvider,
    RapidApiProvider,
    MockAmazonDataProvider,
    SpApiProvider,
    SpApiAuthService,
    amazonDataProviderFactory,
    supabaseProvider,
    forAction('LISTING_OPTIMIZATION'),
    forAction('KEYWORD_ANALYSIS'),
    forAction('AI_ANALYSIS'),
  ],
})
export class ListingsModule {}
