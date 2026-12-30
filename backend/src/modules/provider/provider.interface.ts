import { BuyBoxPoint, Offer, PricePoint, Product, SalesRankPoint, Seller } from './models';

/**
 * Every Amazon data provider (Keepa today; others later) implements this.
 * Application code depends ONLY on this interface — never on a concrete
 * provider class — so swapping/adding providers doesn't ripple outward (§6).
 */
export interface BatchProductResult {
  asin: string;
  product: Product | null;
  /** Human-readable reason when product is null (e.g. not in catalog, API error). */
  error: string | null;
}

export interface BarcodeQuery {
  code: string;
  type: 'EAN' | 'UPC' | 'GTIN';
}

export interface BarcodeMatch {
  asins: string[];
  error: string | null;
}

export interface FeeEstimate {
  asin: string;
  /** All Amazon fees combined (referral + fulfilment + other), excluding VAT on fees. */
  totalFees: number | null;
  referralFee: number | null;
  error: string | null;
}

export interface AmazonDataProvider {
  readonly name: string;

  /**
   * Optional bulk path. Providers that can fetch many ASINs per API call (SP-API:
   * 20 per call) implement this; the bulk-upload feature falls back to calling
   * getProduct() one ASIN at a time for providers that don't.
   */
  /** Optional: barcode (EAN/UPC/GTIN) -> ASIN(s). SP-API only. */
  findAsinsByBarcodes?(queries: BarcodeQuery[], marketplaceId: string): Promise<Map<string, BarcodeMatch>>;

  /** Optional: Amazon fee estimate per ASIN at a given selling price (incl. VAT). SP-API only. */
  getFeesEstimates?(
    items: { asin: string; price: number }[],
    marketplaceId: string,
    fulfilledByAmazon: boolean,
  ): Promise<Map<string, FeeEstimate>>;

  getProductsBatch?(asins: string[], marketplaceId: string): Promise<BatchProductResult[]>;

  getProduct(asin: string, marketplaceId: string): Promise<Product>;

  getOffers(asin: string, marketplaceId: string): Promise<Offer[]>;

  getPriceHistory(
    asin: string,
    marketplaceId: string,
    range?: { from?: Date; to?: Date },
  ): Promise<PricePoint[]>;

  getSalesRankHistory(
    asin: string,
    marketplaceId: string,
    range?: { from?: Date; to?: Date },
  ): Promise<SalesRankPoint[]>;

  getBuyBoxHistory(
    asin: string,
    marketplaceId: string,
    range?: { from?: Date; to?: Date },
  ): Promise<BuyBoxPoint[]>;

  getSeller(sellerId: string, marketplaceId: string): Promise<Seller>;

  getSellerOffers(sellerId: string, marketplaceId: string): Promise<Offer[]>;

  searchProducts(query: string, marketplaceId: string): Promise<Product[]>;

  getBestSellerList(category: string, marketplaceId: string): Promise<Product[]>;
}

export class ProviderUnavailableError extends Error {
  constructor(provider: string, cause?: string) {
    super(`Provider "${provider}" is unavailable${cause ? `: ${cause}` : ''}`);
    this.name = 'ProviderUnavailableError';
  }
}
