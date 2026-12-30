/**
 * Multi-channel pricing calculator — TypeScript port of the desktop tool's
 * calc_engine.py (itself a port of your PHP calculator). Goal-seeks the
 * selling price on each channel that hits your required margin, given a
 * packed cost and shipping weight, so it can be compared against Amazon's
 * live Buy Box price.
 *
 * Every formula below can be overridden per channel via ChannelSettings so
 * you don't have to touch code to change a margin table or postage rate —
 * see channel-pricing.types.ts and the /api/pricing-settings endpoints.
 */
import { Channel, ChannelSettings, GlobalPricingSettings, MarginBracket, PostageBracket, PricingSettings } from './channel-pricing.types';

export class GoalSeekError extends Error {}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function requiredMargin(packedPrice: number, brackets: MarginBracket[]): number {
  for (const { upTo, marginPct } of brackets) if (packedPrice <= upTo) return marginPct;
  return brackets.length ? brackets[brackets.length - 1].marginPct : 20;
}

/**
 * Looks up postage in your own editable table (Min/Max Weight, Postage, Is Prime, Large Letter).
 * Amazon filters rows by the Prime toggle; every other channel ignores the Prime column entirely
 * (it only means something for Amazon FBA). Weight beyond the table's top band repeats that band's
 * rate per full multiple of its range — the same "next slab" idea as the built-in tables.
 * Returns null when the table has no row that could ever apply, so the caller can fall back.
 */
function customPostage(weight: number, table: PostageBracket[], channel: Channel, wantLL: boolean, wantPrime: boolean): number | null {
  const primeFilter = channel === 'amazon' ? wantPrime : undefined;
  const rows = table.filter((r) => primeFilter === undefined || r.isPrime === primeFilter);
  if (rows.length === 0) return null;

  if (wantLL) {
    const ll = rows.find((r) => r.isLL);
    if (ll) return ll.postage;
  }

  const weightRows = rows.filter((r) => !r.isLL).sort((a, b) => a.minWeightG - b.minWeightG);
  if (weightRows.length === 0) return null;
  for (const r of weightRows) if (weight > r.minWeightG && weight <= r.maxWeightG) return r.postage;

  const top = weightRows[weightRows.length - 1];
  if (weight > top.maxWeightG && top.maxWeightG > 0) {
    return Math.ceil(weight / top.maxWeightG) * top.postage;
  }
  return top.postage; // weight <= the table's lowest band's minimum (e.g. 0) — use the smallest band
}

/** Royal Mail-style weight bracket lookup with the ">22kg = repeat the top bracket" rule from the original tool. */
function bracketPostage(weight: number, brackets: [number, number, number][]): number {
  // brackets: [lowExclusive, highInclusive, price]
  for (const [lo, hi, price] of brackets) if (weight > lo && weight <= hi) return price;
  if (weight > 22000) {
    const top = brackets.find(([lo, hi]) => hi === 22000);
    if (!top || top[2] <= 0) return 0;
    const [, , topPrice] = top;
    const fullSlabs = Math.floor(weight / 22000);
    const remaining = weight % 22000;
    let total = fullSlabs * topPrice;
    if (remaining > 0) {
      const rem = brackets.find(([lo, hi]) => remaining > lo && remaining <= hi);
      if (rem) total += rem[2];
    }
    return total;
  }
  return 0;
}

export function getPostage(
  weight: number,
  sellingPrice: number,
  channel: Channel,
  settings: ChannelSettings,
  global: GlobalPricingSettings,
  is4LPlus: boolean,
): number {
  if (settings.postageOverride !== null) return settings.postageOverride;

  if (channel !== 'temu' && channel !== 'tiktok') {
    if (is4LPlus && weight <= 14000) return 3.5;
    if (is4LPlus) return 3.5 * Math.ceil(weight / 1000 / 14);
  }

  if (settings.postageBrackets) {
    const fromTable = customPostage(weight, settings.postageBrackets, channel, global.isLL, global.isPrime);
    if (fromTable !== null) return fromTable;
    // Falls through below only if the custom table has no matching row at all.
  }

  // Temu/TikTok's own built-in flat rate, unless overridden/customised above.
  if (channel === 'temu') return 0.4;
  if (channel === 'tiktok') return 0;

  const expensive = sellingPrice > 40;

  if (channel === 'amazon' && global.isPrime) {
    if (global.isLL) return 2.15;
    return bracketPostage(weight, [
      [0, 2000, expensive ? 4.21 : 2.15],
      [2000, 3000, expensive ? 4.21 : 2.15],
      [3000, 5000, expensive ? 4.21 : 2.15],
      [5000, 7000, expensive ? 4.21 : 2.2],
      [7000, 13000, expensive ? 4.21 : 3.7],
      [13000, 18000, expensive ? 5.95 : 5.3],
      [18000, 22000, 5.95],
    ]);
  }

  if (global.isLL) return expensive ? 4.21 : 2.03;

  const price = bracketPostage(weight, [
    [0, 2000, expensive ? 4.21 : 2.05],
    [2000, 3000, expensive ? 4.21 : 2.05],
    [3000, 5000, expensive ? 4.21 : 2.05],
    [5000, 8000, expensive ? 4.21 : 2.08],
    [8000, 13000, expensive ? 4.21 : 3.5],
    [13000, 22000, 5.95],
  ]);
  return price || 7.5; // 7.5 = "default_price" fallback in the original when weight is 0 or negative
}

export interface MarginResult {
  marginPct: number;
  channelFees: number;
  vat: number;
  adFees: number;
  postage: number;
  costPrice: number;
  fixedCost: number;
  profit: number;
}

export function calculateMargin(
  channel: Channel,
  sellingPrice: number,
  packedPrice: number,
  postage: number,
  packagingCost: number,
  category: 'general' | 'diy',
  settings: ChannelSettings,
): MarginResult {
  const net = channel === 'temu' ? sellingPrice : sellingPrice / 1.2;
  let fees = 0;
  let promo = 0;

  if (settings.feeRateOverridePct !== null) {
    fees = sellingPrice * (settings.feeRateOverridePct / 100);
  } else if (channel === 'amazon') {
    const rate = category === 'diy' ? 0.1326 : sellingPrice >= 10 ? 0.153 : 0.0816;
    fees = Math.max(sellingPrice * rate, 0.25);
  } else if (channel === 'ebay') {
    const eb = sellingPrice * 0.114 * 0.9;
    const fixed = (sellingPrice <= 9.99 ? 0.3 : 0.4) + sellingPrice * 0.0035;
    fees = eb + fixed;
    promo = packedPrice >= 2 && packedPrice <= 10 ? sellingPrice * 0.025 : 0;
  } else if (channel === 'bnq' || channel === 'onbuy') {
    fees = sellingPrice * 0.15;
  } else if (channel === 'tiktok') {
    fees = 0.09 * sellingPrice;
  } // temu: 0

  const totalCost = packedPrice + postage + packagingCost + fees + promo;
  const profit = net - totalCost;
  const marginPct = packedPrice ? (profit / packedPrice) * 100 : 0;

  return {
    marginPct,
    channelFees: round2(fees),
    vat: round2(sellingPrice - net),
    adFees: round2(promo),
    postage: round2(postage),
    costPrice: round2(packedPrice),
    fixedCost: round2(packagingCost),
    profit: round2(profit),
  };
}

/** Binary-searches the selling price that makes calculateMargin(...).marginPct hit targetMargin. */
export function goalSeek(
  channel: Channel,
  packedPrice: number,
  weight: number,
  is4LPlus: boolean,
  targetMarginPct: number,
  category: 'general' | 'diy',
  settings: ChannelSettings,
  global: GlobalPricingSettings,
): number {
  const tol = channel === 'amazon' && category === 'general' ? 0.1 : 0.001;
  let lower = 0.001;
  let upper = 1000;
  let guess = 40;
  let first = true;

  for (let i = 0; i < 2000; i++) {
    const postage = getPostage(weight, guess, channel, settings, global, is4LPlus);
    const packagingCost = settings.packagingCost;
    const result = calculateMargin(channel, guess, packedPrice, postage, packagingCost, category, settings);
    const err = result.marginPct - targetMarginPct;
    if (Math.abs(err) < tol) return round2(guess);

    if (!first) {
      if (err > 0) upper = guess;
      else lower = guess;
      guess = (lower + upper) / 2;
    }
    first = false;
  }
  throw new GoalSeekError(`${channel} goal seek failed to converge`);
}

export interface ChannelPriceResult {
  channel: Channel;
  price: number;
  marginPct: number;
  breakdown: Omit<MarginResult, 'marginPct'>;
}

/**
 * Prices one product across every enabled channel. `weight` is in GRAMS
 * (Amazon's Catalog Items API reports weight in kg — multiply by 1000 first).
 */
export function calculateChannelPrices(
  costPrice: number,
  packSize: number,
  weight: number,
  is4LPlus: boolean,
  settings: PricingSettings,
): ChannelPriceResult[] {
  const packedPrice = costPrice * packSize;
  const results: ChannelPriceResult[] = [];

  for (const [channel, cfg] of Object.entries(settings.channels) as [Channel, ChannelSettings][]) {
    if (!cfg.enabled) continue;
    const target = cfg.marginOverridePct ?? requiredMargin(packedPrice, cfg.marginBrackets);
    const price = goalSeek(channel, packedPrice, weight, is4LPlus, target, settings.global.defaultCategory, cfg, settings.global);

    const postage = getPostage(weight, price, channel, cfg, settings.global, is4LPlus);
    const packagingCost = cfg.packagingCost;
    const { marginPct, ...breakdown } = calculateMargin(channel, price, packedPrice, postage, packagingCost, settings.global.defaultCategory, cfg);
    results.push({ channel, price, marginPct: round2(marginPct), breakdown });
  }
  return results;
}
