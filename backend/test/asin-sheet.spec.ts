import ExcelJS from 'exceljs';
import { buildResultsWorkbook, parseAsinFile, ResultRow } from '../src/modules/products/bulk/asin-sheet';

async function xlsx(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('parseAsinFile', () => {
  it('uses the column headed ASIN, skips blanks, dedupes, and flags invalid values', async () => {
    const buf = await xlsx([
      ['SKU', 'ASIN', 'Notes'],
      ['a', 'b0ggt5pbkk', 'x'],
      ['b', null, 'blank asin'],
      ['c', 'B0GGT5PBKK', 'dupe'],
      ['d', 'https://www.amazon.co.uk/dp/B07XJ8C8F5?ref=abc', 'url'],
      ['e', 'NOT-AN-ASIN', 'bad'],
    ]);
    const r = await parseAsinFile(buf, 'list.xlsx');
    expect(r.entries.map((e) => [e.asin, e.valid])).toEqual([
      ['B0GGT5PBKK', true],
      ['B07XJ8C8F5', true],
      ['NOT-AN-ASIN', false],
    ]);
    expect(r.duplicatesSkipped).toBe(1);
  });

  it('falls back to column 1 and treats a non-ASIN first cell as a header', async () => {
    const r = await parseAsinFile(await xlsx([['Product codes'], ['B0GGT5PBKK'], ['B07XJ8C8F5']]), 'x.xlsx');
    expect(r.entries.map((e) => e.asin)).toEqual(['B0GGT5PBKK', 'B07XJ8C8F5']);
  });

  it('keeps row 1 when it is already an ASIN (no header)', async () => {
    const r = await parseAsinFile(await xlsx([['B0GGT5PBKK'], ['B07XJ8C8F5']]), 'x.xlsx');
    expect(r.entries).toHaveLength(2);
  });

  it('reads CSV files', async () => {
    const r = await parseAsinFile(Buffer.from('ASIN\nB0GGT5PBKK\nB07XJ8C8F5\n'), 'x.csv');
    expect(r.entries.map((e) => e.asin)).toEqual(['B0GGT5PBKK', 'B07XJ8C8F5']);
  });
});

describe('buildResultsWorkbook', () => {
  it('writes one row per input in order, with status and blanks for missing data', async () => {
    const rows: ResultRow[] = [
      { asin: 'B0GGT5PBKK', input: 'B0GGT5PBKK', status: 'OK', source: 'live', error: null,
        row: { title: 'Kettle', brand: 'Acme', current_price: 19.99, current_buy_box: 19.99, current_sales_rank: 4521, currency: 'GBP' } },
      { asin: 'B000000000', input: 'B000000000', status: 'NOT_FOUND', source: 'live', row: null, error: 'Not found' },
      { asin: 'BAD', input: 'BAD', status: 'INVALID_ASIN', source: null, row: null, error: 'Not a valid 10-character ASIN' },
    ];
    const buf = await buildResultsWorkbook(rows, 'UK');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.getWorksheet('Results')!;
    expect(ws.getRow(2).getCell(3).value).toBe('Kettle');
    expect(ws.getRow(2).getCell(9).value).toBe(19.99);
    expect(ws.getRow(3).getCell(2).value).toBe('Not found');
    expect(ws.getRow(4).getCell(2).value).toBe('Invalid ASIN');
    expect(wb.getWorksheet('Summary')!.getRow(4).getCell(2).value).toBe(1); // Found (OK)
  });
});

describe('Buy Box columns', () => {
  it('shows Yes/No, seller, our price and signed difference', async () => {
    const mk = (asin: string, digest: any): ResultRow => ({ asin, input: asin, status: 'OK', source: 'live', error: null,
      row: { title: 'T', raw_provider_data: { competitive_summary_digest: digest } } });
    const buf = await buildResultsWorkbook([
      mk('B000000001', { buyBoxStatus: 'WON', buyBoxPrice: 10, ourPrice: 10, buyBoxSellerId: 'ME' }),
      mk('B000000002', { buyBoxStatus: 'LOST', buyBoxPrice: 9.5, ourPrice: 11.25, buyBoxSellerId: 'X' }),
      mk('B000000003', { buyBoxStatus: 'LOST', buyBoxPrice: 9.5, ourPrice: null, buyBoxSellerId: 'X' }),
    ], 'UK');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.getWorksheet('Results')!;
    const hdr = (ws.getRow(1).values as string[]);
    const col = (name: string) => hdr.indexOf(name);
    const cell = (r: number, name: string) => ws.getRow(r).getCell(col(name)).value;
    expect([cell(2, 'Winning Buy Box?'), cell(3, 'Winning Buy Box?')]).toEqual(['Yes', 'No']);
    expect(cell(2, 'Our price − Buy Box')).toBe(0);
    expect(cell(3, 'Our price − Buy Box')).toBe(1.75);
    expect(cell(4, 'Our price − Buy Box')).toBeNull();
    expect(cell(3, 'Buy Box seller ID')).toBe('X');
  });
});
