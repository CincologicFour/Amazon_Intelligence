import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AmazonDataProvider, ProviderUnavailableError } from './provider.interface';
import { BuyBoxPoint, Offer, PricePoint, Product, SalesRankPoint, Seller } from './models';
import { getMarketplace } from '../../config/marketplaces.config';
import { normalizeKeepaProduct } from './keepa.normalizer';

const KEEPA_BASE_URL = 'https://api.keepa.com';

/**
 * Keepa implementation of AmazonDataProvider. Keepa-specific response shapes
 * (compressed CSV price/rank arrays, domain IDs, etc.) are handled entirely
 * inside this file + keepa.normalizer.ts and never escape as-is (§6).
 *
 * No API key configured → every method throws ProviderUnavailableError.
 * This service NEVER fabricates data to fill the gap (§54).
 */
@Injectable()
export class KeepaProvider implements AmazonDataProvider {
  readonly name = 'KEEPA';
  private readonly logger = new Logger(KeepaProvider.name);
  private readonly apiKey?: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('KEEPA_API_KEY');
  }

  private assertConfigured() {
    if (!this.apiKey) {
      throw new ProviderUnavailableError(this.name, 'KEEPA_API_KEY is not set');
    }
  }

  private async keepaFetch(path: string, params: Record<string, string>) {
    this.assertConfigured();
    const url = new URL(`${KEEPA_BASE_URL}${path}`);
    url.searchParams.set('key', this.apiKey!);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    const res = await fetch(url.toString());
    if (!res.ok) {
      this.logger.error(`Keepa request failed: ${res.status} ${res.statusText}`);
      throw new ProviderUnavailableError(this.name, `HTTP ${res.status}`);
    }
    return res.json();
  }

  async getProduct(asin: string, marketplaceId: string): Promise<Product> {
    const mp = getMarketplace(marketplaceId);
    const data = await this.keepaFetch('/product', {
      domain: String(mp.keepaDomainId),
      asin,
      history: '1',
      offers: '20',
    });
    const raw = data?.products?.[0];
    if (!raw) {
      throw new Error(`No product returned by Keepa for ASIN ${asin}`);
    }
    return normalizeKeepaProduct(raw, marketplaceId, mp.currency);
  }

  async getOffers(_asin: string, _marketplaceId: string): Promise<Offer[]> {
    // Offers are embedded in the /product response in Keepa's real API;
    // implement extraction in keepa.normalizer.ts alongside getProduct.
    throw new ProviderUnavailableError(this.name, 'getOffers not yet implemented — Phase 2');
  }

  async getPriceHistory(): Promise<PricePoint[]> {
    throw new ProviderUnavailableError(this.name, 'getPriceHistory not yet implemented — Phase 3');
  }

  async getSalesRankHistory(): Promise<SalesRankPoint[]> {
    throw new ProviderUnavailableError(this.name, 'getSalesRankHistory not yet implemented — Phase 3');
  }

  async getBuyBoxHistory(): Promise<BuyBoxPoint[]> {
    throw new ProviderUnavailableError(this.name, 'getBuyBoxHistory not yet implemented — Phase 3');
  }

  async getSeller(): Promise<Seller> {
    throw new ProviderUnavailableError(this.name, 'getSeller not yet implemented — Phase 4');
  }

  async getSellerOffers(): Promise<Offer[]> {
    throw new ProviderUnavailableError(this.name, 'getSellerOffers not yet implemented — Phase 4');
  }

  async searchProducts(): Promise<Product[]> {
    throw new ProviderUnavailableError(this.name, 'searchProducts not yet implemented — Phase 9');
  }

  async getBestSellerList(): Promise<Product[]> {
    throw new ProviderUnavailableError(this.name, 'getBestSellerList not yet implemented — Phase 9');
  }
}
