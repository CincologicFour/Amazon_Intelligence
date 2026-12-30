import { Injectable } from '@nestjs/common';
import { AmazonDataProvider } from './provider.interface';
import { BuyBoxPoint, Offer, PricePoint, Product, SalesRankPoint, Seller } from './models';

/**
 * Deterministic fake provider for tests and local dev without a Keepa key.
 * NEVER wired into ProductsModule for real requests — see §57: "Tests must
 * not require paid APIs" and §56: "Never mix fake seed data into production."
 */
@Injectable()
export class MockAmazonDataProvider implements AmazonDataProvider {
  readonly name = 'MOCK';

  async getProduct(asin: string, marketplaceId: string): Promise<Product> {
    return {
      asin,
      marketplaceId,
      parentAsin: null,
      title: 'Mock Product Title (DEV DATA)',
      brand: 'MockBrand',
      manufacturer: 'MockBrand Ltd',
      productGroup: 'Home',
      category: 'Kitchen',
      subcategory: 'Storage',
      productType: 'PHYSICAL',
      imageUrl: null,
      rating: 4.3,
      reviewCount: 128,
      currentPrice: 19.99,
      currentBuyBox: 19.99,
      currentSalesRank: 4521,
      currency: 'GBP',
      availability: 'IN_STOCK',
      isAmazonSelling: false,
      raw: { mock: true },
    };
  }

  async getOffers(): Promise<Offer[]> {
    return [];
  }
  async getPriceHistory(): Promise<PricePoint[]> {
    return [];
  }
  async getSalesRankHistory(): Promise<SalesRankPoint[]> {
    return [];
  }
  async getBuyBoxHistory(): Promise<BuyBoxPoint[]> {
    return [];
  }
  async getSeller(): Promise<Seller> {
    return {
      providerSellerId: 'MOCKSELLER',
      sellerName: 'Mock Seller',
      rating: 95,
      ratingCount: 500,
      country: 'UK',
      isAmazon: false,
      raw: {},
    };
  }
  async getSellerOffers(): Promise<Offer[]> {
    return [];
  }
  async searchProducts(): Promise<Product[]> {
    return [];
  }
  async getBestSellerList(): Promise<Product[]> {
    return [];
  }
}
