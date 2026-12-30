import { TrackedService, TrackedRow } from '../src/modules/tracked/tracked.service';
import { applyFilters, applySort, parseListParams, searchTerms } from '../src/modules/tracked/tracked-query';
import { buildTrackedCsv, csvCell } from '../src/modules/tracked/tracked-csv';

describe('query parsing, filters and sorting', () => {
  it('defaults and clamps', () => {
    expect(parseListParams({})).toEqual({ search: '', status: 'ALL', label: 'ALL', sort: 'newest', page: 1, pageSize: 50 });
    expect(parseListParams({ page: '-3', pageSize: '5000', sort: 'x; drop', status: 'nope' })).toMatchObject({ page: 1, pageSize: 50, sort: 'newest', status: 'ALL' });
    expect(parseListParams({ page: '3', pageSize: '100', sort: 'rank', status: 'lost', label: ' Q4 ' })).toMatchObject({ page: 3, pageSize: 100, sort: 'rank', status: 'LOST', label: 'Q4' });
  });
  it('search words are lowercased, capped, and stripped of filter-breaking characters', () => {
    expect(searchTerms('  Dove  SHAMPOO ')).toEqual(['dove', 'shampoo']);
    expect(searchTerms('a%b,c(d)e*f\\g"h')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(searchTerms('a b c d e f g h i j')).toHaveLength(8);
  });
  const rec = () => { const calls: string[] = []; const b: any = new Proxy({}, { get: (_t, n: string) => (...a: unknown[]) => { calls.push(`${n}(${a.map((x) => JSON.stringify(x)).join(',')})`); return b; } }); return { b, calls }; };
  it('every search word is its own condition; status and label add theirs', () => {
    const r = rec();
    applyFilters(r.b, { search: 'Dove 250ml', status: 'FAILED', label: 'Q4' });
    expect(r.calls).toEqual(['ilike("search_text","%dove%")', 'ilike("search_text","%250ml%")', 'not("last_error","is",null)', 'eq("label","Q4")']);
    const u = rec(); applyFilters(u.b, { search: '', status: 'UNCHECKED', label: '__none__' });
    expect(u.calls).toEqual(['is("last_checked_at",null)', 'is("label",null)']);
  });
  it('sorts put nulls last and break ties on id so paging is stable', () => {
    const r = rec(); applySort(r.b, 'gap');
    expect(r.calls).toEqual(['order("gap",{"ascending":false,"nullsFirst":false})', 'order("id",{"ascending":true})']);
  });
});

describe('CSV export', () => {
  const row: any = { asin: 'B000000001', title: 'Dove Shampoo, 250ml', label: 'Q4', ourPrice: 5, buyBoxPrice: 4.5, salesRank: 900, status: 'LOST', lastCheckedAt: '2026-10-20T06:31:12.000Z', lastError: null, createdAt: '2026-10-01T10:00:00Z', link: 'https://www.amazon.co.uk/dp/B000000001', sku: 'SKU-1', fulfillment: 'FBA', listingStatus: 'ACTIVE', quantity: 12 };
  it('opens cleanly in Excel and has the right columns', () => {
    const csv = buildTrackedCsv([row]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toMatch(/^ASIN,SKU,Title,Label,Our price,Buy Box price,Our price vs Buy Box,Sales rank,Buy Box status,Fulfilment,Listing status,Quantity,/);
    expect(lines[1]).toBe('B000000001,SKU-1,"Dove Shampoo, 250ml",Q4,5.00,4.50,0.50,900,Lost,FBA,Active,12,2026-10-20 06:31,,2026-10-01,https://www.amazon.co.uk/dp/B000000001');
  });
  it('blank (not 0) for unknown numbers, and "Not checked yet" for never-checked items', () => {
    const line = buildTrackedCsv([{ ...row, lastCheckedAt: null, ourPrice: null, buyBoxPrice: null, salesRank: null, title: null, label: null, sku: null, fulfillment: null, listingStatus: null, quantity: null }]).split('\r\n')[1];
    expect(line).toBe('B000000001,,,,,,,,Not checked yet,,,,,,2026-10-01,https://www.amazon.co.uk/dp/B000000001');
  });
  it('quotes properly and defuses spreadsheet formulas', () => {
    expect(csvCell('say "hi"\nthere')).toBe('"say ""hi""\nthere"');
    expect(csvCell('=HYPERLINK("x")').startsWith(`"'=`)).toBe(true);
    expect(csvCell(-5)).toBe('-5');
  });
});

// a database fake that honours page ranges
type Call = { table: string; op: string; payload?: any; filters: [string, any][]; ilikes: [string, string][]; ors: string[]; orders: [string, any][]; range?: [number, number]; head: boolean };
function fake(handlers: Record<string, (c: Call) => { rows?: any[]; count?: number; error?: { message: string } } | undefined>) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, op: 'select', filters: [], ilikes: [], ors: [], orders: [], head: false };
    const b: any = {
      select: (_c?: string, o?: any) => { if (o?.head) call.head = true; return b; },
      insert: (p: any) => { call.op = 'insert'; call.payload = p; return b; },
      update: (p: any) => { call.op = 'update'; call.payload = p; return b; },
      delete: () => { call.op = 'delete'; return b; },
      eq: (k: string, v: any) => { call.filters.push([k, v]); return b; },
      in: (k: string, v: any) => { call.filters.push([k, v]); return b; },
      is: () => b, not: () => b, limit: () => b,
      ilike: (k: string, v: string) => { call.ilikes.push([k, v]); return b; },
      or: (f: string) => { call.ors.push(f); return b; },
      order: (k: string, o?: any) => { call.orders.push([k, o]); return b; },
      range: (f: number, t: number) => { call.range = [f, t]; return b; },
      then: (resolve: any) => {
        calls.push(call);
        const h = handlers[`${table}:${call.op}`] ?? handlers[table];
        const r = (h ? h(call) : undefined) ?? {};
        resolve({ data: r.rows ?? (call.head ? null : []), error: r.error ?? null, count: r.count ?? null });
      },
    };
    return b;
  };
  return { client: { from, rpc: async () => ({ data: [], error: null }) } as any, calls };
}
const cfg = (v: Record<string, string> = {}) => ({ get: (k: string) => (k === 'AMAZON_DATA_PROVIDER' ? 'SPAPI' : v[k]) }) as any;
const asin = (i: number) => `B${String(i).padStart(9, '0')}`;
const lr = (i: number) => ({ id: `id-${i}`, asin: asin(i), marketplace_id: 'UK', label: null, title: `Item ${i}`, our_price: 5, buy_box_price: 4, sales_rank: i, currency: 'GBP', last_status: 'LOST', last_checked_at: '2026-10-20T06:00:00Z', last_error: null, created_at: '2026-10-01T00:00:00Z' });
const slice = (c: Call, total: number, make: (i: number) => any = lr) => { const [f, t] = c.range ?? [0, total - 1]; return Array.from({ length: Math.max(0, Math.min(t, total - 1) - f + 1) }, (_, k) => make(f + k)); };
const base = { search: '', status: 'ALL' as const, label: 'ALL', sort: 'newest' as const, page: 1, pageSize: 50 };

describe('list() is paged in the database', () => {
  it('fetches only the requested page; a page past the end snaps to the last', async () => {
    const { client, calls } = fake({ tracked_products: (c) => (c.head ? { count: 120 } : { rows: slice(c, 120) }) });
    const svc = new TrackedService(client, {} as any, cfg());
    const p2 = await svc.list('u', { ...base, page: 2 });
    expect(p2).toMatchObject({ total: 120, totalTracked: 120, page: 2 });
    expect(p2.items[0].asin).toBe(asin(50));
    expect(calls.find((c) => !c.head)!.range).toEqual([50, 99]);
    const p9 = await svc.list('u', { ...base, page: 9 });
    expect(p9.page).toBe(3);
    expect(p9.items).toHaveLength(20);
  });
  it('applies search to the page and counts the filtered total separately from the overall total', async () => {
    const { client, calls } = fake({ tracked_products: (c) => (c.head ? { count: c.ilikes.length ? 7 : 120 } : { rows: slice(c, 7) }) });
    const page = await new TrackedService(client, {} as any, cfg()).list('u', { ...base, search: 'dove' });
    expect(page).toMatchObject({ total: 7, totalTracked: 120 });
    expect(calls.find((c) => !c.head)!.ilikes).toEqual([['search_text', '%dove%']]);
  });
  it('maps columns to the response, leaving unknowns null', async () => {
    const { client } = fake({ tracked_products: (c) => (c.head ? { count: 1 } : { rows: [{ ...lr(1), our_price: null, buy_box_price: null, sales_rank: null }] }) });
    expect((await new TrackedService(client, {} as any, cfg()).list('u', base)).items[0]).toMatchObject({ ourPrice: null, buyBoxPrice: null, salesRank: null, title: 'Item 1' });
  });
});

describe('beyond the 1,000-row limit of one response', () => {
  it('listIds and add() walk every page; inserts and deletes go in small groups', async () => {
    const { client, calls } = fake({ tracked_products: (c) => ({ rows: slice(c, 2234) }) });
    const ids = await new TrackedService(client, {} as any, cfg()).listIds('u', { search: '', status: 'ALL', label: 'ALL' });
    expect(ids).toHaveLength(2234);
    expect(calls.map((c) => c.range)).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);

    const dup = fake({ tracked_products: (c) => (c.op === 'select' ? { rows: slice(c, 1500, (i) => ({ asin: asin(i) })) } : { rows: [] }) });
    const res = await new TrackedService(dup.client, { lookupMany: async () => [] } as any, cfg()).add('u', [asin(1200)], 'UK');
    expect(res.duplicates).toEqual([asin(1200)]); // found on the second page of existing rows

    const ins = fake({ tracked_products: (c) => (c.op === 'insert' ? { rows: c.payload.map((p: any, i: number) => ({ id: `n${i}`, user_id: 'u', asin: p.asin, marketplace_id: 'UK', label: null, product_id: null })) } : { rows: [] }) });
    const added = await new TrackedService(ins.client, { lookupMany: async () => [] } as any, cfg()).add('u', Array.from({ length: 1200 }, (_, i) => asin(i + 1)), 'UK');
    expect(added.added).toBe(1200);
    expect(ins.calls.filter((c) => c.op === 'insert' && c.table === 'tracked_products').map((c) => c.payload.length)).toEqual([500, 500, 200]);

    const del = fake({ tracked_products: (c) => ({ rows: c.filters.find((f) => f[0] === 'id')![1].map((id: string) => ({ id })) }) });
    expect(await new TrackedService(del.client, {} as any, cfg()).removeMany('u', Array.from({ length: 250 }, (_, i) => `id-${i}`))).toBe(250);
    expect(del.calls.map((c) => c.filters.find((f) => f[0] === 'id')![1].length)).toEqual([100, 100, 50]);
  });
  it('the limit defaults to 10,000 and TRACKED_MAX_PER_USER changes it', () => {
    expect(new TrackedService({} as any, {} as any, cfg()).maxPerUser).toBe(10000);
    expect(new TrackedService({} as any, {} as any, cfg({ TRACKED_MAX_PER_USER: '250' })).maxPerUser).toBe(250);
  });
});

const tr = (i: number): TrackedRow => ({ id: `t-${i}`, user_id: 'u', asin: asin(i), marketplace_id: 'UK', label: null, product_id: null });
const live = (a: string) => ({ asin: a, status: 'OK' as const, source: 'live' as const, error: null, row: { title: `T ${a}`, current_price: 10, current_buy_box: 12, current_sales_rank: 500, currency: 'GBP', raw_provider_data: { competitive_summary_digest: { buyBoxPrice: 12, lowestNewPrice: 10, buyBoxStatus: 'LOST', buyBoxSellerId: 'X', ourPrice: 11 } } } });
const prods = (c: Call) => ({ rows: (c.filters.find((f) => Array.isArray(f[1]))?.[1] ?? []).map((a: string) => ({ id: `p-${a}`, asin: a })) });

describe('the refresh at scale', () => {
  it('works in chunks of 100, oldest first, saving as it goes, and reports progress', async () => {
    const { client, calls } = fake({ products: prods });
    const sizes: string[][] = [];
    const seen: any[] = [];
    let svc!: TrackedService;
    svc = new TrackedService(client, { lookupMany: async (a: string[]) => { sizes.push(a); seen.push(svc.getRefreshProgress()); return a.map(live); } } as any, cfg());
    expect(await svc.refreshRows(Array.from({ length: 250 }, (_, i) => tr(i + 1)))).toEqual({ checked: 250, failed: 0 });
    expect(sizes.map((s) => s.length)).toEqual([100, 100, 50]);
    expect(sizes[0][0]).toBe(asin(1));
    expect(seen).toEqual([{ running: true, done: 0, total: 250 }, { running: true, done: 100, total: 250 }, { running: true, done: 200, total: 250 }]);
    expect(svc.getRefreshProgress()).toEqual({ running: false, done: 250, total: 250 });
    expect(calls.filter((c) => c.table === 'price_history' && c.op === 'insert')).toHaveLength(3);
    expect(calls.filter((c) => c.table === 'tracked_products' && c.op === 'update')).toHaveLength(250);
    expect(calls.find((c) => c.op === 'update')!.payload).toMatchObject({ title: `T ${asin(1)}`, buy_box_price: 12, sales_rank: 500, currency: 'GBP', our_price: 11 });
  });
  it('a run that keeps making progress is never judged stuck, however long it takes in total', async () => {
    const { client } = fake({ products: prods });
    const realNow = Date.now; let offset = 0; Date.now = () => realNow() + offset;
    try {
      const seen: boolean[] = [];
      let svc!: TrackedService;
      svc = new TrackedService(client, { lookupMany: async (a: string[]) => { offset += 20 * 60 * 1000; seen.push(svc.isRefreshing()); return a.map(live); } } as any, cfg());
      await svc.refreshRows(Array.from({ length: 250 }, (_, i) => tr(i + 1)));
      expect(seen).toEqual([true, true, true]); // 60 minutes in total, but never 30 without progress
    } finally { Date.now = realNow; }
  });
  it('the scheduled refresh picks up only ASINs not checked recently, never-checked and oldest first; a forced one takes all', async () => {
    const a = fake({ tracked_products: () => ({ rows: [] }) });
    await new TrackedService(a.client, {} as any, cfg()).startRefreshAll();
    const load = a.calls.find((c) => !c.head)!;
    expect(load.ors[0]).toMatch(/^last_checked_at\.is\.null,last_checked_at\.lt\.\d{4}-/);
    expect(load.orders[0]).toEqual(['last_checked_at', { ascending: true, nullsFirst: true }]);
    const b = fake({ tracked_products: () => ({ rows: [tr(1)] }) });
    expect(await new TrackedService(b.client, { lookupMany: async () => [] } as any, cfg()).startRefreshAll(false)).toMatchObject({ started: true, queued: 1 });
    expect(b.calls.find((c) => !c.head)!.ors).toEqual([]);
  });
  it('says everything is up to date (not "nothing tracked") when all were checked recently', async () => {
    const { client } = fake({ tracked_products: (c) => (c.head ? { count: 5 } : { rows: [] }) });
    expect((await new TrackedService(client, {} as any, cfg()).startRefreshAll()).reason).toMatch(/within the last 20 hours/);
  });
});
