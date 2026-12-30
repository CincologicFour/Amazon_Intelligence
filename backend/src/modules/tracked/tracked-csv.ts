/** CSV export of the watchlist. Opens cleanly in Excel (UTF-8 byte-order mark, CRLF line endings). */

export interface CsvRow {
  asin: string;
  title: string | null;
  label: string | null;
  ourPrice: number | null;
  buyBoxPrice: number | null;
  salesRank: number | null;
  status: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  sku: string | null;
  fulfillment: string | null;
  listingStatus: string | null;
  quantity: number | null;
  link: string;
}

const STATUS_TEXT: Record<string, string> = { WON: 'Won', LOST: 'Lost', NO_BUY_BOX: 'No Buy Box', UNKNOWN: 'Unknown' };

/**
 * Quotes a text cell. A cell that starts with = + - @ (or a tab/CR) would be run as a formula when the
 * file is opened in Excel, so those get a leading apostrophe — product titles are copied from Amazon, not typed by you.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const LISTING_TEXT: Record<string, string> = { ACTIVE: 'Active', INACTIVE: 'Inactive', INCOMPLETE: 'Incomplete', REMOVED: 'No longer listed' };

const money = (n: number | null) => (n === null ? '' : n.toFixed(2));

export function buildTrackedCsv(rows: CsvRow[]): string {
  const header = ['ASIN', 'SKU', 'Title', 'Label', 'Our price', 'Buy Box price', 'Our price vs Buy Box', 'Sales rank', 'Buy Box status', 'Fulfilment', 'Listing status', 'Quantity', 'Last checked', 'Last error', 'Added on', 'Amazon link'];
  const lines = [header.map((h) => csvCell(h)).join(',')];

  for (const r of rows) {
    const gap = r.ourPrice !== null && r.buyBoxPrice !== null ? Math.round((r.ourPrice - r.buyBoxPrice) * 100) / 100 : null;
    const status = r.lastCheckedAt ? STATUS_TEXT[r.status ?? ''] ?? 'Unknown' : 'Not checked yet';
    lines.push(
      [
        csvCell(r.asin),
        csvCell(r.sku),
        csvCell(r.title),
        csvCell(r.label),
        csvCell(money(r.ourPrice)),
        csvCell(money(r.buyBoxPrice)),
        csvCell(gap === null ? '' : gap.toFixed(2)),
        csvCell(r.salesRank),
        csvCell(status),
        csvCell(r.fulfillment),
        csvCell(r.listingStatus ? LISTING_TEXT[r.listingStatus] ?? r.listingStatus : ''),
        csvCell(r.quantity),
        csvCell(r.lastCheckedAt ? r.lastCheckedAt.replace('T', ' ').slice(0, 16) : ''),
        csvCell(r.lastError),
        csvCell(r.createdAt.slice(0, 10)),
        csvCell(r.link),
      ].join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
