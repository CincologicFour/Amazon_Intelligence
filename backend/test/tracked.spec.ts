import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TrackedService } from '../src/modules/tracked/tracked.service';
import { TrackedCronController } from '../src/modules/tracked/tracked-cron';
import { buildSnapshotRows, ourPriceFromRow, statusFromRow } from '../src/modules/tracked/snapshot';

const NOW = new Date('2026-10-08T06:00:00Z');

describe('buildSnapshotRows', () => {
  const row = {
    current_price: 11, current_buy_box: 12.5, current_sales_rank: 4200, currency: 'GBP', category: 'Beauty',
    raw_provider_data: { competitive_summary_digest: { buyBoxPrice: 12.5, lowestNewPrice: 11.99, buyBoxStatus: 'WON', buyBoxSellerId: 'ME' } },
  };

  it('writes Buy Box + lowest-new prices, the rank, and a Buy Box row that says we won', () => {
    const s = buildSnapshotRows('p1', row, 'UK', NOW, 'SPAPI');
    expect(s.price.map((p) => [p.price_type, p.price])).toEqual([['BUY_BOX', 12.5], ['NEW', 11.99]]);
    expect(s.rank).toEqual([expect.objectContaining({ sales_rank: 4200, category: 'Beauty' })]);
    expect(s.buyBox[0]).toMatchObject({ price: 12.5, we_won: true, is_amazon: false });
  });

  it('never saves a missing price or rank as zero', () => {
    const s = buildSnapshotRows('p1', { ...row, current_buy_box: null, current_sales_rank: null, raw_provider_data: undefined, current_price: null }, 'UK', NOW, 'SPAPI');
    expect(s.price).toEqual([]);
    expect(s.rank).toEqual([]);
    expect(s.buyBox).toEqual([]);
  });

  it('flags Amazon itself holding the Buy Box, and we_won null when we cannot tell', () => {
    const s = buildSnapshotRows('p1', { ...row, raw_provider_data: { competitive_summary_digest: { buyBoxPrice: 9, buyBoxStatus: 'UNKNOWN', buyBoxSellerId: 'A3P5ROKL5A1OLE' } } }, 'UK', NOW, 'SPAPI');
    expect(s.buyBox[0]).toMatchObject({ is_amazon: true, we_won: null });
  });

  it('falls back to current_price as the "new" price when there is no competitive summary (non-SP-API provider)', () => {
    const s = buildSnapshotRows('p1', { ...row, raw_provider_data: undefined }, 'UK', NOW, 'RAPIDAPI');
    expect(s.price.find((p) => p.price_type === 'NEW')?.price).toBe(11);
  });

  it('statusFromRow defaults to UNKNOWN', () => {
    expect(statusFromRow({ ...row, raw_provider_data: undefined })).toBe('UNKNOWN');
    expect(statusFromRow(row)).toBe('WON');
  });
});

/** Records every operation and returns configured data per table. */
function fakeSupabase(config: Record<string, { rows?: any[]; error?: { message: string }; count?: number }>) {
  const ops: { table: string; op: string; payload?: any; filters: any[] }[] = [];
  const from = (table: string) => {
    const state: any = { table, op: 'select', filters: [] };
    const builder: any = {
      select: () => builder,
      insert: (payload: any) => { state.op = 'insert'; state.payload = payload; return builder; },
      update: (payload: any) => { state.op = 'update'; state.payload = payload; return builder; },
      delete: () => { state.op = 'delete'; return builder; },
      eq: (k: string, v: any) => { state.filters.push([k, v]); return builder; },
      in: (k: string, v: any) => { state.filters.push([k, v]); return builder; },
      is: () => builder,
      not: () => builder,
      ilike: () => builder,
      or: () => builder,
      order: () => builder,
      range: () => builder,
      limit: () => builder,
      then: (resolve: any) => {
        ops.push({ table, op: state.op, payload: state.payload, filters: state.filters });
        const c = config[`${table}:${state.op}`] ?? config[table] ?? {};
        resolve({ data: c.rows ?? [], error: c.error ?? null, count: c.count ?? (c.rows ?? []).length });
      },
    };
    return builder;
  };
  return { client: { from, rpc: async () => ({ data: [], error: null }) } as any, ops };
}

function liveResult(asin: string, over: any = {}) {
  return {
    asin, status: 'OK' as const, source: 'live' as const, error: null,
    row: { current_price: 10, current_buy_box: 12, current_sales_rank: 500, currency: 'GBP', category: 'Home',
      raw_provider_data: { competitive_summary_digest: { buyBoxPrice: 12, lowestNewPrice: 10, buyBoxStatus: 'LOST', buyBoxSellerId: 'X' } }, ...over },
  };
}

const config = { get: (k: string) => (k === 'AMAZON_DATA_PROVIDER' ? 'SPAPI' : undefined) } as any;

describe('TrackedService.add', () => {
  it('splits valid, duplicate and invalid ASINs and only inserts the new ones', async () => {
    const { client, ops } = fakeSupabase({
      'tracked_products:select': { rows: [{ asin: 'B000000001' }] },
      'tracked_products:insert': { rows: [{ id: 't2', user_id: 'u', asin: 'B000000002', marketplace_id: 'UK', label: null, product_id: null }] },
    });
    const products: any = { lookupMany: async () => [] };
    const svc = new TrackedService(client, products, config);
    const res = await svc.add('u', ['b000000001', 'B000000002', 'nonsense'], 'UK');
    expect(res).toEqual({ added: 1, duplicates: ['B000000001'], invalid: ['nonsense'] });
    const insert = ops.find((o) => o.op === 'insert' && o.table === 'tracked_products')!;
    expect(insert.payload).toHaveLength(1);
    expect(insert.payload[0]).toMatchObject({ user_id: 'u', asin: 'B000000002' });
  });

  it('accepts a pasted Amazon URL', async () => {
    const { client, ops } = fakeSupabase({ 'tracked_products:insert': { rows: [{ id: 't', user_id: 'u', asin: 'B07XJ8C8F5', marketplace_id: 'UK', label: null, product_id: null }] } });
    await new TrackedService(client, { lookupMany: async () => [] } as any, config).add('u', ['https://www.amazon.co.uk/dp/B07XJ8C8F5?ref=x']);
    expect(ops.find((o) => o.op === 'insert')!.payload[0].asin).toBe('B07XJ8C8F5');
  });

  it('rejects input with no valid ASINs', async () => {
    const { client } = fakeSupabase({});
    await expect(new TrackedService(client, {} as any, config).add('u', ['nope'])).rejects.toThrow(BadRequestException);
  });

  it('refuses to go past the per-user limit', async () => {
    const existing = Array.from({ length: 200 }, (_, i) => ({ asin: `B${String(i).padStart(9, '0')}` }));
    const { client } = fakeSupabase({ 'tracked_products:select': { rows: existing } });
    const capped = { get: (k: string) => (k === 'TRACKED_MAX_PER_USER' ? '200' : undefined) } as any;
    await expect(new TrackedService(client, {} as any, capped).add('u', ['B999999999'])).rejects.toThrow(/up to 200/);
  });
});

describe('TrackedService.refreshRows', () => {
  const tracked = (id: string, asin: string) => ({ id, user_id: 'u', asin, marketplace_id: 'UK', label: null, product_id: null });

  it('fetches once per distinct ASIN, saves snapshots, and updates each tracked row', async () => {
    const { client, ops } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] } });
    let lookups: string[][] = [];
    const products: any = { lookupMany: async (asins: string[]) => { lookups.push(asins); return asins.map((a) => liveResult(a)); } };
    const svc = new TrackedService(client, products, config);

    // two people tracking the same ASIN -> one live fetch, one snapshot
    const result = await svc.refreshRows([tracked('t1', 'B000000001'), { ...tracked('t2', 'B000000001'), user_id: 'u2' }]);

    expect(result).toEqual({ checked: 2, failed: 0 });
    expect(lookups).toEqual([['B000000001']]);
    const price = ops.find((o) => o.table === 'price_history' && o.op === 'insert')!;
    expect(price.payload).toHaveLength(2); // BUY_BOX + NEW, once — not duplicated per tracker
    expect(ops.filter((o) => o.table === 'tracked_products' && o.op === 'update')).toHaveLength(2);
    expect(ops.find((o) => o.table === 'sales_rank_history')).toBeDefined();
    expect(ops.find((o) => o.table === 'buy_box_history')!.payload[0]).toMatchObject({ we_won: false });
    expect(svc.isRefreshing()).toBe(false);
  });

  it('records the reason on a row that failed and still processes the others', async () => {
    const { client, ops } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }, { id: 'p2', asin: 'B000000002' }] } });
    const products: any = {
      lookupMany: async () => [liveResult('B000000001'), { asin: 'B000000002', status: 'NOT_FOUND', source: 'live', row: null, error: 'Not found in this marketplace' }],
    };
    const result = await new TrackedService(client, products, config).refreshRows([tracked('t1', 'B000000001'), tracked('t2', 'B000000002')]);
    expect(result).toEqual({ checked: 1, failed: 1 });
    const failedUpdate = ops.find((o) => o.op === 'update' && o.filters.some((f) => f[1] === 't2'))!;
    expect(failedUpdate.payload.last_error).toBe('Not found in this marketplace');
  });

  it('marks every row failed (not crashed) when the whole lookup throws', async () => {
    const { client, ops } = fakeSupabase({ 'products:select': { rows: [] } });
    const products: any = { lookupMany: async () => { throw new Error('SP-API unavailable'); } };
    const result = await new TrackedService(client, products, config).refreshRows([tracked('t1', 'B000000001')]);
    expect(result).toEqual({ checked: 0, failed: 1 });
    expect(ops.find((o) => o.op === 'update')!.payload.last_error).toBe('SP-API unavailable');
  });

  it('does not start a second refresh while one is running', async () => {
    const { client } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const products: any = { lookupMany: async (asins: string[]) => { await gate; return asins.map((a) => liveResult(a)); } };
    const svc = new TrackedService(client, products, config);
    const first = svc.refreshRows([tracked('t1', 'B000000001')]);
    expect(svc.isRefreshing()).toBe(true);
    expect(await svc.refreshRows([tracked('t1', 'B000000001')])).toBeNull();
    release();
    await first;
    expect(svc.isRefreshing()).toBe(false);
  });
});

describe('TrackedCronController', () => {
  const svc: any = { startRefreshAll: jest.fn(async () => ({ started: true, queued: 3, alreadyRunning: false })) };
  const ctrl = (secret?: string) => new TrackedCronController(svc, { get: () => secret } as any, { start: () => ({ started: true }) } as any);
  beforeEach(() => svc.startRefreshAll.mockClear());

  it('refuses everything when no CRON_SECRET is configured', async () => {
    await expect(ctrl(undefined).run('anything')).rejects.toThrow(ForbiddenException);
  });
  it('refuses a wrong or missing secret, without starting anything', async () => {
    await expect(ctrl('right').run('wrong')).rejects.toThrow(ForbiddenException);
    await expect(ctrl('right').run(undefined)).rejects.toThrow(ForbiddenException);
    expect(svc.startRefreshAll).not.toHaveBeenCalled();
  });
  it('starts a refresh for the right secret and says how many ASINs were queued', async () => {
    expect(await ctrl('right').run('right')).toEqual({ success: true, started: true, queued: 3, message: 'Tracking refresh started for 3 ASIN(s)' });
  });
  it('says so, not "started", when nothing is being tracked', async () => {
    svc.startRefreshAll.mockResolvedValueOnce({ started: false, queued: 0, alreadyRunning: false, reason: 'Nothing is being tracked yet — add ASINs on the Tracked Products page first.' });
    const res = await ctrl('right').run('right');
    expect(res).toMatchObject({ started: false, queued: 0 });
    expect(res.message).toMatch(/Nothing is being tracked/);
  });
  it('reports a refresh that is already running', async () => {
    svc.startRefreshAll.mockResolvedValueOnce({ started: false, queued: 0, alreadyRunning: true });
    expect(await ctrl('right').run('right')).toMatchObject({ started: false, message: 'Refresh already running' });
  });
  it('lets a failure to read the watchlist surface as an error instead of a fake success', async () => {
    svc.startRefreshAll.mockRejectedValueOnce(new Error('Could not load tracked products: relation does not exist'));
    await expect(ctrl('right').run('right')).rejects.toThrow(/relation does not exist/);
  });
});

describe('TrackedService.startRefreshAll', () => {
  const row = { id: 't1', user_id: 'u', asin: 'B000000001', marketplace_id: 'UK', label: null, product_id: null };

  it('says so when nothing is tracked', async () => {
    const { client } = fakeSupabase({ tracked_products: { rows: [] } });
    const res = await new TrackedService(client, { lookupMany: async () => [] } as any, config).startRefreshAll();
    expect(res).toMatchObject({ started: false, queued: 0, alreadyRunning: false });
    expect(res.reason).toMatch(/Nothing is being tracked/);
  });

  it('throws on a database problem (e.g. the table was never created)', async () => {
    const { client } = fakeSupabase({ tracked_products: { error: { message: 'relation "tracked_products" does not exist' } } });
    await expect(new TrackedService(client, {} as any, config).startRefreshAll()).rejects.toThrow(/does not exist/);
  });

  it('starts in the background and reports the queued count', async () => {
    const { client } = fakeSupabase({ tracked_products: { rows: [row, { ...row, id: 't2', asin: 'B000000002' }] }, 'products:select': { rows: [] } });
    const products: any = { lookupMany: async (asins: string[]) => asins.map((a) => liveResult(a)) };
    expect(await new TrackedService(client, products, config).startRefreshAll()).toEqual({ started: true, queued: 2, alreadyRunning: false });
  });

  it('reports alreadyRunning while a refresh is in progress', async () => {
    const { client } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] }, tracked_products: { rows: [row] } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const products: any = { lookupMany: async (asins: string[]) => { await gate; return asins.map((a) => liveResult(a)); } };
    const svc = new TrackedService(client, products, config);
    const first = svc.refreshRows([row]);
    expect(await svc.startRefreshAll()).toEqual({ started: false, queued: 0, alreadyRunning: true });
    release();
    await first;
  });

  it('does not let one hung refresh block every future one (a run with no progress for 30+ minutes counts as dead)', async () => {
    const { client } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] }, tracked_products: { rows: [row] } });
    const hung: any = { lookupMany: () => new Promise(() => undefined) }; // never returns
    const svc = new TrackedService(client, hung, config);
    void svc.refreshRows([row]);
    expect(svc.isRefreshing()).toBe(true);

    const realNow = Date.now;
    Date.now = () => realNow() + 31 * 60 * 1000;
    try {
      expect(svc.isRefreshing()).toBe(false);
      (svc as any).products = { lookupMany: async (asins: string[]) => asins.map((a) => liveResult(a)) };
      expect(await svc.refreshRows([row])).toEqual({ checked: 1, failed: 0 });
    } finally {
      Date.now = realNow;
    }
  });
});

describe('our (Vitapoint) price on tracked products', () => {
  const tracked = { id: 't1', user_id: 'u', asin: 'B000000001', marketplace_id: 'UK', label: null, product_id: null };
  const withOurPrice = (ourPrice: number | null, status = 'LOST') => liveResult('B000000001', {
    raw_provider_data: { competitive_summary_digest: { buyBoxPrice: 12, lowestNewPrice: 10, buyBoxStatus: status, buyBoxSellerId: 'X', ourPrice } },
  });

  it('ourPriceFromRow reads our offer price, and is null when we have none or cannot tell', () => {
    expect(ourPriceFromRow(withOurPrice(12.49).row as any)).toBe(12.49);
    expect(ourPriceFromRow(withOurPrice(null).row as any)).toBeNull();
    expect(ourPriceFromRow({ ...withOurPrice(1).row, raw_provider_data: undefined } as any)).toBeNull();
  });

  it('a refresh saves our price on the tracked row', async () => {
    const { client, ops } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] } });
    const products: any = { lookupMany: async () => [withOurPrice(12.49)] };
    await new TrackedService(client, products, config).refreshRows([tracked]);
    const update = ops.find((o) => o.table === 'tracked_products' && o.op === 'update')!;
    expect(update.payload).toMatchObject({ our_price: 12.49, last_status: 'LOST', last_error: null });
  });

  it('clears our price (rather than keeping a stale one) when we no longer have an offer', async () => {
    const { client, ops } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] } });
    await new TrackedService(client, { lookupMany: async () => [withOurPrice(null)] } as any, config).refreshRows([tracked]);
    expect(ops.find((o) => o.table === 'tracked_products' && o.op === 'update')!.payload.our_price).toBeNull();
  });

  it('a failed check leaves the last known our price alone', async () => {
    const { client, ops } = fakeSupabase({ 'products:select': { rows: [{ id: 'p1', asin: 'B000000001' }] } });
    const failing: any = { lookupMany: async () => [{ asin: 'B000000001', status: 'ERROR', source: 'live', row: null, error: 'boom' }] };
    await new TrackedService(client, failing, config).refreshRows([tracked]);
    expect(ops.find((o) => o.op === 'update')!.payload).not.toHaveProperty('our_price');
  });
});

describe('TrackedService.removeMany', () => {
  it('deletes only the caller\'s rows, in one query, and returns how many were removed', async () => {
    const { client, ops } = fakeSupabase({ 'tracked_products:delete': { rows: [{ id: 'a' }, { id: 'b' }] } });
    const removed = await new TrackedService(client, {} as any, config).removeMany('user-1', ['a', 'b', 'a']);
    expect(removed).toBe(2);
    const del = ops.filter((o) => o.op === 'delete');
    expect(del).toHaveLength(1);
    expect(del[0].filters).toEqual([['id', ['a', 'b']], ['user_id', 'user-1']]); // de-duplicated, and scoped to the user
  });
  it('does nothing for an empty selection', async () => {
    const { client, ops } = fakeSupabase({});
    expect(await new TrackedService(client, {} as any, config).removeMany('u', [])).toBe(0);
    expect(ops).toHaveLength(0);
  });
  it('throws a clear error if the delete fails', async () => {
    const { client } = fakeSupabase({ 'tracked_products:delete': { error: { message: 'db down' } } });
    await expect(new TrackedService(client, {} as any, config).removeMany('u', ['a'])).rejects.toThrow(/db down/);
  });
});
