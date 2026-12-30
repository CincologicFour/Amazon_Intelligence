/**
 * TS port of the desktop tool's match_checks.py: sanity checks that make the
 * ASIN match trustworthy rather than just "a result came back" — description
 * similarity, pack-size agreement, and a last-resort weight estimate from
 * your own text when Amazon has none on file.
 */
import { parsePackQuantity } from './pack-volume-parser';

const STOPWORDS = new Set(['pack', 'twin', 'and', 'the', 'with', 'for', 'ltd', 'new', 'spf']);
const compact = (text: string) => (text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Fraction (0..1) of meaningful words in OUR description that also appear in the matched Amazon title/brand. */
export function descriptionSimilarity(description: string, title: string | null, brand: string | null = null): number {
  const haystack = compact(`${title ?? ''} ${brand ?? ''}`);
  const tokens = (description ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
  if (tokens.length === 0 || !haystack) return 0;
  const hits = tokens.filter((t) => haystack.includes(t)).length;
  return hits / tokens.length;
}

export const LOW_SIMILARITY = 0.5;

export interface PackResolution {
  /** The pack quantity to actually use for pricing — Amazon's title wins when it states one. */
  resolvedPack: number;
  /** true when we're using a number we read from your sheet with no Amazon confirmation. */
  fromOurDescriptionOnly: boolean;
  /** Only set when there's something worth telling the person about (a real conflict, or a value we had to fill in). */
  note: string | null;
}

/**
 * Decides which pack quantity to price with. Amazon's own title describes the SPECIFIC listing
 * you'd be matching against, so when it states a pack size we use that — even if your sheet said
 * something different, or said nothing at all — rather than silently pricing at the wrong quantity.
 */
export function checkPack(ourPack: number, ourPackStated: boolean, title: string | null): PackResolution {
  const theirs = title ? parsePackQuantity(title) : { matchedPattern: null, quantity: 1 };
  const titlePack = theirs.matchedPattern ? theirs.quantity : null;

  if (titlePack === null) {
    // Amazon's title says nothing about pack size — fall back to your sheet (or the default of 1).
    return { resolvedPack: ourPack, fromOurDescriptionOnly: true, note: null };
  }
  if (!ourPackStated) {
    // Your sheet didn't say — not a mismatch, just filling in a gap from the live listing.
    return {
      resolvedPack: titlePack,
      fromOurDescriptionOnly: false,
      note: titlePack > 1 ? `Pack size wasn't in your sheet — using the ${titlePack}-pack shown on the Amazon listing` : null,
    };
  }
  if (titlePack === ourPack) {
    return { resolvedPack: titlePack, fromOurDescriptionOnly: false, note: null };
  }
  return {
    resolvedPack: titlePack,
    fromOurDescriptionOnly: false,
    note: `Pack mismatch: your sheet suggests ${ourPack}, Amazon lists this as a ${titlePack}-pack — priced as ${titlePack}`,
  };
}

const SIZE_RE = /(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|grams?|ml|cl|l|ltr|litres?|liters?)\b/i;
const TO_GRAMS: Record<string, number> = { kg: 1000, kgs: 1000, g: 1, gm: 1, gram: 1, grams: 1, ml: 1, cl: 10, l: 1000, ltr: 1000, litre: 1000, litres: 1000, liter: 1000, liters: 1000 };
const PACKAGING_ALLOWANCE = 1.1;
// Weight boundaries where the calculator's postage price changes — an estimate too close to one
// of these is untrustworthy, since a small parsing error would flip the postage band.
const BAND_EDGES_G = [2000, 3000, 5000, 7000, 8000, 13000, 14000, 18000, 22000];

export function estimateIsSafe(grams: number, tolerance = 0.15): boolean {
  return BAND_EDGES_G.every((e) => Math.abs(grams - e) / e > tolerance);
}

/** Rough shipping weight from the size in a description ('250ml' -> ~275g). Only used as a last resort. */
export function estimateWeightG(description: string | null | undefined, packQty = 1): number | null {
  const m = (description ?? '').match(SIZE_RE);
  if (!m) return null;
  const grams = parseFloat(m[1]) * (TO_GRAMS[m[2].toLowerCase()] ?? 0);
  if (grams <= 0) return null;
  return Math.round(grams * Math.max(packQty, 1) * PACKAGING_ALLOWANCE);
}

/** Estimates an ASIN's own shipping weight from ITS title, e.g. barcode-matched listings with no Amazon weight. */
export function estimateWeightFromTitle(title: string | null | undefined): number | null {
  if (!title) return null;
  const pack = parsePackQuantity(title);
  const qty = pack.matchedPattern ? pack.quantity : 1;
  return estimateWeightG(title, qty);
}