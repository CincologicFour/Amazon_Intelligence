/**
 * Partial shape of the "Real-Time Amazon Data" (OpenWeb Ninja / letscrape)
 * RapidAPI response, /product-details endpoint. Confirmed against a real
 * response (Aug 2026) — see rapidapi.normalizer.spec.ts. Only fields we
 * actually use are typed; the provider is free-tier and current-snapshot
 * only, so no history fields exist here.
 */
export interface RapidApiProductDetailsResponse {
  status: 'OK' | 'ERROR';
  data?: {
    asin: string;
    product_title?: string;
    product_price?: string; // plain numeric string, e.g. "6.72" — NOT prefixed with currency symbol
    product_original_price?: string | null;
    currency?: string;
    product_star_rating?: string; // e.g. "4.5"
    product_num_ratings?: number;
    product_photo?: string;
    product_url?: string;
    product_byline?: string | null; // frequently null — do not rely on this for brand
    is_prime?: boolean;
    product_availability?: string;
    category?: { id: string; name: string };
    category_path?: { id: string; name: string; link?: string }[];
    main_buy_box?: { price: string; seller: string; seller_id: string };
    product_information?: Record<string, string>; // "Brand Name", "Manufacturer", "Best Sellers Rank" (no "#" prefix), etc.
    product_details?: Record<string, string>; // near-duplicate of product_information in some responses
    product_offers?: RapidApiOffer[]; // present when /product-details includes offers=true; also the shape of /product-offers
  };
  error?: { message: string; code: string };
}

/**
 * Confirmed against a real /product-offers response (Aug 2026). Note:
 * - price fields ARE currency-symbol-prefixed here ("£6.72"), unlike product_price
 *   at the top level of /product-details ("6.72") — the two endpoints are inconsistent.
 * - seller_id is null for Amazon's own offer (identify by seller === "Amazon").
 * - FBA/FBM is not a boolean field; it's encoded in seller_link's isAmazonFulfilled=0|1 query param.
 * - There is no explicit "is this the Buy Box winner" flag on individual offers.
 *   main_buy_box.seller_id (from /product-details) is the only reliable way to know that.
 * - There is no is_prime field per offer.
 */
export interface RapidApiOffer {
  product_price?: string;
  product_original_price?: string | null;
  product_condition?: string;
  ships_from?: string;
  seller?: string;
  seller_id?: string | null;
  seller_link?: string | null;
  seller_star_rating?: string | null;
  seller_star_rating_info?: string | null;
  currency?: string;
  delivery_price?: string;
  delivery_time?: string;
  promo_text?: string;
}
