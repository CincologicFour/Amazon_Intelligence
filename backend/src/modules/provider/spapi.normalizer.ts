import { Offer, Product } from './models';
import { getMarketplace } from '../../config/marketplaces.config';
import { SPAPI_MARKETPLACES } from './spapi-marketplaces';

/**
 * Converts an SP-API Catalog Items (2022-04-01) item into the internal
 * Product model. Field names follow Amazon's published schema; every array
 * is keyed by marketplaceId, so we pick the entry for OUR marketplace and
 * only fall back to the first entry if none matches.
 *
 * NOTE: Catalog Items has no price, rating or review count — those stay
 * null here (price is layered on by applyCompetitiveSummary; rating/reviews
 * are simply not available from SP-API at all).
 */
function forMarketplace<T extends { marketplaceId?: string; marketplace_id?: string }>(
  arr: T[] | undefined,
  amazonMarketplaceId: string | undefined,
): T | undefined {
  if (!Array.isArray(arr) || arr.length === 0) return undefined;
  return (
    arr.find((e) => e.marketplaceId === amazonMarketplaceId || e.marketplace_id === amazonMarketplaceId) ?? arr[0]
  );
}

/** Attribute values come as [{ value, language_tag, marketplace_id }] — pull plain strings. */
function attrStrings(attr: any, amazonMarketplaceId?: string): string[] {
  if (!Array.isArray(attr)) return [];
  const matching = attr.filter((a) => !a?.marketplace_id || a.marketplace_id === amazonMarketplaceId);
  const use = matching.length > 0 ? matching : attr;
  return use.map((a) => (typeof a?.value === 'string' ? a.value.trim() : '')).filter(Boolean);
}

export function normalizeSpApiCatalogItem(raw: any, asin: string, marketplaceId: string): Product {
  const amazonMpId = SPAPI_MARKETPLACES[marketplaceId.toUpperCase()]?.marketplaceId;
  const currency = safeCurrency(marketplaceId);

  const summary: any = forMarketplace(raw?.summaries, amazonMpId);
  const salesRanksEntry: any = forMarketplace(raw?.salesRanks, amazonMpId);
  const imagesEntry: any = forMarketplace(raw?.images, amazonMpId);
  const productTypeEntry: any = forMarketplace(raw?.productTypes, amazonMpId);
  const relationshipsEntry: any = forMarketplace(raw?.relationships, amazonMpId);

  const allImages: any[] = imagesEntry?.images ?? [];
  const mainImage = allImages.find((img) => img.variant === 'MAIN') ?? allImages[0];

  // displayGroupRanks = the headline "Best Sellers Rank" in the top-level category;
  // classificationRanks = rank in the narrower sub-category.
  const displayRank = salesRanksEntry?.displayGroupRanks?.[0];
  const classificationRank = salesRanksEntry?.classificationRanks?.[0];
  const rankEntry = displayRank ?? classificationRank ?? salesRanksEntry?.ranks?.[0];

  // Listing text (bullets/description) lives under `attributes` when requested.
  // The Listing Optimizer / Keyword Gap features read raw.about_product and
  // raw.product_description (the RapidAPI shape) — provide the same keys here so
  // switching providers doesn't break them.
  const bullets = attrStrings(raw?.attributes?.bullet_point, amazonMpId);
  const description = attrStrings(raw?.attributes?.product_description, amazonMpId)[0] ?? null;
  const photos = [mainImage, ...allImages.filter((i) => i !== mainImage)].filter(Boolean).map((i: any) => i.link);

  const parentAsin: string | null = relationshipsEntry?.relationships?.[0]?.parentAsins?.[0] ?? null;

  return {
    asin,
    marketplaceId,
    parentAsin,
    title: summary?.itemName ?? attrStrings(raw?.attributes?.item_name, amazonMpId)[0] ?? null,
    brand: summary?.brand ?? null,
    manufacturer: summary?.manufacturer ?? null,
    productGroup: summary?.productGroup ?? null,
    category: displayRank?.title ?? summary?.websiteDisplayGroupName ?? null,
    subcategory: classificationRank?.title ?? null,
    productType: productTypeEntry?.productType ?? summary?.productType ?? null,
    imageUrl: mainImage?.link ?? null,
    rating: null,
    reviewCount: null,
    currentPrice: null,
    currentBuyBox: null,
    currentSalesRank: typeof rankEntry?.rank === 'number' ? rankEntry.rank : null,
    currency,
    availability: null,
    isAmazonSelling: false, // not derivable from Catalog Items
    raw: {
      ...raw,
      about_product: bullets,
      product_description: description,
      product_photos: photos,
    },
  };
}

function safeCurrency(marketplaceId: string): string {
  try {
    return getMarketplace(marketplaceId).currency;
  } catch {
    return 'GBP';
  }
}

export type BuyBoxStatus = 'WON' | 'LOST' | 'NO_BUY_BOX' | 'UNKNOWN';

/** Price fields distilled from a Product Pricing 2022-05-01 getCompetitiveSummary response. */
export interface CompetitiveSummaryDigest {
  buyBoxPrice: number | null;
  buyBoxSellerId: string | null;
  lowestNewPrice: number | null;
  currency: string | null;
  offerSellerCount: number;
  /** WON/LOST need SPAPI_SELLER_ID; UNKNOWN means we couldn't tell (no seller ID configured). */
  buyBoxStatus: BuyBoxStatus;
  /** Our own current listing price for this ASIN, if we have an offer that was found. */
  ourPrice: number | null;
  /** true/false when we know Amazon's seller ID for this marketplace; null otherwise. */
  amazonHasOffer: boolean | null;
}

/**
 * Reads one getCompetitiveSummary response body ({ asin, featuredBuyingOptions,
 * lowestPricedOffers, ... }). Deliberately defensive: anything missing yields
 * null rather than a guess. `ourSellerId` (your merchant ID) is what lets us say
 * whether the featured offer is yours.
 */
export function digestCompetitiveSummary(body: any, ourSellerId?: string, amazonSellerId?: string): CompetitiveSummaryDigest {
  const num = (v: unknown): number | null => {
    const n = typeof v === 'string' ? parseFloat(v) : (v as number);
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  };
  const me = ourSellerId?.trim().toUpperCase();
  const isMe = (id: unknown) => !!me && typeof id === 'string' && id.trim().toUpperCase() === me;

  // Featured offer ("Buy Box") — first NEW buying option, first segment.
  const options: any[] = Array.isArray(body?.featuredBuyingOptions) ? body.featuredBuyingOptions : [];
  const newOption = options.find((o) => String(o?.buyingOptionType ?? '').toUpperCase() === 'NEW') ?? options[0];
  const featured = newOption?.segmentedFeaturedOffers?.[0];
  const buyBoxPrice = num(featured?.listingPrice?.amount);
  const buyBoxSellerId: string | null = featured?.sellerId ?? null;

  // Lowest-priced New consumer offers.
  const groups: any[] = Array.isArray(body?.lowestPricedOffers) ? body.lowestPricedOffers : [];
  const offers: any[] = groups.flatMap((g) => (Array.isArray(g?.offers) ? g.offers : []));
  const prices = offers.map((o) => num(o?.listingPrice?.amount)).filter((p): p is number => p !== null);
  const lowestNewPrice = prices.length > 0 ? Math.min(...prices) : null;

  const currency: string | null =
    featured?.listingPrice?.currencyCode ?? offers.find((o) => o?.listingPrice?.currencyCode)?.listingPrice?.currencyCode ?? null;

  const sellerIds = new Set(offers.map((o) => o?.sellerId).filter(Boolean));

  let buyBoxStatus: BuyBoxStatus;
  if (!featured) buyBoxStatus = 'NO_BUY_BOX';
  else if (!me) buyBoxStatus = 'UNKNOWN';
  else buyBoxStatus = isMe(buyBoxSellerId) ? 'WON' : 'LOST';

  // Our price: the Buy Box price if we hold it, else our offer among the lowest-priced list.
  let ourPrice: number | null = null;
  if (buyBoxStatus === 'WON') ourPrice = buyBoxPrice;
  else if (me) ourPrice = num(offers.find((o) => isMe(o?.sellerId))?.listingPrice?.amount);

  const amz = amazonSellerId?.toUpperCase();
  const amazonHasOffer = amz
    ? [buyBoxSellerId, ...sellerIds].some((id) => typeof id === 'string' && id.toUpperCase() === amz)
    : null;

  return { buyBoxPrice, buyBoxSellerId, lowestNewPrice, currency, offerSellerCount: sellerIds.size, buyBoxStatus, ourPrice, amazonHasOffer };
}

/** Pulls our own price per ASIN out of a Product Pricing v0 getPricing response (ASIN mode). */
export function parseOwnPrices(raw: any): Map<string, number> {
  const out = new Map<string, number>();
  const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.payload) ? raw.payload : [];
  for (const entry of list) {
    if (entry?.status && entry.status !== 'Success') continue;
    const asin = entry?.ASIN ?? entry?.Product?.Identifiers?.MarketplaceASIN?.ASIN;
    const offers: any[] = entry?.Product?.Offers ?? [];
    const prices = offers
      .filter((o) => !o?.ItemCondition || String(o.ItemCondition).toLowerCase() === 'new')
      .map((o) => o?.BuyingPrice?.ListingPrice?.Amount)
      .filter((n): n is number => typeof n === 'number');
    if (asin && prices.length > 0) out.set(String(asin).toUpperCase(), Math.min(...prices));
  }
  return out;
}

/** Layers pricing onto a catalog-derived Product (returns a new object). */
export function applyCompetitiveSummary(product: Product, digest: CompetitiveSummaryDigest | null): Product {
  if (!digest) return product;
  const price = digest.buyBoxPrice ?? digest.lowestNewPrice;
  return {
    ...product,
    currentPrice: price,
    currentBuyBox: digest.buyBoxPrice,
    currency: digest.currency ?? product.currency,
    raw: { ...(product.raw as object), competitive_summary_digest: digest },
  };
}

/**
 * Converts an SP-API Product Pricing v0 getItemOffers response into internal
 * Offer models. Built from Amazon's documented schema — NOT yet verified
 * against a live response.
 */
export function normalizeSpApiPricing(raw: any): Offer[] {
  const offers = raw?.payload?.Offers ?? raw?.Offers ?? [];
  return offers.map((o: any, i: number) => ({
    sellerId: o.SellerId ?? `unknown-${i}`,
    sellerName: null, // Product Pricing API returns SellerId, not a display name
    price: o.ListingPrice?.Amount ?? 0,
    shipping: o.Shipping?.Amount ?? 0,
    totalPrice: (o.ListingPrice?.Amount ?? 0) + (o.Shipping?.Amount ?? 0),
    currency: o.ListingPrice?.CurrencyCode ?? 'GBP',
    condition: o.SubCondition ?? 'New',
    isFba: o.IsFulfilledByAmazon ?? false,
    isPrime: o.PrimeInformation?.IsPrime ?? false,
    isAmazon: o.SellerId === 'AMAZON' || o.IsAmazon === true,
    buyBox: o.IsBuyBoxWinner ?? false,
    stock: null,
    offerPosition: i + 1,
  }));
}


/** Parses a Product Fees v0 getMyFeesEstimates (batch) response. Accepts a bare array or { payload: [...] }. */
export function parseFeesEstimates(raw: any): Map<string, import('./provider.interface').FeeEstimate> {
  const out = new Map<string, import('./provider.interface').FeeEstimate>();
  const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.payload) ? raw.payload : [];
  for (const e of list) {
    const asin: string | undefined = e?.FeesEstimateIdentifier?.IdValue ?? e?.FeesEstimateResult?.FeesEstimateIdentifier?.IdValue;
    if (!asin) continue;
    const est = e?.FeesEstimate ?? e?.FeesEstimateResult?.FeesEstimate;
    const total = est?.TotalFeesEstimate?.Amount;
    const details: any[] = Array.isArray(est?.FeeDetailList) ? est.FeeDetailList : [];
    const referral = details.find((d) => d?.FeeType === 'ReferralFee')?.FeeAmount?.Amount;
    const status = e?.Status ?? e?.FeesEstimateResult?.Status;
    const ok = typeof total === 'number' && (!status || status === 'Success');
    out.set(asin.toUpperCase(), {
      asin: asin.toUpperCase(),
      totalFees: ok ? total : null,
      referralFee: ok && typeof referral === 'number' ? referral : null,
      error: ok ? null : e?.Error?.Message ?? e?.FeesEstimateResult?.Error?.Message ?? 'Fee estimate not available for this ASIN',
    });
  }
  return out;
}
