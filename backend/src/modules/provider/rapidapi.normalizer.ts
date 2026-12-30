import { Offer, Product } from './models';
import { RapidApiOffer, RapidApiProductDetailsResponse } from './rapidapi.types';

/**
 * Converts a RapidAPI "Real-Time Amazon Data" product-details payload into
 * the internal Product model. This provider is current-snapshot only — no
 * price/sales-rank/Buy-Box history exists in its response, so those fields
 * are simply absent from Product (they live in separate history tables that
 * this provider never populates). BSR only comes back as a free-text string
 * (e.g. "#1 in Kitchen & Dining"), so we extract the leading number where
 * possible and leave it null otherwise — never guess.
 */
export function normalizeRapidApiProduct(
  raw: any,
  marketplaceId: string,
  currencyFallback: string,
): Product {
  const price = parsePrice(raw.product_price);
  const info = raw.product_information ?? raw.product_details ?? {};
  const bsr = extractBsr(info['Best Sellers Rank']);
  const categoryPath: { name: string }[] = raw.category_path ?? [];

  return {
    asin: raw.asin,
    marketplaceId,
    parentAsin: raw.parent_asin ?? null,
    title: raw.product_title ?? null,
    brand: info['Brand Name'] ?? extractBrandFromByline(raw.product_byline) ?? null,
    manufacturer: info['Manufacturer'] ?? null,
    productGroup: null,
    category: raw.category?.name ?? extractCategoryFromBsr(info['Best Sellers Rank']),
    subcategory: categoryPath.length >= 2 ? categoryPath[categoryPath.length - 2].name : null,
    productType: null,
    imageUrl: raw.product_photo ?? null,
    rating: raw.product_star_rating ? parseFloat(raw.product_star_rating) : null,
    reviewCount: raw.product_num_ratings ?? null,
    currentPrice: price,
    currentBuyBox: parsePrice(raw.main_buy_box?.price) ?? price,
    currentSalesRank: bsr,
    currency: raw.currency ?? currencyFallback,
    availability: raw.product_availability ?? null,
    isAmazonSelling: raw.main_buy_box?.seller?.toLowerCase() === 'amazon.co.uk' || raw.main_buy_box?.seller?.toLowerCase() === 'amazon',
    raw,
  };
}

function parsePrice(value?: string | null): number | null {
  if (!value) return null;
  const numeric = value.replace(/[^0-9.]/g, '');
  const parsed = parseFloat(numeric);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Converts a single raw offer from /product-offers into the internal Offer
 * model. `buyBoxSellerId` comes from the product's `main_buy_box.seller_id`
 * (fetched separately via /product-details) since individual offers carry
 * no "is this the winner" flag of their own.
 */
export function normalizeRapidApiOffer(
  raw: RapidApiOffer,
  index: number,
  fallbackCurrency: string,
  buyBoxSellerId?: string | null,
): Offer {
  const price = parsePrice(raw.product_price) ?? 0;
  const shipping = raw.delivery_price?.toUpperCase() === 'FREE' ? 0 : parsePrice(raw.delivery_price) ?? 0;
  const isAmazon = raw.seller?.toLowerCase() === 'amazon';
  const sellerId = raw.seller_id ?? (isAmazon ? 'AMAZON' : `unknown-${index}`);

  return {
    sellerId,
    sellerName: raw.seller ?? null,
    price,
    shipping,
    totalPrice: price + shipping,
    currency: raw.currency ?? fallbackCurrency,
    condition: raw.product_condition ?? 'NEW',
    isFba: extractIsAmazonFulfilled(raw.seller_link),
    isPrime: false, // not present in this API's offer payload — never guess true
    isAmazon,
    buyBox: buyBoxSellerId ? sellerId === buyBoxSellerId : index === 0,
    stock: null, // not provided by this API
    offerPosition: index + 1,
  };
}

/** seller_link contains isAmazonFulfilled=0|1 as a query param — the only FBA signal this API gives. */
function extractIsAmazonFulfilled(sellerLink?: string | null): boolean {
  if (!sellerLink) return false;
  try {
    const url = new URL(sellerLink);
    return url.searchParams.get('isAmazonFulfilled') === '1';
  } catch {
    return false;
  }
}

function extractBrandFromByline(byline?: string): string | null {
  // e.g. "Visit the Anker Store" -> "Anker"
  const match = byline?.match(/Visit the (.+?) Store/i);
  return match ? match[1] : null;
}

function extractBsr(bsrText?: string): number | null {
  // Real format seen: "57,261 in Beauty (See Top 100 in Beauty)  1,881 in Shampoos (Beauty)"
  // No leading "#" in this API's output. Take the first rank mentioned —
  // later ones are usually narrower sub-categories.
  const match = bsrText?.match(/^\s*([\d,]+)\s+in\s+/);
  if (!match) return null;
  const parsed = parseInt(match[1].replace(/,/g, ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractCategoryFromBsr(bsrText?: string): string | null {
  const match = bsrText?.match(/^\s*[\d,]+\s+in\s+([^(]+?)(?:\s*\(|\s{2,}|$)/);
  return match ? match[1].trim() : null;
}
