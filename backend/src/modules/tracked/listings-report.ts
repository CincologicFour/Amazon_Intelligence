import { isValidAsin, normalizeAsin } from '../products/asin.util';

/** One of your Amazon listings, as read from the "all listings" report. */
export interface ListingRow {
  asin: string;
  sku: string | null;
  title: string | null;
  price: number | null;
  quantity: number | null;
  /** null when the report had no status column — treated as active. */
  status: 'ACTIVE' | 'INACTIVE' | 'INCOMPLETE' | null;
  fulfillment: 'FBA' | 'FBM' | null;
}

export interface ParsedListings {
  listings: ListingRow[];
  /** Rows with no usable ASIN (drafts without one, blank lines…). */
  invalidRows: number;
  /** Extra SKUs for an ASIN we already have (same product listed twice) — only one is kept. */
  duplicateSkus: number;
}

const norm = (h: string) => h.trim().toLowerCase().replace(/_/g, '-');

function column(headers: string[], ...names: string[]): number {
  for (const n of names) {
    const i = headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

function parseNumber(v: string | undefined): number | null {
  if (!v) return null;
  const t = v.trim();
  if (!t) return null;
  // UK reports use "12.99"; some regions use "12,99"
  const n = Number(t.includes('.') ? t.replace(/,/g, '') : t.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function parseStatus(v: string | undefined): ListingRow['status'] {
  const s = (v ?? '').trim().toUpperCase();
  return s === 'ACTIVE' || s === 'INACTIVE' || s === 'INCOMPLETE' ? s : null;
}

function parseFulfillment(v: string | undefined): ListingRow['fulfillment'] {
  const s = (v ?? '').trim().toUpperCase();
  if (!s) return null;
  if (s === 'DEFAULT') return 'FBM';
  return s.startsWith('AMAZON') ? 'FBA' : null;
}

/**
 * Reads Amazon's tab-separated "all listings" report (GET_MERCHANT_LISTINGS_ALL_DATA). Columns are found by
 * name, not position, because Amazon adds and reorders them. Where the same ASIN appears more than once
 * (two SKUs), the active one with the most stock is kept.
 */
export function parseMerchantListings(text: string): ParsedListings {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { listings: [], invalidRows: 0, duplicateSkus: 0 };

  const headers = lines[0].split('\t').map(norm);
  const iAsin = column(headers, 'asin1', 'asin');
  const iSku = column(headers, 'seller-sku', 'sku');
  if (iAsin < 0 || iSku < 0) {
    throw new Error(`The listings report did not have the columns we expected (seller-sku, asin1). It had: ${headers.slice(0, 12).join(', ')}`);
  }
  const iTitle = column(headers, 'item-name');
  const iPrice = column(headers, 'price');
  const iQty = column(headers, 'quantity');
  const iStatus = column(headers, 'status');
  const iFulfil = column(headers, 'fulfillment-channel');

  const best = new Map<string, ListingRow>();
  let invalidRows = 0;
  let duplicateSkus = 0;

  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    const asin = normalizeAsin(cells[iAsin] ?? '');
    if (!isValidAsin(asin)) {
      invalidRows++;
      continue;
    }
    const qtyRaw = iQty >= 0 ? parseNumber(cells[iQty]) : null;
    const row: ListingRow = {
      asin,
      sku: (cells[iSku] ?? '').trim() || null,
      title: iTitle >= 0 ? (cells[iTitle] ?? '').trim() || null : null,
      price: iPrice >= 0 ? parseNumber(cells[iPrice]) : null,
      quantity: qtyRaw === null ? null : Math.round(qtyRaw),
      status: iStatus >= 0 ? parseStatus(cells[iStatus]) : null,
      fulfillment: iFulfil >= 0 ? parseFulfillment(cells[iFulfil]) : null,
    };
    const existing = best.get(asin);
    if (!existing) {
      best.set(asin, row);
      continue;
    }
    duplicateSkus++;
    if (better(row, existing)) best.set(asin, row);
  }
  return { listings: [...best.values()], invalidRows, duplicateSkus };
}

/** Prefer an active listing, then the one with more stock. */
function better(a: ListingRow, b: ListingRow): boolean {
  const rank = (l: ListingRow) => (l.status === 'ACTIVE' || l.status === null ? 1 : 0);
  if (rank(a) !== rank(b)) return rank(a) > rank(b);
  return (a.quantity ?? 0) > (b.quantity ?? 0);
}
