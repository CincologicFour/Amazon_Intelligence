import { BadRequestException } from '@nestjs/common';
import { isValidAsin, normalizeAsin } from '../asin.util';
import { normalizeBarcode } from './sourcing.calc';
import { SourcingInputRow } from './sourcing-sheet';

export type SearchKind = 'ASIN' | 'BARCODE' | 'DESCRIPTION';

/** Standard product ASINs all start "B0"; requiring that stops a 10-letter word ("Toothpaste") being read as an ASIN. */
const PRODUCT_ASIN = /^B0[A-Z0-9]{8}$/i;
const AMAZON_URL = /amazon\.[a-z.]+\/.*\/(?:dp|gp\/product|product)\/[A-Z0-9]{10}/i;

/**
 * Turns whatever was typed into the search bar into one row for the sourcing pipeline:
 *  - an Amazon link or a B0… code  -> that ASIN
 *  - 8–14 digits                   -> a barcode (spaces/hyphens ignored; checksum checked)
 *  - anything else                 -> a product description
 * A number that looks like a barcode but fails the check digit is rejected with a clear message rather than
 * silently searched as text, because a mistyped digit is far more likely than someone searching for that number.
 */
export function buildSearchRow(query: string, cost: number | null): { row: SourcingInputRow; kind: SearchKind } {
  const q = (query ?? '').trim();
  if (!q) throw new BadRequestException('Enter a barcode, ASIN, Amazon link or product description');

  const base = { rowNumber: 1, barcodeRaw: '', barcode: null, asin: null, description: '', cost } as SourcingInputRow;

  const asin = normalizeAsin(q);
  if (isValidAsin(asin) && (AMAZON_URL.test(q) || PRODUCT_ASIN.test(asin))) {
    return { row: { ...base, asin }, kind: 'ASIN' };
  }

  const digits = q.replace(/[\s.-]/g, '');
  if (/^\d{8,14}$/.test(digits)) {
    const barcode = normalizeBarcode(digits);
    if (!barcode) {
      throw new BadRequestException("That looks like a barcode but its check digit doesn't match — double-check the number.");
    }
    return { row: { ...base, barcodeRaw: digits, barcode }, kind: 'BARCODE' };
  }

  return { row: { ...base, description: q }, kind: 'DESCRIPTION' };
}

/** Optional cost from the search form: blank or 0 means "no cost given" (market data only, no price/decision). */
export function parseSearchCost(value: unknown): number | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const n = Number(String(value).replace(/[£\s]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException('"cost" must be a positive number');
  return n > 0 ? n : null;
}
