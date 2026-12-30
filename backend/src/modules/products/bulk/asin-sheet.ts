import ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { isValidAsin, normalizeAsin } from '../asin.util';
import { getMarketplace } from '../../../config/marketplaces.config';

export interface ParsedAsinFile {
  /** Every non-empty cell in the ASIN column, in file order, de-duplicated. */
  entries: { input: string; asin: string; valid: boolean }[];
  duplicatesSkipped: number;
}

/**
 * Reads an .xlsx or .csv of ASINs. Uses the column whose header contains "ASIN"
 * (case-insensitive); if there is no such header, uses the first column. Accepts
 * bare ASINs or pasted Amazon product URLs (same rules as the single lookup).
 */
export async function parseAsinFile(buffer: Buffer, filename: string): Promise<ParsedAsinFile> {
  const wb = new ExcelJS.Workbook();
  if (/\.csv$/i.test(filename)) {
    await wb.csv.read(Readable.from(buffer));
  } else {
    await wb.xlsx.load(buffer as any);
  }
  const ws = wb.worksheets[0];
  if (!ws) return { entries: [], duplicatesSkipped: 0 };

  const text = (row: ExcelJS.Row, col: number) => String(row.getCell(col).text ?? '').trim();

  // Locate the ASIN column from the header row, else default to column 1.
  let col = 1;
  let firstDataRow = 1;
  const header = ws.getRow(1);
  for (let c = 1; c <= Math.max(ws.columnCount, 1); c++) {
    if (/asin/i.test(text(header, c))) {
      col = c;
      firstDataRow = 2;
      break;
    }
  }
  // No "ASIN" header: if row 1's first cell is not itself an ASIN, treat it as a header row.
  if (firstDataRow === 1) {
    const first = text(header, col);
    if (first && !isValidAsin(normalizeAsin(first))) firstDataRow = 2;
  }

  const seen = new Set<string>();
  const entries: ParsedAsinFile['entries'] = [];
  let duplicatesSkipped = 0;
  for (let r = firstDataRow; r <= ws.rowCount; r++) {
    const input = text(ws.getRow(r), col);
    if (!input) continue;
    const asin = normalizeAsin(input);
    if (seen.has(asin)) {
      duplicatesSkipped++;
      continue;
    }
    seen.add(asin);
    entries.push({ input, asin, valid: isValidAsin(asin) });
  }
  return { entries, duplicatesSkipped };
}

export interface ResultRow {
  asin: string;
  input: string;
  status: 'OK' | 'NOT_FOUND' | 'ERROR' | 'INVALID_ASIN';
  source: 'cache' | 'live' | null;
  row: Record<string, any> | null;
  error: string | null;
}

const STATUS_LABEL: Record<ResultRow['status'], string> = {
  OK: 'OK',
  NOT_FOUND: 'Not found',
  ERROR: 'Error',
  INVALID_ASIN: 'Invalid ASIN',
};

/** Builds the downloadable results workbook (Results + Summary sheets). */
export async function buildResultsWorkbook(rows: ResultRow[], marketplaceId: string): Promise<Buffer> {
  const mp = getMarketplace(marketplaceId);
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();

  const ws = wb.addWorksheet('Results', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'ASIN', key: 'asin', width: 14 },
    { header: 'Status', key: 'status', width: 13 },
    { header: 'Title', key: 'title', width: 60 },
    { header: 'Brand', key: 'brand', width: 20 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Sub-category', key: 'subcategory', width: 24 },
    { header: 'Product type', key: 'productType', width: 20 },
    { header: 'Sales rank', key: 'rank', width: 12 },
    { header: 'Price', key: 'price', width: 11 },
    { header: 'Buy Box price', key: 'buyBox', width: 14 },
    { header: 'Winning Buy Box?', key: 'bbStatus', width: 18 },
    { header: 'Buy Box seller ID', key: 'bbSeller', width: 18 },
    { header: 'Our price', key: 'ourPrice', width: 11 },
    { header: 'Our price − Buy Box', key: 'diff', width: 18 },
    { header: 'Currency', key: 'currency', width: 10 },
    { header: 'Rating', key: 'rating', width: 9 },
    { header: 'Reviews', key: 'reviews', width: 10 },
    { header: 'Parent ASIN', key: 'parent', width: 14 },
    { header: 'Amazon link', key: 'link', width: 38 },
    { header: 'Image URL', key: 'image', width: 40 },
    { header: 'Data from', key: 'source', width: 11 },
    { header: 'Note / error', key: 'error', width: 50 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };

  const BB_LABEL = { WON: 'Yes', LOST: 'No', NO_BUY_BOX: 'No Buy Box', UNKNOWN: 'Unknown – set SPAPI_SELLER_ID' } as const;
  for (const r of rows) {
    const p = r.row;
    const d = p?.raw_provider_data?.competitive_summary_digest as
      | { buyBoxStatus?: keyof typeof BB_LABEL; buyBoxSellerId?: string | null; buyBoxPrice?: number | null; ourPrice?: number | null }
      | undefined;
    const bbStatus = d?.buyBoxStatus;
    const diff =
      bbStatus === 'WON' ? 0 : bbStatus === 'LOST' && d?.ourPrice != null && d?.buyBoxPrice != null ? Math.round((d.ourPrice - d.buyBoxPrice) * 100) / 100 : null;
    const excelRow = ws.addRow({
      asin: r.asin || r.input,
      status: STATUS_LABEL[r.status],
      title: p?.title ?? '',
      brand: p?.brand ?? '',
      category: p?.category ?? '',
      subcategory: p?.subcategory ?? '',
      productType: p?.product_type ?? '',
      rank: p?.current_sales_rank ?? null,
      price: p?.current_price ?? null,
      buyBox: p?.current_buy_box ?? null,
      bbStatus: p ? (bbStatus ? BB_LABEL[bbStatus] : 'No pricing data') : '',
      bbSeller: d?.buyBoxSellerId ?? '',
      ourPrice: d?.ourPrice ?? null,
      diff,
      currency: p?.currency ?? '',
      rating: p?.rating ?? null,
      reviews: p?.review_count ?? null,
      parent: p?.parent_asin ?? '',
      link: r.status === 'INVALID_ASIN' ? '' : { text: `https://www.${mp.amazonDomain}/dp/${r.asin}`, hyperlink: `https://www.${mp.amazonDomain}/dp/${r.asin}` },
      image: p?.image_url ?? '',
      source: r.source === 'cache' ? 'Cache' : r.source === 'live' ? 'Amazon' : '',
      error: r.error ?? '',
    });
    const bbCell = excelRow.getCell('bbStatus');
    if (bbStatus === 'WON') bbCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
    else if (bbStatus === 'LOST') bbCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    if (bbStatus === 'LOST' && diff === null) excelRow.getCell('error').value = 'We lost the Buy Box but our own price was not found (not listed by you, or not returned by Amazon).';
    if (r.status !== 'OK') {
      excelRow.getCell('status').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    }
  }
  ws.getColumn('price').numFmt = '#,##0.00';
  ws.getColumn('buyBox').numFmt = '#,##0.00';
  ws.getColumn('ourPrice').numFmt = '#,##0.00';
  ws.getColumn('diff').numFmt = '+#,##0.00;-#,##0.00;0.00';
  ws.getColumn('rank').numFmt = '#,##0';
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

  const count = (s: ResultRow['status']) => rows.filter((r) => r.status === s).length;
  const bbOf = (r: ResultRow) => r.row?.raw_provider_data?.competitive_summary_digest?.buyBoxStatus;
  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ width: 32 }, { width: 22 }];
  sum.addRows([
    ['Marketplace', mp.amazonDomain],
    ['Generated', new Date().toISOString()],
    ['ASINs in file (unique)', rows.length],
    ['Found (OK)', count('OK')],
    ['Not found in catalog', count('NOT_FOUND')],
    ['Errors', count('ERROR')],
    ['Invalid ASIN format', count('INVALID_ASIN')],
    ['Buy Box won', rows.filter((r) => bbOf(r) === 'WON').length],
    ['Buy Box lost', rows.filter((r) => bbOf(r) === 'LOST').length],
    ['No Buy Box on Amazon', rows.filter((r) => bbOf(r) === 'NO_BUY_BOX').length],
    [],
    ['Notes', ''],
    ['Our price − Buy Box', 'Positive = we are dearer than the Buy Box winner (listing price, excl. delivery)'],
    ['Rating / Reviews', 'Not provided by Amazon SP-API (left blank)'],
    ['Price', 'Buy Box price if one exists, otherwise lowest new offer'],
  ]);
  sum.getColumn(1).font = { bold: true };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
