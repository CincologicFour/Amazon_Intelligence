import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ProductsModule } from './modules/products/products.module';
import { ListingsModule } from './modules/listings/listings.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { AccountModule } from './modules/account/account.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { TrackedModule } from './modules/tracked/tracked.module';
import { LinnworksModule } from './modules/linnworks/linnworks.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { validateEnv } from './config/env.validation';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Works whether you keep .env in backend/ or in the project root (as the README says).
      envFilePath: ['.env', '../.env'],
      validate: validateEnv,
    }),
    ProductsModule,
    ListingsModule,
    PricingModule,
    AccountModule,
    AnalyticsModule,
    TrackedModule,
    LinnworksModule,
    DashboardModule,
  ],
})
export class AppModule {}
