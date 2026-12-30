import { Module } from '@nestjs/common';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { BulkController } from './bulk/bulk.controller';
import { BulkJobsService } from './bulk/bulk-jobs.service';
import { SourcingController } from './sourcing/sourcing.controller';
import { SourcingJobsService } from './sourcing/sourcing-jobs.service';
import { PricingModule } from '../pricing/pricing.module';
import { KeepaProvider } from '../provider/keepa.provider';
import { RapidApiProvider } from '../provider/rapidapi.provider';
import { MockAmazonDataProvider } from '../provider/mock.provider';
import { SpApiProvider } from '../provider/spapi.provider';
import { SpApiAuthService } from '../provider/spapi-auth.service';
import { amazonDataProviderFactory } from '../provider/provider.factory';
import { AiModule } from '../ai/ai.module';
import { supabaseProvider } from '../../common/supabase.provider';
import { forAction } from '../../common/usage-quota.guard';

@Module({
  imports: [AiModule, PricingModule],
  controllers: [ProductsController, BulkController, SourcingController],
  providers: [
    ProductsService,
    BulkJobsService,
    SourcingJobsService,
    KeepaProvider,
    RapidApiProvider,
    MockAmazonDataProvider,
    SpApiProvider,
    SpApiAuthService,
    amazonDataProviderFactory,
    supabaseProvider,
    forAction('ASIN_LOOKUP'),
    forAction('PRODUCT_ANALYSIS'),
    forAction('PRODUCT_FINDER'),
    forAction('AI_ANALYSIS'),
  ],
  exports: [ProductsService],
})
export class ProductsModule {}
