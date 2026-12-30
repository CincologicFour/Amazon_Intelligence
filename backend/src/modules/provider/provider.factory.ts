import { Provider, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KeepaProvider } from './keepa.provider';
import { RapidApiProvider } from './rapidapi.provider';
import { MockAmazonDataProvider } from './mock.provider';
import { SpApiProvider } from './spapi.provider';
import { AmazonDataProvider } from './provider.interface';

export const AMAZON_DATA_PROVIDER = 'AMAZON_DATA_PROVIDER';

const logger = new Logger('AmazonDataProviderFactory');

/**
 * Selects the active provider via AMAZON_DATA_PROVIDER (KEEPA | RAPIDAPI | SPAPI | MOCK).
 * Application code everywhere else depends only on the AmazonDataProvider
 * interface (§6) — swapping providers is a one-line config change, not a
 * code change. Defaults to RAPIDAPI since it's the free-tier option.
 *
 * MOCK is an explicit opt-in for local development only (e.g. while a real
 * provider's quota is exhausted) — it logs a loud warning every time the
 * app boots with it active, so it's never accidentally left on unnoticed.
 */
export const amazonDataProviderFactory: Provider = {
  provide: AMAZON_DATA_PROVIDER,
  inject: [ConfigService, KeepaProvider, RapidApiProvider, SpApiProvider, MockAmazonDataProvider],
  useFactory: (
    config: ConfigService,
    keepa: KeepaProvider,
    rapidapi: RapidApiProvider,
    spapi: SpApiProvider,
    mock: MockAmazonDataProvider,
  ): AmazonDataProvider => {
    const selected = (config.get<string>('AMAZON_DATA_PROVIDER') ?? 'RAPIDAPI').toUpperCase();
    if (selected === 'MOCK') {
      logger.warn(
        '⚠️  AMAZON_DATA_PROVIDER=MOCK is active — every product lookup returns fake dev data, not real Amazon data. Switch back to RAPIDAPI, KEEPA, or SPAPI before relying on results.',
      );
      return mock;
    }
    if (selected === 'SPAPI') return spapi;
    return selected === 'KEEPA' ? keepa : rapidapi;
  },
};
