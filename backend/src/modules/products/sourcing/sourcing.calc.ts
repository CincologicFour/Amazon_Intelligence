/** Barcode cleanup/validation shared by the sourcing upload. */

export type BarcodeType = 'EAN' | 'UPC' | 'GTIN';

/** GS1 check digit test — the last digit must match the weighted sum of the others. */
export function gs1CheckDigitValid(digits: string): boolean {
  const d = digits.split('').map(Number);
  const check = d.pop()!;
  let sum = 0;
  d.reverse().forEach((n, i) => (sum += n * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * Cleans a barcode from a supplier sheet. Excel often drops leading zeros, so we
 * left-pad until it becomes a valid EAN-8 / UPC-12 / EAN-13 / GTIN-14 (checksum verified).
 * Returns null if nothing valid can be made — we don't spend API calls on bad codes.
 */
export function normalizeBarcode(raw: string): { code: string; type: BarcodeType } | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits || digits.length > 14) return null;
  const typeFor: Record<number, BarcodeType> = { 8: 'EAN', 12: 'UPC', 13: 'EAN', 14: 'GTIN' };
  for (let len = digits.length; len <= 14; len++) {
    const cand = digits.padStart(len, '0');
    if (typeFor[len] && gs1CheckDigitValid(cand)) return { code: cand, type: typeFor[len] };
  }
  return null;
}
