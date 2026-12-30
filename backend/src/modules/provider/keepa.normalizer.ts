import { Product } from './models';

/**
 * Converts a raw Keepa `/product` object into the internal Product model.
 * Keepa prices are in minor units (pence/cents) *10 in some fields and use
 * -1 to mean "no data" — this is exactly the kind of provider-specific
 * quirk that must be handled here, once, rather than throughout the app.
 *
 * NOTE: field names below (csv indices, stats object) reflect Keepa's public
 * API docs as of this scaffold's writing. Verify against current Keepa docs
 * when wiring real credentials in Phase 2 — their array indices do shift
 * between API versions.
 */
export function normalizeKeepaProduct(raw: any, marketplaceId: string, currency: string): Product {
  const centsToUnits = (v: number | undefined | null): number | null =>
    v === undefined || v === null || v === -1 ? null : Math.round(v) / 100;

  // Keepa's `stats.current` array: [Amazon, New, Used, SalesRank, ListPrice,
  // Collectible, Refurbished, NewFBM, Lightning, WarehouseDeal, NewFBA, ... , BuyBoxShipping]
  const current = raw?.stats?.current ?? [];

  return {
    asin: raw.asin,
    marketplaceId,
    parentAsin: raw.parentAsin ?? null,
    title: raw.title ?? null,
    brand: raw.brand ?? null,
    manufacturer: raw.manufacturer ?? null,
    productGroup: raw.productGroup ?? null,
    category: raw.categoryTree?.[raw.categoryTree.length - 1]?.name ?? null,
    subcategory: raw.categoryTree?.[raw.categoryTree.length - 2]?.name ?? null,
    productType: raw.productType ?? null,
    imageUrl: raw.imagesCSV ? `https://images-na.ssl-images-amazon.com/images/I/${raw.imagesCSV.split(',')[0]}` : null,
    rating: raw.stats?.rating ? raw.stats.rating / 10 : null,
    reviewCount: raw.stats?.reviewCount ?? null,
    currentPrice: centsToUnits(current[1]), // NEW
    currentBuyBox: centsToUnits(current?.[current.length - 1]), // buy box price index varies by Keepa version — verify in Phase 2
    currentSalesRank: current[3] === -1 ? null : current[3] ?? null,
    currency,
    availability: raw.availabilityAmazon !== undefined ? String(raw.availabilityAmazon) : null,
    isAmazonSelling: centsToUnits(current[0]) !== null,
    raw,
  };
}
