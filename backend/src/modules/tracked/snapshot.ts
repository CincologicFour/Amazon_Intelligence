import { AMAZON_RETAIL_SELLER_ID } from '../provider/spapi-marketplaces';

/** A products-table-shaped row, as returned by ProductsService.lookupMany. */
export interface SnapshotSource {
  current_price: number | null;
  current_buy_box: number | null;
  current_sales_rank: number | null;
  currency: string | null;
  category: string | null;
  raw_provider_data?: any;
}

export interface SnapshotRows {
  price: { product_id: string; timestamp: string; price_type: 'BUY_BOX' | 'NEW'; price: number; shipping: number; currency: string; source: string }[];
  rank: { product_id: string; timestamp: string; category: string | null; sales_rank: number; source: string }[];
  buyBox: { product_id: string; timestamp: string; price: number | null; is_amazon: boolean; we_won: boolean | null; source: string }[];
}

/**
 * Turns one live lookup into the rows saved to the three history tables. Only writes a row for
 * something we actually have — a missing rank or price is skipped, never saved as zero, because
 * a fake 0 would show up as a cliff on a chart.
 */
export function buildSnapshotRows(productId: string, row: SnapshotSource, marketplaceId: string, now: Date, source: string): SnapshotRows {
  const timestamp = now.toISOString();
  const currency = row.currency ?? 'GBP';
  const digest = row.raw_provider_data?.competitive_summary_digest;
  const out: SnapshotRows = { price: [], rank: [], buyBox: [] };

  if (row.current_buy_box != null) {
    out.price.push({ product_id: productId, timestamp, price_type: 'BUY_BOX', price: row.current_buy_box, shipping: 0, currency, source });
  }
  const lowestNew = digest?.lowestNewPrice ?? (digest ? null : row.current_price);
  if (lowestNew != null) {
    out.price.push({ product_id: productId, timestamp, price_type: 'NEW', price: lowestNew, shipping: 0, currency, source });
  }

  if (row.current_sales_rank != null) {
    out.rank.push({ product_id: productId, timestamp, category: row.category ?? null, sales_rank: row.current_sales_rank, source });
  }

  if (digest) {
    const status: string | undefined = digest.buyBoxStatus;
    const amazonId = AMAZON_RETAIL_SELLER_ID[marketplaceId.toUpperCase()];
    out.buyBox.push({
      product_id: productId,
      timestamp,
      price: digest.buyBoxPrice ?? null,
      is_amazon: !!amazonId && digest.buyBoxSellerId === amazonId,
      we_won: status === 'WON' ? true : status === 'LOST' || status === 'NO_BUY_BOX' ? false : null,
      source,
    });
  }
  return out;
}

/** The status to show in the watchlist: WON / LOST / NO_BUY_BOX / UNKNOWN. */
export function statusFromRow(row: SnapshotSource): string {
  return row.raw_provider_data?.competitive_summary_digest?.buyBoxStatus ?? 'UNKNOWN';
}

/** Our own offer's price on this ASIN, or null if we have none / can't tell (no seller ID configured). */
export function ourPriceFromRow(row: SnapshotSource): number | null {
  const v = row.raw_provider_data?.competitive_summary_digest?.ourPrice;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Who holds the Buy Box (seller id), or null if nobody / unknown. */
export function buyBoxSellerFromRow(row: SnapshotSource): string | null {
  const v = row.raw_provider_data?.competitive_summary_digest?.buyBoxSellerId;
  return typeof v === 'string' && v ? v : null;
}

/** The lowest new-condition offer price across all sellers, or null. */
export function lowestNewPriceFromRow(row: SnapshotSource): number | null {
  const v = row.raw_provider_data?.competitive_summary_digest?.lowestNewPrice;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
