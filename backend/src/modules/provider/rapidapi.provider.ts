import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AmazonDataProvider, ProviderUnavailableError } from './provider.interface';
import { BuyBoxPoint, Offer, PricePoint, Product, SalesRankPoint, Seller } from './models';
import { RapidApiProductDetailsResponse } from './rapidapi.types';
import { normalizeRapidApiOffer, normalizeRapidApiProduct } from './rapidapi.normalizer';
import { getMarketplace } from '../../config/marketplaces.config';

const RAPIDAPI_HOST = 'real-time-amazon-data.p.rapidapi.com';
const RAPIDAPI_BASE_URL = `https://${RAPIDAPI_HOST}`;

// Our marketplace IDs -> this API's `country` query param values.
const COUNTRY_CODE_MAP: Record<string, string> = {
  UK: 'GB',
  US: 'US',
  IN: 'IN',
  DE: 'DE',
  FR: 'FR',
  IT: 'IT',
  ES: 'ES',
  CA: 'CA',
  AU: 'AU',
};

/**
 * Free-tier "Real-Time Amazon Data" provider (RapidAPI / OpenWeb Ninja).
 * Current-snapshot only: no price/sales-rank/Buy-Box HISTORY, unlike Keepa.
 * getPriceHistory/getSalesRankHistory/getBuyBoxHistory therefore return
 * empty arrays rather than throwing — the UI shows "Data unavailable" for
 * those charts instead of erroring the whole page, since the product's
 * current-state data is still valid and worth showing.
 */
@Injectable()
export class RapidApiProvider implements AmazonDataProvider {
  readonly name = 'RAPIDAPI';
  private readonly logger = new Logger(RapidApiProvider.name);
  private readonly apiKey?: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('RAPIDAPI_KEY');
  }

  private assertConfigured() {
    if (!this.apiKey) {
      throw new ProviderUnavailableError(this.name, 'RAPIDAPI_KEY is not set');
    }
  }

  private async rapidFetch(path: string, params: Record<string, string>) {
    this.assertConfigured();
    const url = new URL(`${RAPIDAPI_BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    const res = await fetch(url.toString(), {
      headers: {
        'x-rapidapi-key': this.apiKey!,
        'x-rapidapi-host': RAPIDAPI_HOST,
      },
    });

    if (!res.ok) {
      this.logger.error(`RapidAPI request failed: ${res.status} ${res.statusText}`);
      throw new ProviderUnavailableError(this.name, `HTTP ${res.status}`);
    }
    return res.json();
  }

  private countryFor(marketplaceId: string): string {
    return COUNTRY_CODE_MAP[marketplaceId.toUpperCase()] ?? 'US';
  }

  async getProduct(asin: string, marketplaceId: string): Promise<Product> {
    const data: RapidApiProductDetailsResponse = await this.rapidFetch('/product-details', {
      asin,
      country: this.countryFor(marketplaceId),
    });

    if (data.status !== 'OK' || !data.data) {
      throw new ProviderUnavailableError(
        this.name,
        data.error?.message ?? `No product data returned for ASIN ${asin}`,
      );
    }

    return normalizeRapidApiProduct(data.data, marketplaceId, getMarketplace(marketplaceId).currency);
  }

  async getOffers(asin: string, marketplaceId: string): Promise<Offer[]> {
    const data = await this.rapidFetch('/product-offers', {
      asin,
      country: this.countryFor(marketplaceId),
    });

    const offers = data?.data?.product_offers ?? [];
    const buyBoxSellerId: string | null = data?.data?.main_buy_box?.seller_id ?? null;
    const currency = getMarketplace(marketplaceId).currency;

    return offers.map((o: any, i: number) => normalizeRapidApiOffer(o, i, currency, buyBoxSellerId));
  }

  // This provider has no historical endpoints — empty arrays, not errors,
  // so a missing chart doesn't take down the rest of the product page.
  async getPriceHistory(): Promise<PricePoint[]> {
    return [];
  }
  async getSalesRankHistory(): Promise<SalesRankPoint[]> {
    return [];
  }
  async getBuyBoxHistory(): Promise<BuyBoxPoint[]> {
    return [];
  }

  async getSeller(sellerId: string, marketplaceId: string): Promise<Seller> {
    const data = await this.rapidFetch('/seller-profile', {
      seller_id: sellerId,
      country: this.countryFor(marketplaceId),
    });
    const s = data?.data;
    if (!s) throw new ProviderUnavailableError(this.name, `No seller data for ${sellerId}`);
    return {
      providerSellerId: sellerId,
      sellerName: s.seller_name ?? null,
      rating: s.seller_rating ? parseFloat(s.seller_rating) : null,
      ratingCount: s.seller_num_ratings ?? null,
      country: marketplaceId,
      isAmazon: false,
      raw: s,
    };
  }

  async getSellerOffers(): Promise<Offer[]> {
    throw new ProviderUnavailableError(this.name, 'getSellerOffers not yet implemented');
  }

  async searchProducts(query: string, marketplaceId: string): Promise<Product[]> {
    const data = await this.rapidFetch('/search', {
      query,
      country: this.countryFor(marketplaceId),
    });
    const results = data?.data?.products ?? [];
    return results.map((p: any) => normalizeRapidApiProduct(p, marketplaceId, getMarketplace(marketplaceId).currency));
  }

  async getBestSellerList(): Promise<Product[]> {
    throw new ProviderUnavailableError(this.name, 'getBestSellerList not yet implemented');
  }
}
