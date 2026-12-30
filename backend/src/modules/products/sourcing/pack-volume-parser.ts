/**
 * Multipack quantity and liquid-volume extraction from a product's OWN description text —
 * TS port of the desktop tool's pack_parser.py / volume_parser.py. Deliberately does not use
 * Amazon's own multipack attribute: that field is usually only populated for the brand owner,
 * so for resold ASINs it's unreliable. Your own descriptions encode this reliably instead.
 */

export interface PackResult {
  quantity: number;
  confidence: 'high' | 'low';
  matchedPattern: string | null;
}

const WORD_NUMBERS: Record<string, number> = { single: 1, twin: 2, double: 2, triple: 3, treble: 3, quad: 4, quadruple: 4 };

// Ordered by specificity — first match wins.
const PACK_PATTERNS: [RegExp, string][] = [
  [/\b(\d+)\s*[xX]\s*\d/, 'N x N'],
  [/\b(\d+)\s*[xX]\s+(?=[A-Za-z])/, 'N x Word'],
  [/\bpack\s+of\s+(\d+)\b/i, 'Pack of N'],
  [/\b(\d+)\s*-?\s*(?:pack|pk)\b/i, 'N Pack'],
  [/\b(single|twin|double|triple|treble|quad|quadruple)\s+pack\b/i, 'word Pack'],
];

export function parsePackQuantity(description: string | null | undefined): PackResult {
  const text = (description ?? '').trim();
  if (!text) return { quantity: 1, confidence: 'low', matchedPattern: null };

  for (const [pattern, label] of PACK_PATTERNS) {
    const m = text.match(pattern);
    if (!m) continue;
    const raw = m[1];
    const qty = /^\d+$/.test(raw) ? parseInt(raw, 10) : (WORD_NUMBERS[raw.toLowerCase()] ?? 1);
    // Multipacks over 100 in one SKU description are almost always a mis-parse (e.g. a weight
    // number picked up by mistake), so flag those as low-confidence rather than trusting them.
    const confidence = qty > 1 && qty <= 100 ? 'high' : 'low';
    return { quantity: qty, confidence, matchedPattern: label };
  }
  return { quantity: 1, confidence: 'high', matchedPattern: null };
}

export interface VolumeResult {
  unitVolumeL: number | null;
  totalVolumeL: number | null;
  is4LPlus: boolean | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  matchedUnit: string | null;
}

const FOUR_LITRE_THRESHOLD = 4.0;
const UK_FLOZ_TO_L = 0.0284130625;
const GALLON_UK_TO_L = 4.54609;

const VOLUME_PATTERNS: [RegExp, (v: number) => number, VolumeResult['confidence'], string][] = [
  [/(\d+(?:\.\d+)?)\s*(?:ml|millilitres?|milliliters?)\b/i, (v) => v / 1000, 'high', 'ml'],
  [/(\d+(?:\.\d+)?)\s*(?:l|litres?|liters?)\b/i, (v) => v, 'high', 'L'],
  // "oz" is ambiguous between fluid and weight ounces — assumed fluid (UK), flagged low-confidence.
  [/(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz|fluid\s*ounces?|oz)\b/i, (v) => v * UK_FLOZ_TO_L, 'low', 'oz (assumed fl oz, UK)'],
  [/(\d+(?:\.\d+)?)\s*(?:gal|gallons?)\b/i, (v) => v * GALLON_UK_TO_L, 'medium', 'gallon (UK)'],
];

/** `is4LPlus` is based on the SINGLE item's volume, not the pack total (a 6x500ml case is not 4L+). */
export function parseVolume(description: string | null | undefined, packQuantity = 1): VolumeResult {
  const text = (description ?? '').trim();
  if (!text) return { unitVolumeL: null, totalVolumeL: null, is4LPlus: null, confidence: 'none', matchedUnit: null };

  for (const [pattern, toLitres, confidence, label] of VOLUME_PATTERNS) {
    const m = text.match(pattern);
    if (!m) continue;
    const unitL = Math.round(toLitres(parseFloat(m[1])) * 10000) / 10000;
    const totalL = Math.round(unitL * Math.max(packQuantity, 1) * 10000) / 10000;
    return { unitVolumeL: unitL, totalVolumeL: totalL, is4LPlus: unitL >= FOUR_LITRE_THRESHOLD, confidence, matchedUnit: label };
  }
  return { unitVolumeL: null, totalVolumeL: null, is4LPlus: null, confidence: 'none', matchedUnit: null };
}
