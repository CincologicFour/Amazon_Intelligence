import { gzipSync } from 'zlib';
import { parseMerchantListings } from '../src/modules/tracked/listings-report';
import { SpApiReportsService } from '../src/modules/provider/spapi-reports.service';
import { ListingsImportService } from '../src/modules/tracked/listings-import.service';
import { TrackedCronController } from '../src/modules/tracked/tracked-cron';
import { TrackedService } from '../src/modules/tracked/tracked.service';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

// ------------------------------------------------------------------ the report parser

const HEADER = 'item-name\titem-description\tlisting-id\tseller-sku\tprice\tquantity\topen-date\tproduct-id-type\tasin1\tfulfillment-channel\tstatus';
const line = (o: Record<string, string>) =>
  ['item-name', 'item-description', 'listing-id', 'seller-sku', 'price', 'quantity', 'open-date', 'product-id-type', 'asin1', 'fulfillment-channel', 'status'].map((k) => o[k] ?? '').join('\t');

describe('parseMerchantListings', () => {
  it('reads SKU, ASIN, price, stock, status and fulfilment by column name', () => {
    const text = [HEADER, line({ 'item-name': 'Dove Shampoo', 'seller-sku': 'DOVE-250', price: '4.99', quantity: '30', asin1: 'B000000001', 'fulfillment-channel': 'DEFAULT', status: 'Active' }),
      line({ 'seller-sku': 'FBA-1', price: '1,234.50', quantity: '0', asin1: 'b000000002', 'fulfillment-channel': 'AMAZON_EU', status: 'Inactive' })].join('\r\n');
    const { listings, invalidRows } = parseMerchantListings(text);
    expect(invalidRows).toBe(0);
    expect(listings).toEqual([
      { asin: 'B000000001', sku: 'DOVE-250', title: 'Dove Shampoo', price: 4.99, quantity: 30, status: 'ACTIVE', fulfillment: 'FBM' },
      { asin: 'B000000002', sku: 'FBA-1', title: null, price: 1234.5, quantity: 0, status: 'INACTIVE', fulfillment: 'FBA' },
    ]);
  });
  it('finds columns however Amazon names or orders them (underscores, capitals, byte-order mark)', () => {
    const text = '\uFEFFSeller_SKU\tASIN1\tStatus\r\nSKU-9\tB000000009\tIncomplete\r\n';
    expect(parseMerchantListings(text).listings).toEqual([{ asin: 'B000000009', sku: 'SKU-9', title: null, price: null, quantity: null, status: 'INCOMPLETE', fulfillment: null }]);
  });
  it('skips rows with no usable ASIN, and says how many', () => {
    const text = [HEADER, line({ 'seller-sku': 'A', asin1: '' }), line({ 'seller-sku': 'B', asin1: 'nope' }), line({ 'seller-sku': 'C', asin1: 'B000000003', status: 'Active' })].join('\n');
    const r = parseMerchantListings(text);
    expect(r.listings.map((l) => l.asin)).toEqual(['B000000003']);
    expect(r.invalidRows).toBe(2);
  });
  it('when one ASIN has two SKUs, keeps the active one with the most stock', () => {
    const text = [HEADER,
      line({ 'seller-sku': 'OLD', asin1: 'B000000004', quantity: '99', status: 'Inactive' }),
      line({ 'seller-sku': 'LOW', asin1: 'B000000004', quantity: '2', status: 'Active' }),
      line({ 'seller-sku': 'HIGH', asin1: 'B000000004', quantity: '20', status: 'Active' })].join('\n');
    const r = parseMerchantListings(text);
    expect(r.listings).toHaveLength(1);
    expect(r.listings[0].sku).toBe('HIGH');
    expect(r.duplicateSkus).toBe(2);
  });
  it('a missing status column means "active" (null), not a guess of inactive', () => {
    expect(parseMerchantListings('seller-sku\tasin1\nS\tB000000005').listings[0].status).toBeNull();
  });
  it('fails clearly when it is not the report we asked for', () => {
    expect(() => parseMerchantListings('order-id\tamount\n1\t2')).toThrow(/did not have the columns we expected/);
  });
  it('an empty file is just no listings', () => {
    expect(parseMerchantListings('')).toEqual({ listings: [], invalidRows: 0, duplicateSkus: 0 });
  });
});

// ------------------------------------------------------------------ talking to Amazon's reports API

function res(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return { ok: status < 400, status, json: async () => body, arrayBuffer: async () => (Buffer.isBuffer(body) ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : new ArrayBuffer(0)), headers: { get: (k: string) => headers[k.toLowerCase()] ?? null } } as any;
}
const auth = { isConfigured: () => true, getAccessToken: async () => 'tok' } as any;
const fast = { pollMs: 1, retryBaseMs: 1 };
afterEach(() => jest.restoreAllMocks());

describe('SpApiReportsService', () => {
  it('requests the report, waits for it, then downloads and unzips it', async () => {
    const stages: string[] = [];
    const calls: string[] = [];
    let polls = 0;
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      const u = String(url);
      calls.push(`${init?.method ?? 'GET'} ${u.replace('https://sellingpartnerapi-eu.amazon.com', '')}`);
      if (u.endsWith('/reports/2021-06-30/reports')) return res({ reportId: 'R1' });
      if (u.endsWith('/reports/R1')) return res(++polls < 3 ? { processingStatus: 'IN_PROGRESS' } : { processingStatus: 'DONE', reportDocumentId: 'D1' });
      if (u.endsWith('/documents/D1')) return res({ url: 'https://s3.example/doc', compressionAlgorithm: 'GZIP' });
      return res(gzipSync(Buffer.from('seller-sku\tasin1\nS1\tB000000001')), 200, { 'content-type': 'text/plain; charset=UTF-8' });
    });
    const text = await new SpApiReportsService(auth).fetchReport('GET_MERCHANT_LISTINGS_ALL_DATA', 'UK', { ...fast, onStage: (s) => stages.push(s) });
    expect(text).toBe('seller-sku\tasin1\nS1\tB000000001');
    expect(polls).toBe(3);
    expect(calls[0]).toBe('POST /reports/2021-06-30/reports');
    expect(stages.some((s) => /building the report/.test(s))).toBe(true);
    const create = (fetch as jest.Mock).mock.calls[0][1];
    expect(JSON.parse(create.body)).toEqual({ reportType: 'GET_MERCHANT_LISTINGS_ALL_DATA', marketplaceIds: ['A1F83G8C2ARO7P'] });
    expect(create.headers['x-amz-access-token']).toBe('tok');
  });
  it('decodes a Windows-1252 file properly (accented characters survive)', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      const u = String(url);
      if (u.endsWith('/reports')) return res({ reportId: 'R' });
      if (u.endsWith('/reports/R')) return res({ processingStatus: 'DONE', reportDocumentId: 'D' });
      if (u.endsWith('/documents/D')) return res({ url: 'https://s3.example/d' });
      return res(Buffer.from([0x63, 0x61, 0x66, 0xe9]), 200, { 'content-type': 'text/plain; charset=windows-1252' });
    });
    expect(await new SpApiReportsService(auth).fetchReport('X', 'UK', fast)).toBe('café');
  });
  it.each([['CANCELLED', /cancelled the report/], ['FATAL', /could not build the report/]])('explains a %s report', async (status, message) => {
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => (String(url).endsWith('/reports') ? res({ reportId: 'R' }) : res({ processingStatus: status })));
    await expect(new SpApiReportsService(auth).fetchReport('X', 'UK', fast)).rejects.toThrow(message);
  });
  it('a 403 says which Amazon permission is missing', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(res({ errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] }, 403));
    await expect(new SpApiReportsService(auth).fetchReport('X', 'UK', fast)).rejects.toThrow(/Product Listing.*Inventory and Order Tracking.*re-authorised/);
  });
  it('retries when Amazon throttles, then carries on', async () => {
    let first = true;
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      const u = String(url);
      if (u.endsWith('/reports')) { if (first) { first = false; return res({}, 429); } return res({ reportId: 'R' }); }
      if (u.endsWith('/reports/R')) return res({ processingStatus: 'DONE', reportDocumentId: 'D' });
      if (u.endsWith('/documents/D')) return res({ url: 'https://s3.example/d' });
      return res(Buffer.from('ok'), 200, {});
    });
    expect(await new SpApiReportsService(auth).fetchReport('X', 'UK', fast)).toBe('ok');
  });
  it('gives up with a clear message if Amazon never finishes', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => (String(url).endsWith('/reports') ? res({ reportId: 'R' }) : res({ processingStatus: 'IN_QUEUE' })));
    await expect(new SpApiReportsService(auth).fetchReport('X', 'UK', { ...fast, timeoutMs: 20 })).rejects.toThrow(/took too long/);
  });
});

// ------------------------------------------------------------------ the import job

const listing = (asin: string, status: any = 'ACTIVE') => ({ asin, sku: `SKU-${asin}`, title: `T ${asin}`, price: 5, quantity: 3, status, fulfillment: 'FBM' as const });
const done = (s: ListingsImportService) => new Promise<void>((resolve) => { const t = setInterval(() => { if (s.getStatus().state !== 'running') { clearInterval(t); resolve(); } }, 2); });

describe('ListingsImportService', () => {
  const tsv = [HEADER, line({ 'seller-sku': 'A', asin1: 'B000000001', status: 'Active' }), line({ 'seller-sku': 'B', asin1: 'B000000002', status: 'Inactive' })].join('\n');

  it('runs the whole import in the background and reports a summary', async () => {
    const applied = { added: 1, updated: 0, markedRemoved: 0, skippedInactive: 1, skippedForLimit: 0 };
    const applyListings = jest.fn(async () => applied);
    const svc = new ListingsImportService({ isConfigured: () => true, fetchReport: async (_t: string, _m: string, o: any) => { o.onStage('x'); return tsv; } } as any, { applyListings } as any);
    expect(svc.start('u', { includeInactive: false })).toEqual({ started: true });
    expect(svc.getStatus().state).toBe('running');
    await done(svc);
    const st = svc.getStatus();
    expect(st.state).toBe('done');
    expect(st.summary).toMatchObject({ listingsInReport: 2, active: 1, inactive: 1, added: 1, skippedInactive: 1 });
    expect(applyListings).toHaveBeenCalledWith('u', 'UK', expect.any(Array), { includeInactive: false, label: 'Amazon listings' });
  });
  it('shows the reason when it fails (e.g. the permission is missing)', async () => {
    const svc = new ListingsImportService({ isConfigured: () => true, fetchReport: async () => { throw new Error('Amazon refused the request (403)'); } } as any, {} as any);
    svc.start('u', { includeInactive: false });
    await done(svc);
    expect(svc.getStatus()).toMatchObject({ state: 'failed', error: 'Amazon refused the request (403)' });
  });
  it('an empty report is an error, not a silent wipe of your watchlist', async () => {
    const applyListings = jest.fn();
    const svc = new ListingsImportService({ isConfigured: () => true, fetchReport: async () => 'seller-sku\tasin1\n' } as any, { applyListings } as any);
    svc.start('u', { includeInactive: false });
    await done(svc);
    expect(svc.getStatus().state).toBe('failed');
    expect(applyListings).not.toHaveBeenCalled();
  });
  it('will not start twice at once, or without the Amazon connection', () => {
    const svc = new ListingsImportService({ isConfigured: () => true, fetchReport: () => new Promise(() => undefined) } as any, {} as any);
    expect(svc.start('u', { includeInactive: false }).started).toBe(true);
    expect(svc.start('u', { includeInactive: false })).toEqual({ started: false, reason: 'An import is already running.' });
    expect(new ListingsImportService({ isConfigured: () => false } as any, {} as any).start('u', { includeInactive: false }).reason).toMatch(/SP-API connection/);
  });
});

describe('the daily listings-import cron endpoint', () => {
  const make = (env: Record<string, string>, start = jest.fn(() => ({ started: true }))) => ({ ctrl: new TrackedCronController({} as any, { get: (k: string) => env[k] } as any, { start } as any), start });
  it('needs the secret', () => {
    expect(() => make({ CRON_SECRET: 's' }).ctrl.importListings('wrong')).toThrow(ForbiddenException);
    expect(() => make({}).ctrl.importListings('x')).toThrow(ForbiddenException);
  });
  it('needs to know whose watchlist to fill', () => {
    expect(() => make({ CRON_SECRET: 's' }).ctrl.importListings('s')).toThrow(BadRequestException);
  });
  it('starts an active-only import for that person', () => {
    const { ctrl, start } = make({ CRON_SECRET: 's', LISTINGS_IMPORT_USER_ID: ' user-1 ' });
    expect(ctrl.importListings('s')).toMatchObject({ success: true, started: true });
    expect(start).toHaveBeenCalledWith('user-1', { includeInactive: false });
  });
});

// ------------------------------------------------------------------ bringing the watchlist in line

type Call = { table: string; op: string; payload?: any; filters: [string, any][]; opts?: any };
function fake(existing: any[]) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const c: Call = { table, op: 'select', filters: [] };
    const b: any = {
      select: () => b,
      insert: (p: any) => { c.op = 'insert'; c.payload = p; return b; },
      update: (p: any) => { c.op = 'update'; c.payload = p; return b; },
      upsert: (p: any, o: any) => { c.op = 'upsert'; c.payload = p; c.opts = o; return b; },
      eq: (k: string, v: any) => { c.filters.push([k, v]); return b; },
      in: (k: string, v: any) => { c.filters.push([k, v]); return b; },
      order: () => b,
      range: () => b,
      then: (resolve: any) => {
        calls.push(c);
        if (c.op === 'insert') return resolve({ data: c.payload.map((p: any, i: number) => ({ id: `new-${i}`, user_id: p.user_id, asin: p.asin, marketplace_id: 'UK', label: p.label, product_id: null })), error: null });
        resolve({ data: c.op === 'select' ? existing : [], error: null });
      },
    };
    return b;
  };
  return { client: { from } as any, calls };
}
const cfg = (v: Record<string, string> = {}) => ({ get: (k: string) => (k === 'AMAZON_DATA_PROVIDER' ? 'SPAPI' : v[k]) }) as any;
const opts = { includeInactive: false, label: 'Amazon listings' };

describe('TrackedService.applyListings', () => {
  const existing = [
    { id: 'e1', asin: 'B000000001', source: 'MANUAL', listing_status: null },
    { id: 'e2', asin: 'B000000002', source: 'AMAZON_LISTINGS', listing_status: 'ACTIVE' },
  ];
  const listings = [listing('B000000001'), listing('B000000003'), listing('B000000004', 'INACTIVE')];

  it('adds new active listings, refreshes ones already tracked, marks vanished ones, and skips inactive', async () => {
    const { client, calls } = fake(existing);
    const lookups: string[][] = [];
    const svc = new TrackedService(client, { lookupMany: async (a: string[]) => { lookups.push(a); return []; } } as any, cfg());
    expect(await svc.applyListings('u', 'UK', listings, opts)).toEqual({ added: 1, updated: 1, markedRemoved: 1, skippedInactive: 1, skippedForLimit: 0 });

    const upsert = calls.find((c) => c.op === 'upsert')!;
    expect(upsert.opts).toEqual({ onConflict: 'user_id,asin,marketplace_id' });
    expect(upsert.payload).toHaveLength(1);
    expect(upsert.payload[0]).toMatchObject({ asin: 'B000000001', sku: 'SKU-B000000001', listing_status: 'ACTIVE', listing_price: 5, fulfillment: 'FBM' });
    expect(upsert.payload[0]).not.toHaveProperty('label'); // your labels are never overwritten
    expect(upsert.payload[0]).not.toHaveProperty('source');

    const insert = calls.find((c) => c.op === 'insert' && c.table === 'tracked_products')!;
    expect(insert.payload).toHaveLength(1);
    expect(insert.payload[0]).toMatchObject({ user_id: 'u', asin: 'B000000003', label: 'Amazon listings', source: 'AMAZON_LISTINGS', title: 'T B000000003' });

    const removed = calls.find((c) => c.op === 'update')!;
    expect(removed.payload).toMatchObject({ listing_status: 'REMOVED' });
    expect(removed.filters).toContainEqual(['id', ['e2']]);
    expect(lookups).toEqual([['B000000003']]); // the new one is checked straight away
  });
  it('includeInactive adds inactive listings too', async () => {
    const { client, calls } = fake([]);
    const svc = new TrackedService(client, { lookupMany: async () => [] } as any, cfg());
    const r = await svc.applyListings('u', 'UK', listings, { ...opts, includeInactive: true });
    expect(r).toMatchObject({ added: 3, skippedInactive: 0 });
    expect(calls.find((c) => c.op === 'insert')!.payload.map((p: any) => p.listing_status)).toEqual(['ACTIVE', 'ACTIVE', 'INACTIVE']);
  });
  it('stops at the per-person limit instead of failing, and says how many it left out', async () => {
    const { client } = fake(existing);
    const svc = new TrackedService(client, { lookupMany: async () => [] } as any, cfg({ TRACKED_MAX_PER_USER: '3' }));
    const r = await svc.applyListings('u', 'UK', [listing('B000000003'), listing('B000000005')], opts);
    expect(r).toMatchObject({ added: 1, skippedForLimit: 1 });
  });
  it('an empty list never marks everything as removed', async () => {
    const { client, calls } = fake(existing);
    const r = await new TrackedService(client, {} as any, cfg()).applyListings('u', 'UK', [], opts);
    expect(r.markedRemoved).toBe(0);
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });
  it('manually added ASINs are never marked as removed', async () => {
    const { client, calls } = fake([{ id: 'm1', asin: 'B000000009', source: 'MANUAL', listing_status: null }]);
    const r = await new TrackedService(client, { lookupMany: async () => [] } as any, cfg()).applyListings('u', 'UK', [listing('B000000003')], opts);
    expect(r.markedRemoved).toBe(0);
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });
});

describe('our price falls back to your listing price', () => {
  const run = async (tracked: any, ourPrice: number | null) => {
    const updates: any[] = [];
    const client: any = { from: (t: string) => { const c: any = { t }; const b: any = { select: () => b, in: () => b, eq: (k: string, v: any) => { c.id = v; return b; }, insert: () => b, update: (p: any) => { c.p = p; return b; }, then: (r: any) => { if (c.p) updates.push(c.p); r({ data: t === 'products' ? [{ id: 'p1', asin: 'B000000001' }] : [], error: null }); } }; return b; } };
    const products: any = { lookupMany: async () => [{ asin: 'B000000001', status: 'OK', source: 'live', error: null, row: { title: 'T', current_buy_box: 9, current_sales_rank: 5, currency: 'GBP', raw_provider_data: { competitive_summary_digest: { buyBoxStatus: 'LOST', ourPrice } } } }] };
    await new TrackedService(client, products, cfg()).refreshRows([{ id: 't', user_id: 'u', asin: 'B000000001', marketplace_id: 'UK', label: null, product_id: null, ...tracked }]);
    return updates.find((u) => 'our_price' in u)!.our_price;
  };
  it('uses Amazon\'s offer data when it has our offer', async () => expect(await run({ listing_status: 'ACTIVE', listing_price: 7 }, 8.5)).toBe(8.5));
  it('otherwise uses the price on the active listing', async () => expect(await run({ listing_status: 'ACTIVE', listing_price: 7 }, null)).toBe(7));
  it('but not for an inactive listing (it is not for sale), and not when there is no listing at all', async () => {
    expect(await run({ listing_status: 'INACTIVE', listing_price: 7 }, null)).toBeNull();
    expect(await run({}, null)).toBeNull();
  });
});
