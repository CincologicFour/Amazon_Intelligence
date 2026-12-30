/**
 * Picks the shipping weight to use for the pricing calculator, in the same
 * fallback order as the desktop tool: Amazon's item weight, then its package
 * weight, then an estimate from your own description text, then an estimate
 * from Amazon's own title (the title describes the specific listing you're
 * pricing against, so it's used regardless of how the row was matched — a
 * caution is added by the caller when the match itself is less certain).
 * As a last resort, when an ASIN was matched but no weight could be found
 * anywhere, a 0.5kg default is used so pricing can still proceed — this is
 * clearly flagged (source, uncertain, and a "(default)" marker on the sheet)
 * rather than silently guessed.
 */
import { estimateIsSafe, estimateWeightFromTitle, estimateWeightG } from './match-checks';

export const DEFAULT_WEIGHT_G = 500;

const UNIT_TO_KG: Record<string, number> = {
  kilograms: 1, kilogram: 1, kg: 1,
  grams: 0.001, gram: 0.001, g: 0.001,
  pounds: 0.453592, pound: 0.453592, lb: 0.453592, lbs: 0.453592,
  ounces: 0.0283495, ounce: 0.0283495, oz: 0.0283495,
};

/** Amazon's own weight is untrustworthy below 10g for a physical retail product — treat as missing. */
const MIN_PLAUSIBLE_KG = 0.01;

function readAmazonWeightKg(attrs: any, key: string): number | null {
  const entries: any[] = Array.isArray(attrs?.[key]) ? attrs[key] : [];
  for (const e of entries) {
    const unit = String(e?.unit ?? '').toLowerCase();
    const factor = UNIT_TO_KG[unit];
    const value = typeof e?.value === 'number' ? e.value : parseFloat(e?.value);
    if (factor && Number.isFinite(value) && value > 0) {
      const kg = value * factor;
      if (kg >= MIN_PLAUSIBLE_KG) return kg;
    }
  }
  return null;
}

export type WeightSource =
  | 'Amazon item weight'
  | 'Amazon package weight'
  | 'Estimated from your description'
  | "Estimated from Amazon's title"
  | 'Default (weight not found)'
  | null;

export interface WeightResult {
  grams: number;
  source: WeightSource;
  /** true when the estimate sits close to a postage-band edge and is worth a manual check. */
  uncertain: boolean;
  /** true only for the 0.5kg last-resort default — never a real or estimated value. */
  isDefault: boolean;
}

export function resolveWeight(
  attributes: any,
  ourDescription: string | null | undefined,
  amazonTitle: string | null | undefined,
  packQty: number,
): WeightResult {
  const itemKg = readAmazonWeightKg(attributes, 'item_weight');
  if (itemKg !== null) return { grams: Math.round(itemKg * 1000), source: 'Amazon item weight', uncertain: false, isDefault: false };

  const packageKg = readAmazonWeightKg(attributes, 'item_package_weight');
  if (packageKg !== null) return { grams: Math.round(packageKg * 1000), source: 'Amazon package weight', uncertain: false, isDefault: false };

  const fromDesc = estimateWeightG(ourDescription, packQty);
  if (fromDesc !== null) return { grams: fromDesc, source: 'Estimated from your description', uncertain: !estimateIsSafe(fromDesc), isDefault: false };

  const fromTitle = estimateWeightFromTitle(amazonTitle);
  if (fromTitle !== null) return { grams: fromTitle, source: "Estimated from Amazon's title", uncertain: !estimateIsSafe(fromTitle), isDefault: false };

  return { grams: DEFAULT_WEIGHT_G, source: 'Default (weight not found)', uncertain: true, isDefault: true };
}