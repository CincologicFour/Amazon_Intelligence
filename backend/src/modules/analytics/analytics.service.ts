import { Inject, Injectable } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';

/**
 * Offers and Sellers views — both read from tables that ASIN Analyzer's "Offers" tab already
 * populates on every check (see ProductsService.getOffers), so these show real accumulated data
 * from day one, not an empty page waiting on a new pipeline. Global across the account, not
 * per-user — offers/sellers are marketplace facts, not something one user owns (same as the
 * existing RLS policies on these tables already assume).
 */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient) {}

  async getOffers(limit = 100) {
    const { data, error } = await this.supabase
      .from('offers')
      .select('id, price, shipping, total_price, currency, condition, is_fba, is_prime, is_amazon, buy_box, seller_name, last_seen, products(asin, title)')
      .order('last_seen', { ascending: false, nullsFirst: false })
      .limit(limit);
    if (error) throw new Error(`Could not load offers: ${error.message}`);

    return (data ?? []).map((row: any) => ({
      id: row.id,
      asin: row.products?.asin ?? null,
      productTitle: row.products?.title ?? null,
      sellerName: row.seller_name,
      price: row.price,
      shipping: row.shipping,
      totalPrice: row.total_price,
      currency: row.currency,
      condition: row.condition,
      isFba: row.is_fba,
      isPrime: row.is_prime,
      isAmazon: row.is_amazon,
      buyBox: row.buy_box,
      lastSeen: row.last_seen,
    }));
  }

  async getSellers(limit = 100) {
    const { data: sellers, error } = await this.supabase
      .from('sellers')
      .select('id, provider_seller_id, seller_name, rating, rating_count, country, is_amazon, first_seen, last_seen')
      .order('last_seen', { ascending: false, nullsFirst: false })
      .limit(limit);
    if (error) throw new Error(`Could not load sellers: ${error.message}`);
    if (!sellers || sellers.length === 0) return [];

    // One extra query for offer counts per seller, rather than N+1 — fine at this scale (<=100 sellers/page).
    const { data: offerCounts } = await this.supabase.from('offers').select('seller_id').in('seller_id', sellers.map((s) => s.id));
    const countBySeller = new Map<string, number>();
    for (const row of offerCounts ?? []) {
      if (row.seller_id) countBySeller.set(row.seller_id, (countBySeller.get(row.seller_id) ?? 0) + 1);
    }

    return sellers.map((s) => ({
      id: s.id,
      sellerId: s.provider_seller_id,
      sellerName: s.seller_name,
      rating: s.rating,
      ratingCount: s.rating_count,
      country: s.country,
      isAmazon: s.is_amazon,
      firstSeen: s.first_seen,
      lastSeen: s.last_seen,
      offerCount: countBySeller.get(s.id) ?? 0,
    }));
  }
}