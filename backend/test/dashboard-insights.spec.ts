import { BadRequestException } from '@nestjs/common';
import { DashboardInsightsService, INSIGHT_KEYS, NEAR_MISS_GAP } from '../src/modules/dashboard/dashboard-insights.service';
import { DashboardController } from '../src/modules/dashboard/dashboard.controller';
import { buyBoxSellerFromRow, lowestNewPriceFromRow } from '../src/modules/tracked/snapshot';

type Call = { head: boolean; ops: string[]; orders: [string, any][]; limit?: number };

function fake(handler: (c: Call) => { rows?: any[]; count?: number; error?: { message: string } }, rpcs: Record<string, (args: any) => { data?: any; error?: { message: string } }> = {}) {
  const calls: Call[] = [];
  const rpcCalls: { name: string; args: any }[] = [];
  const from = () => {
    const call: Call = { head: false, ops: [], orders: [] };
    const rec = (name: string) => (...a: unknown[]) => { call.ops.push(`${name}(${a.map((x) => JSON.stringify(x)).join(',')})`); return b; };
    const b: any = {
      select: (_c?: string, o?: any) => { if (o?.head) call.head = true; return b; },
      eq: rec('eq'), gt: rec('gt'), lte: rec('lte'), not: rec('not'),
      order: (k: string, o?: any) => { call.orders.push([k, o]); return b; },
      limit: (n: number) => { call.limit = n; return b; },
      then: (resolve: any) => { calls.push(call); const r = handler(call); resolve({ data: r.rows ?? (call.head ? null : []), count: r.count ?? null, error: r.error ?? null }); },
    };
    return b;
  };
  const rpc = async (name: string, args: any) => { rpcCalls.push({ name, args }); return rpcs[name] ? rpcs[name](args) : { data: [], error: null }; };
  return { client: { from, rpc } as any, calls, rpcCalls };
}

const row = (i: number, extra: Record<string, unknown> = {}) => ({ id: `id-${i}`, asin: `B00000000${i}`, marketplace_id: 'UK', label: null, title: `Item ${i}`, our_price: 5, buy_box_price: 4, sales_rank: i, currency: 'GBP', last_status: 'LOST', last_checked_at: '2026-10-20T06:00:00Z', last_error: null, created_at: '2026-10-01T00:00:00Z', buy_box_seller_id: 'SELLER1', ...extra });

describe('insight counts', () => {
  it('counts every insight with its own filter, plus how many listings are the lowest priced', async () => {
    const { client, calls } = fake((c) => ({ count: c.ops.some((o) => o.includes('is_lowest')) ? 4 : c.ops.length }));
    const counts = await new DashboardInsightsService(client).counts('u');
    expect(Object.keys(counts).sort()).toEqual([...INSIGHT_KEYS, 'lowest'].sort());
    expect(counts.lowest).toBe(4);
    const opsFor = (k: string) => calls.find((c) => c.head && c.ops.join('|') === ({
      above: 'eq("user_id","u")|gt("gap",0)',
    } as Record<string, string>)[k]);
    expect(opsFor('above')).toBeDefined();
    expect(calls.every((c) => c.head && c.ops[0] === 'eq("user_id","u")')).toBe(true); // always scoped to this person
    expect(calls.some((c) => c.ops.includes(`lte("gap",${NEAR_MISS_GAP})`))).toBe(true);
    expect(calls.some((c) => c.ops.includes('eq("last_status","NO_BUY_BOX")'))).toBe(true);
    expect(calls.some((c) => c.ops.includes('eq("last_status","WON")'))).toBe(true);
    expect(calls.some((c) => c.ops.includes('not("last_error","is",null)'))).toBe(true);
    expect(calls.some((c) => c.ops.includes('eq("buy_box_seller_id","A3P5ROKL5A1OLE")'))).toBe(true); // Amazon itself
  });
  it('a database problem is an error, not silently zero', async () => {
    const { client } = fake(() => ({ error: { message: 'column tracked_products.gap does not exist' } }));
    await expect(new DashboardInsightsService(client).counts('u')).rejects.toThrow(/does not exist/);
  });
});

describe('insight lists', () => {
  it.each([
    ['above', ['gap', { ascending: false }]],
    ['near', ['gap', { ascending: true }]],
    ['amazon', ['sales_rank', { ascending: true, nullsFirst: false }]],
    ['best', ['sales_rank', { ascending: true, nullsFirst: false }]],
    ['failed', ['last_checked_at', { ascending: false }]],
  ] as const)('%s is ordered the useful way, capped, and scoped to the person', async (key, firstOrder) => {
    const { client, calls } = fake((c) => (c.head ? { count: 42 } : { rows: [row(1), row(2)] }));
    const res = await new DashboardInsightsService(client).list('u', key, 5);
    expect(res.count).toBe(42);
    expect(res.items).toHaveLength(2);
    const data = calls.find((c) => !c.head)!;
    expect(data.orders[0]).toEqual(firstOrder);
    expect(data.limit).toBe(5);
    expect(data.ops[0]).toBe('eq("user_id","u")');
  });
  it('items carry who holds the Buy Box, and unknown prices stay null', async () => {
    const { client } = fake((c) => (c.head ? { count: 1 } : { rows: [row(1, { buy_box_seller_id: null, our_price: null })] }));
    const { items } = await new DashboardInsightsService(client).list('u', 'nobb');
    expect(items[0]).toMatchObject({ asin: 'B000000001', buyBoxSellerId: null, ourPrice: null, buyBoxPrice: 4 });
  });
});

describe('Buy Box trend', () => {
  it('maps the database rows (numbers may arrive as text) and passes the person and range', async () => {
    const { client, rpcCalls } = fake(() => ({}), { tracked_buybox_trend: () => ({ data: [{ day: '2026-10-19', won: '30', lost: 70 }, { day: '2026-10-20T00:00:00Z', won: 35, lost: '65' }] }) });
    expect(await new DashboardInsightsService(client).trend('u', 30)).toEqual([{ day: '2026-10-19', won: 30, lost: 70 }, { day: '2026-10-20', won: 35, lost: 65 }]);
    expect(rpcCalls[0]).toEqual({ name: 'tracked_buybox_trend', args: { p_user: 'u', p_days: 30 } });
  });
  it('only 7, 14 and 30 days are allowed — anything else means 14', async () => {
    const { client, rpcCalls } = fake(() => ({}));
    const svc = new DashboardInsightsService(client);
    for (const d of [7, 14, 30, 5, 99999, NaN]) await svc.trend('u', d);
    expect(rpcCalls.map((c) => c.args.p_days)).toEqual([7, 14, 30, 14, 14, 14]);
  });
  it('an error is reported (e.g. migration 0008 not run yet)', async () => {
    const { client } = fake(() => ({}), { tracked_buybox_trend: () => ({ error: { message: 'function does not exist' } }) });
    await expect(new DashboardInsightsService(client).trend('u', 14)).rejects.toThrow(/does not exist/);
  });
});

describe('top competitors', () => {
  it('maps sellers, marks Amazon itself, and converts counts to numbers', async () => {
    const { client, rpcCalls } = fake(() => ({}), { tracked_buybox_holders: () => ({ data: [{ seller_id: 'A3P5ROKL5A1OLE', asins: '120' }, { seller_id: 'SELLER9', asins: 40 }] }) });
    expect(await new DashboardInsightsService(client).competitors('u')).toEqual([
      { sellerId: 'A3P5ROKL5A1OLE', asins: 120, isAmazon: true },
      { sellerId: 'SELLER9', asins: 40, isAmazon: false },
    ]);
    expect(rpcCalls[0].args).toEqual({ p_user: 'u', p_limit: 8 });
  });
});

describe('DashboardController', () => {
  const svc = (insights: any) => new DashboardController({ summary: async () => ({}) } as any, insights);
  it('rejects an unknown insight, and caps the list size', async () => {
    const list = jest.fn(async () => ({ key: 'above', count: 0, items: [] }));
    const c = svc({ list });
    expect(() => c.insight('drop table', undefined, { user: { id: 'u' } })).toThrow(BadRequestException);
    await c.insight('above', '999', { user: { id: 'u' } });
    await c.insight('near', undefined, { user: { id: 'u' } });
    expect(list.mock.calls.map((x: any[]) => [x[1], x[2]])).toEqual([['above', 25], ['near', 10]]);
  });
});

describe('what a check saves about the Buy Box holder and the lowest price', () => {
  const row = (digest: any) => ({ current_price: 1, current_buy_box: 1, current_sales_rank: 1, currency: 'GBP', category: null, raw_provider_data: { competitive_summary_digest: digest } }) as any;
  it('reads them from the Amazon summary, and is null when missing', () => {
    expect(buyBoxSellerFromRow(row({ buyBoxSellerId: 'S1', lowestNewPrice: 9.99 }))).toBe('S1');
    expect(lowestNewPriceFromRow(row({ buyBoxSellerId: 'S1', lowestNewPrice: 9.99 }))).toBe(9.99);
    expect(buyBoxSellerFromRow(row({}))).toBeNull();
    expect(lowestNewPriceFromRow(row({ lowestNewPrice: 'abc' }))).toBeNull();
    expect(buyBoxSellerFromRow({ ...row({}), raw_provider_data: undefined })).toBeNull();
  });
});
