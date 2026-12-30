/**
 * Internal, provider-agnostic models (§6). Every AmazonDataProvider implementation
 * must normalize its raw responses into these shapes. Nothing outside the
 * provider module should ever see a raw Keepa (or future provider) payload.
 */

export interface Product {
  asin: string;
  marketplaceId: string;
  parentAsin?: string | null;
  title: string | null;
  brand: string | null;
  manufacturer: string | null;
  productGroup: string | null;
  category: string | null;
  subcategory: string | null;
  productType: string | null;
  imageUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
  currentPrice: number | null;
  currentBuyBox: number | null;
  currentSalesRank: number | null;
  currency: string;
  availability: string | null;
  isAmazonSelling: boolean;
  raw: unknown; // stored in products.raw_provider_data for audit/debugging only
}

export type PriceType =
  | 'AMAZON'
  | 'BUY_BOX'
  | 'NEW'
  | 'USED'
  | 'FBA'
  | 'FBM'
  | 'LIST_PRICE'
  | 'WAREHOUSE';

export interface PricePoint {
  timestamp: string; // ISO 8601
  priceType: PriceType;
  price: number;
  shipping: number;
  currency: string;
}

export interface SalesRankPoint {
  timestamp: string;
  category: string | null;
  salesRank: number;
}

export interface BuyBoxPoint {
  timestamp: string;
  sellerId: string | null;
  price: number | null;
  isAmazon: boolean;
}

export interface Offer {
  sellerId: string;
  sellerName: string | null;
  price: number;
  shipping: number;
  totalPrice: number;
  currency: string;
  condition: string;
  isFba: boolean;
  isPrime: boolean;
  isAmazon: boolean;
  buyBox: boolean;
  stock: number | null;
  offerPosition: number | null;
}

export interface Seller {
  providerSellerId: string;
  sellerName: string | null;
  rating: number | null;
  ratingCount: number | null;
  country: string | null;
  isAmazon: boolean;
  raw: unknown;
}
