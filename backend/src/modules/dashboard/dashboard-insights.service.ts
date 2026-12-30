import { Inject, Injectable } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';
import { AMAZON_RETAIL_SELLER_ID } from '../provider/spapi-marketplaces';
import { toItem, TrackedItem } from '../tracked/tracked.service';

export const INSIGHT_KEYS = ['above', 'near', 'amazon', 'nobb', 'failed', 'best'] as const;
export type InsightKey = (typeof INSIGHT_KEYS)[number];
export type InsightCounts = Record<InsightKey, number> & { lowest: number };

/** "Near miss": priced above the Buy Box, but by no more than this — the same £1 the Sourcing Check treats as "worth a look". */
export const NEAR_MISS_GAP = 1;
export const TREND_DAYS = [7, 14, 30] as const;

const AMAZON_ID = AMAZON_RETAIL_SELLER_ID.UK;
const COLUMNS =
  'id, asin, marketplace_id, label, title, our_price, buy_box_price, sales_rank, currency, last_status, last_checked_at, last_error, created_at, buy_box_seller_id';

const bestRankFirst = (q: any) => q.order('sales_rank', { ascending: true, nullsFirst: false });

/** What each insight tab selects, and in what order. */
const DEFS: Record<InsightKey, { apply: (q: any) => any; order: (q: any) => any }> = {
  above: { apply: (q) => q.gt('gap', 0), order: (q) => q.order('gap', { ascending: false }) },
  near: { apply: (q) => q.gt('gap', 0).lte('gap', NEAR_MISS_GAP), order: (q) => q.order('gap', { ascending: true }) },
  amazon: { apply: (q) => q.eq('buy_box_seller_id', AMAZON_ID), order: bestRankFirst },
  nobb: { apply: (q) => q.eq('last_status', 'NO_BUY_BOX'), order: bestRankFirst },
  failed: { apply: (q) => q.not('last_error', 'is', null), order: (q) => q.order('last_checked_at', { ascending: false }) },
  best: { apply: (q) => q.eq('last_status', 'WON'), order: bestRankFirst },
};

export type InsightItem = TrackedItem & { buyBoxSellerId: string | null };
export interface TrendPoint { day: string; won: number; lost: number }
export interface Competitor { sellerId: string; asins: number; isAmazon: boolean }

/**
 * The lists and charts behind the dashboard, all computed from what Tracked Products already collects
 * (so they fill in as your ASINs are checked; the trend needs a few days of history to say much).
 */
@Injectable()
export class DashboardInsightsService {
  constructor(@Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient) {}

  private base(userId: string, columns: string, head = false): any {
    const q: any = this.supabase.from('tracked_products');
    return (head ? q.select('id', { count: 'exact', head: true }) : q.select(columns)).eq('user_id', userId);
  }

  private async count(q: any): Promise<number> {
    const { count, error } = await q;
    if (error) throw new Error(`Could not count tracked products: ${error.message}`);
    return count ?? 0;
  }

  async counts(userId: string): Promise<InsightCounts> {
    const entries = await Promise.all(INSIGHT_KEYS.map(async (k) => [k, await this.count(DEFS[k].apply(this.base(userId, '', true)))] as const));
    const lowest = await this.count(this.base(userId, '', true).eq('is_lowest', true));
    return { ...(Object.fromEntries(entries) as Record<InsightKey, number>), lowest };
  }

  async list(userId: string, key: InsightKey, limit = 10): Promise<{ key: InsightKey; count: number; items: InsightItem[] }> {
    const def = DEFS[key];
    const [count, rows] = await Promise.all([
      this.count(def.apply(this.base(userId, '', true))),
      (async () => {
        const { data, error } = await def.order(def.apply(this.base(userId, COLUMNS))).order('id', { ascending: true }).limit(limit);
        if (error) throw new Error(`Could not load tracked products: ${error.message}`);
        return (data ?? []) as any[];
      })(),
    ]);
    return { key, count, items: rows.map((r) => ({ ...toItem(r), buyBoxSellerId: r.buy_box_seller_id ?? null })) };
  }

  /** Buy Box won / lost per day. Only 7, 14 or 30 days are allowed; anything else means 14. */
  async trend(userId: string, days: number): Promise<TrendPoint[]> {
    const wanted = (TREND_DAYS as readonly number[]).includes(days) ? days : 14;
    const { data, error } = await this.supabase.rpc('tracked_buybox_trend', { p_user: userId, p_days: wanted });
    if (error) throw new Error(`Could not load the Buy Box trend: ${error.message}`);
    return ((data ?? []) as { day: string; won: number | string; lost: number | string }[]).map((r) => ({ day: String(r.day).slice(0, 10), won: Number(r.won), lost: Number(r.lost) }));
  }

  /** Sellers holding the Buy Box on ASINs you track but don't hold. Names aren't available from Amazon's API, only ids. */
  async competitors(userId: string, limit = 8): Promise<Competitor[]> {
    const { data, error } = await this.supabase.rpc('tracked_buybox_holders', { p_user: userId, p_limit: limit });
    if (error) throw new Error(`Could not load top competitors: ${error.message}`);
    return ((data ?? []) as { seller_id: string; asins: number | string }[]).map((r) => ({ sellerId: r.seller_id, asins: Number(r.asins), isAmazon: r.seller_id === AMAZON_ID }));
  }
}
