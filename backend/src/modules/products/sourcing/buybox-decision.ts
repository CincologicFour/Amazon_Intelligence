/**
 * TS port of the desktop tool's buybox_decision.py: how close our calculated
 * Amazon price is to the live Buy Box price, then a final BUY call that also
 * requires a healthy sales rank. Same GBP 1 gap threshold and wording as the
 * tool you're already using, so the two stay consistent.
 */

export type WinStatus = 'WIN' | 'CHECK' | 'NO' | 'UNKNOWN';
export type BuyStatus = 'BUY' | 'REVIEW' | "DON'T BUY";

const GAP_THRESHOLD = 1.0;

/**
 * Simplified from the desktop tool: that version also weighs fulfilment method, delivery
 * speed and seller feedback (a POSSIBLE tier) when the price gap is small, using per-offer
 * signals from getItemOffers. This tool doesn't fetch those per-competitor signals, so a
 * near-miss price always needs a manual look (CHECK) rather than a heuristic pass.
 */
export function decideWin(ourPrice: number | null, buyBoxPrice: number | null): { status: WinStatus; reason: string } {
  if (ourPrice === null) return { status: 'UNKNOWN', reason: 'No calculated price (missing cost or weight)' };
  if (buyBoxPrice === null) return { status: 'UNKNOWN', reason: 'No Buy Box price on this ASIN' };
  if (ourPrice <= buyBoxPrice) return { status: 'WIN', reason: `Our price £${ourPrice.toFixed(2)} ≤ Buy Box £${buyBoxPrice.toFixed(2)}` };
  const gap = Math.round((ourPrice - buyBoxPrice) * 100) / 100;
  if (gap > GAP_THRESHOLD) return { status: 'NO', reason: `£${gap.toFixed(2)} above Buy Box (limit £${GAP_THRESHOLD.toFixed(2)})` };
  return { status: 'CHECK', reason: `Only £${gap.toFixed(2)} above Buy Box — close enough to be worth a manual look` };
}

export const DEFAULT_MAX_SALES_RANK = 90000;

/** Final call: BUY only if we'd win the Buy Box AND the sales rank is under the limit. Skips
 * straight to DON'T BUY, ahead of everything else, when you're already listed on this ASIN. */
export function decideBuy(
  win: WinStatus,
  salesRank: number | null,
  maxRank: number = DEFAULT_MAX_SALES_RANK,
  cautions: string[] = [],
  alreadyListed = false,
): { status: BuyStatus; reason: string } {
  if (alreadyListed) return { status: "DON'T BUY", reason: 'Already listed on Amazon — skip to avoid buying duplicate stock' };
  if (win === 'UNKNOWN') return { status: 'REVIEW', reason: 'Incomplete data (no calculated price or Buy Box price)' };

  const rankOk = salesRank !== null && salesRank < maxRank;
  const fmt = (n: number) => n.toLocaleString('en-GB');

  let decision: { status: BuyStatus; reason: string };
  if (win === 'WIN') {
    if (salesRank === null) decision = { status: 'REVIEW', reason: 'Wins Buy Box but Amazon gave no sales rank' };
    else if (rankOk) decision = { status: 'BUY', reason: `Wins Buy Box and sales rank ${fmt(salesRank)} < ${fmt(maxRank)}` };
    else decision = { status: "DON'T BUY", reason: `Wins Buy Box but sales rank ${fmt(salesRank)} is not under ${fmt(maxRank)}` };
  } else if (win === 'CHECK') {
    decision = rankOk
      ? { status: 'REVIEW', reason: `Not a confirmed Buy Box win but rank ${fmt(salesRank!)} is good` }
      : { status: "DON'T BUY", reason: `Not a confirmed Buy Box win and rank is missing or not under ${fmt(maxRank)}` };
  } else {
    decision = { status: "DON'T BUY", reason: 'Price is not competitive for the Buy Box' };
  }

  if (decision.status === 'BUY' && cautions.length > 0) {
    return { status: 'REVIEW', reason: `Would be BUY, but check first: ${cautions.join('; ')}` };
  }
  return decision;
}