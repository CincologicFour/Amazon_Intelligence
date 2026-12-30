import ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { isValidAsin, normalizeAsin } from '../asin.util';
import { getMarketplace } from '../../../config/marketplaces.config';
import { BarcodeType, normalizeBarcode } from './sourcing.calc';
import { BuyStatus, WinStatus } from './buybox-decision';
import { Channel } from '../../pricing/channel-pricing.types';

export interface SourcingInputRow {
  rowNumber: number;
  barcodeRaw: string;
  barcode: { code: string; type: BarcodeType } | null;
  asin: string | null;
  description: string;
  cost: number | null;
}

export interface ParsedSourcingFile {
  rows: SourcingInputRow[];
  /** Which sheet headers we used, shown back to the user. */
  detected: { barcode?: string; asin?: string; description?: string; cost?: string };
}

type Role = 'barcode' | 'asin' | 'description' | 'cost';

function roleOf(header: string): Role | null {
  const t = header.toLowerCase().trim();
  if (!t) return null;
  if (/\b(rrp|srp|msrp|retail|selling|sell price)\b/.test(t)) return null;
  if (/asin/.test(t)) return 'asin';
  if (/(barcode|bar code|\bean\b|\bupc\b|gtin)/.test(t)) return 'barcode';
  if (/(cost|trade|wholesale|buy|net price|unit price|price)/.test(t)) return 'cost';
  if (/(\bcode\b|\bsku\b|\bref\b|\bid\b)/.test(t)) return null;
  if (/(desc|title|product|name|item)/.test(t)) return 'description';
  return null;
}

function cellString(cell: ExcelJS.Cell): string {
  const v: any = cell.value;
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (v && typeof v === 'object' && 'result' in v) return v.result == null ? '' : String(v.result).trim();
  return String(cell.text ?? '').trim();
}

function cellNumber(cell: ExcelJS.Cell): number | null {
  const v: any = cell.value;
  const raw = typeof v === 'number' ? v : v && typeof v === 'object' && 'result' in v ? v.result : cell.text;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const n = parseFloat(String(raw ?? '').replace(/[^0-9.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Reads a supplier price list (.xlsx/.csv). Column headers are auto-detected:
 *   barcode  -> "Barcode", "EAN", "UPC", "GTIN"
 *   ASIN     -> "ASIN" (optional — used directly if present)
 *   description -> "Description", "Product", "Title", "Name"
 *   cost     -> "Cost", "Cost Price", "Trade Price", "Unit Price", "Price" (RRP columns are ignored)
 */
export async function parseSourcingFile(buffer: Buffer, filename: string): Promise<ParsedSourcingFile> {
  const wb = new ExcelJS.Workbook();
  if (/\.csv$/i.test(filename)) await wb.csv.read(Readable.from(buffer));
  else await wb.xlsx.load(buffer as any);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('The file has no sheets');

  let headerRow = 0;
  const cols: Partial<Record<Role, number>> = {};
  const names: Partial<Record<Role, string>> = {};

  for (let r = 1; r <= Math.min(10, ws.rowCount) && !headerRow; r++) {
    const found: Partial<Record<Role, { col: number; name: string }[]>> = {};
    const row = ws.getRow(r);
    for (let c = 1; c <= ws.columnCount; c++) {
      const name = cellString(row.getCell(c));
      const role = roleOf(name);
      if (role) (found[role] ??= []).push({ col: c, name });
    }
    if (found.cost && (found.barcode || found.asin || found.description)) {
      headerRow = r;
      for (const role of ['barcode', 'asin', 'description', 'cost'] as Role[]) {
        const list = found[role];
        if (!list) continue;
        const pick = role === 'cost' ? list.find((x) => /cost/i.test(x.name)) ?? list[0] : list[0];
        cols[role] = pick.col;
        names[role] = pick.name;
      }
    }
  }
  if (!headerRow) {
    throw new Error(
      'Could not find the columns. The header row needs a cost column (e.g. "Cost Price") and at least one of: Barcode/EAN, Description, ASIN.',
    );
  }

  const rows: SourcingInputRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const barcodeRaw = cols.barcode ? cellString(row.getCell(cols.barcode)) : '';
    const asinRaw = cols.asin ? normalizeAsin(cellString(row.getCell(cols.asin))) : '';
    const description = cols.description ? cellString(row.getCell(cols.description)) : '';
    if (!barcodeRaw && !asinRaw && !description) continue; // blank line
    rows.push({
      rowNumber: r,
      barcodeRaw,
      barcode: barcodeRaw ? normalizeBarcode(barcodeRaw) : null,
      asin: asinRaw && isValidAsin(asinRaw) ? asinRaw : null,
      description,
      cost: cols.cost ? cellNumber(row.getCell(cols.cost)) : null,
    });
  }
  return { rows, detected: names };
}

export interface SourcingResultLine {
  input: SourcingInputRow;
  matchType: 'ASIN' | 'Barcode' | 'Description' | null;
  asin: string | null;
  title: string | null;
  /** 0-100, how much of the supplier description's wording appears in the matched Amazon listing. Null when there's nothing to compare (e.g. an ASIN given directly, no description). */
  matchSimilarityPct: number | null;
  packQty: number | null;
  weightG: number | null;
  /** true only when Weight is the 0.5kg last-resort default, not a real or estimated value. */
  isDefaultWeight: boolean;
  postageCost: number | null; // at our calculated Amazon price
  salesRank: number | null;
  buyBoxPrice: number | null;
  ourPrice: number | null; // Amazon price at our required margin
  gapVsBuyBox: number | null; // ourPrice - buyBoxPrice; negative means we're cheaper
  /** Whether you already have an active offer on this ASIN. 'Unknown' when SPAPI_SELLER_ID isn't set. */
  alreadyListed: 'Yes' | 'No' | 'Unknown';
  /** Needed to recalculate this row if Pack/Weight/Cost is edited afterwards, without re-fetching Amazon. */
  is4LPlus: boolean;
  /** Cautions that don't change when you edit Pack/Weight/Cost (match confidence, duplicate ASIN, etc.) —
   * kept separate from the price/weight-availability notes that recalculation replaces. */
  persistentCautions: string[];
  /** Which of Pack/Weight/Cost you've manually overridden in the results view, if any. */
  edited: { pack?: boolean; weight?: boolean; cost?: boolean };
  win: WinStatus | null;
  winReason: string;
  buyDecision: BuyStatus;
  buyReason: string;
  /** Short, only-when-relevant flags: low match confidence, pack mismatch, duplicate ASIN, uncertain weight, etc. */
  checkBeforeBuying: string[];
  weightSource: string | null;
  /** Per-channel price, filled in only for the "Channel Prices" sheet. */
  channelPrices: Partial<Record<Channel, number>>;
}

const BUY_FILL: Record<BuyStatus, string> = { BUY: 'FF92D050', REVIEW: 'FFFFEB9C', "DON'T BUY": 'FFFFC7CE' };
const WIN_FILL: Record<WinStatus, string> = { WIN: 'FFC6EFCE', CHECK: 'FFF8CBAD', NO: 'FFFFC7CE', UNKNOWN: 'FFE7E6E6' };
const DUPLICATE_FILL = 'FFFFD966';

/**
 * Deliberately minimal, in the exact order requested: Match %, Buy Decision, your Description and
 * Barcode (whichever you gave), the ASIN we matched it to, the Amazon title, cost, weight, pack,
 * postage, Buy Box price, the gap, and whether we can win it. A duplicate ASIN (the same match
 * found on more than one row) is highlighted so you can spot a likely mis-match at a glance.
 * Full per-channel pricing goes on a second sheet instead of cluttering this one.
 */
export async function buildSourcingWorkbook(
  lines: SourcingResultLine[],
  marketplaceId: string,
  maxRank: number,
  channels: Channel[],
): Promise<Buffer> {
  const mp = getMarketplace(marketplaceId);
  const wb = new ExcelJS.Workbook();

  const asinCounts = new Map<string, number>();
  for (const l of lines) if (l.asin) asinCounts.set(l.asin, (asinCounts.get(l.asin) ?? 0) + 1);
  const isDuplicate = (asin: string | null) => !!asin && (asinCounts.get(asin) ?? 0) > 1;

  const ws = wb.addWorksheet('Results', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Match %', key: 'match', width: 9 },
    { header: 'Buy Decision', key: 'buy', width: 12 },
    { header: 'Description', key: 'desc', width: 40 },
    { header: 'Barcode', key: 'barcode', width: 15 },
    { header: 'Matched ASIN', key: 'asin', width: 13 },
    { header: 'Matched Title', key: 'title', width: 48 },
    { header: 'Already Listed', key: 'listed', width: 13 },
    { header: 'Cost Price', key: 'cost', width: 10 },
    { header: 'Weight (kg)', key: 'weight', width: 11 },
    { header: 'Pack', key: 'pack', width: 7 },
    { header: 'Postage', key: 'postage', width: 9 },
    { header: 'Buy Box Price', key: 'bb', width: 13 },
    { header: 'Gap vs Buy Box', key: 'gap', width: 13 },
    { header: 'Can Win Buy Box', key: 'win', width: 14 },
    { header: 'Sales rank', key: 'rank', width: 11 },
    { header: 'Why', key: 'why', width: 40 },
    { header: 'Check before buying', key: 'check', width: 40 },
    { header: 'Link', key: 'link', width: 15 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };

  for (const l of lines) {
    const dup = isDuplicate(l.asin);
    const row = ws.addRow({
      match: l.matchSimilarityPct === null ? '' : Math.round(l.matchSimilarityPct),
      buy: l.buyDecision,
      desc: l.input.description,
      barcode: l.input.barcodeRaw,
      asin: l.asin ?? '',
      title: l.title ?? '',
      listed: l.alreadyListed,
      cost: l.input.cost,
      weight: l.weightG === null ? null : l.isDefaultWeight ? `${Math.round((l.weightG / 1000) * 1000) / 1000} (default)` : Math.round((l.weightG / 1000) * 1000) / 1000,
      pack: l.packQty ?? '',
      postage: l.postageCost,
      bb: l.buyBoxPrice,
      gap: l.gapVsBuyBox,
      win: l.win ?? '',
      rank: l.salesRank,
      why: l.buyReason,
      check: l.checkBeforeBuying.join(' \u00b7 '),
      link: l.asin ? { text: l.asin, hyperlink: `https://www.${mp.amazonDomain}/dp/${l.asin}` } : '',
    });
    row.getCell('buy').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BUY_FILL[l.buyDecision] } };
    row.getCell('buy').font = { bold: true };
    for (const [field, key] of [['pack', 'pack'], ['weight', 'weight'], ['cost', 'cost']] as const) {
      if (l.edited[field as 'pack' | 'weight' | 'cost']) {
        row.getCell(key).font = { italic: true, color: { argb: 'FF1D4ED8' } };
        row.getCell(key).note = 'Manually adjusted in the results view';
      }
    }
    if (l.isDefaultWeight && !l.edited.weight) {
      row.getCell('weight').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      row.getCell('weight').note = 'No weight could be found anywhere (Amazon, your description, or the title) — defaulted to 0.5kg. Click to correct it.';
    }
    if (l.alreadyListed === 'Yes') {
      row.getCell('listed').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
      row.getCell('listed').font = { bold: true };
    }
    if (l.win) row.getCell('win').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: WIN_FILL[l.win] } };
    if (dup) {
      row.getCell('asin').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DUPLICATE_FILL } };
      row.getCell('asin').font = { bold: true };
    }
    if (l.checkBeforeBuying.length > 0) row.getCell('check').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    row.getCell('why').alignment = { wrapText: true, vertical: 'top' };
    row.getCell('check').alignment = { wrapText: true, vertical: 'top' };
  }
  for (const k of ['cost', 'weight', 'postage', 'bb', 'gap']) ws.getColumn(k).numFmt = '#,##0.00';
  ws.getColumn('rank').numFmt = '#,##0';
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

  // ---------------------------------------------------------------- Channel Prices (secondary sheet)
  const matched = lines.filter((l) => l.asin);
  if (matched.length > 0 && channels.length > 0) {
    const cp = wb.addWorksheet('Channel Prices');
    cp.columns = [
      { header: 'ASIN', key: 'asin', width: 13 },
      { header: 'Amazon title', key: 'title', width: 48 },
      ...channels.map((c) => ({ header: `${c[0].toUpperCase()}${c.slice(1)} price`, key: c, width: 14 })),
    ];
    cp.getRow(1).font = { bold: true };
    const seenAsins = new Set<string>();
    for (const l of matched) {
      if (seenAsins.has(l.asin!)) continue; // one row per ASIN here, even if it appeared on several input rows
      seenAsins.add(l.asin!);
      cp.addRow({ asin: l.asin, title: l.title ?? '', ...l.channelPrices });
    }
    for (const c of channels) cp.getColumn(c).numFmt = '#,##0.00';
  }

  const count = (s: BuyStatus) => lines.filter((l) => l.buyDecision === s).length;
  const dupCount = new Set(lines.filter((l) => isDuplicate(l.asin)).map((l) => l.asin)).size;
  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ width: 30 }, { width: 60 }];
  sum.addRows([
    ['Marketplace', mp.amazonDomain],
    ['Generated', new Date().toISOString()],
    ['Rows', lines.length],
    ['BUY', count('BUY')],
    ['REVIEW', count('REVIEW')],
    ["DON'T BUY", count("DON'T BUY")],
    ['Duplicate ASINs (highlighted in orange)', dupCount],
    ['Max sales rank used', maxRank],
    [],
    ['How to read it', ''],
    ['Match %', 'How much of your description text was found in the matched Amazon listing — low = verify it is the right product'],
    ['Already Listed', 'Yes = you already have an active offer on this ASIN, so Buy Decision is forced to DON\u2019T BUY. Needs SPAPI_SELLER_ID set — otherwise shows Unknown.'],
    ['Weight shown as "0.5 (default)"', 'No weight was found anywhere (Amazon, your description, or the title) — 0.5kg was assumed so pricing could still run. Click the cell to enter the real weight.'],
    ['Cost Price / Weight / Pack', 'Cost is per single unit; Weight and Postage are for the FULL pack (cost × pack size, same as your calculator). Pack size comes from the Amazon listing itself when it states one, even if your sheet didn\u2019t.'],
    ['Postage', 'The postage cost baked into "Our price" at your required margin'],
    ['Gap vs Buy Box', 'Our price minus the Buy Box price — negative means we would undercut it'],
    ['Can Win Buy Box', 'WIN = beats the Buy Box. CHECK = within £1, worth a manual look. NO = more than £1 above.'],
    ["Buy Decision", "BUY only when we'd win the Buy Box AND the sales rank is under your limit. REVIEW = worth a manual look."],
    ['Check before buying', 'Only filled in when something needs a second look — a shaky match, pack mismatch, duplicate ASIN, or estimated weight'],
    ['Settings', 'Edit your margin/postage/VAT/Prime/category rules on the Pricing Settings page — they apply here automatically'],
  ]);
  sum.getColumn(1).font = { bold: true };

  return Buffer.from(await wb.xlsx.writeBuffer());
}