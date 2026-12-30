import { TrackedService } from '../src/modules/tracked/tracked.service';
import { DashboardService } from '../src/modules/dashboard/dashboard.service';

type Call = { table: string; head: boolean; filters: [string, any][]; gts: [string, number][]; ors: string[]; limit?: number; orders: [string, any][]; isNull: string[]; notNull: string[] };

function fake(handler: (c: Call) => { rows?: any[]; count?: number; error?: { message: string } }) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, head: false, filters: [], gts: [], ors: [], orders: [], isNull: [], notNull: [] };
    const b: any = {
      select: (_c?: string, o?: any) => { if (o?.head) call.head = true; return b; },
      eq: (k: string, v: any) => { call.filters.push([k, v]); return b; },
      gt: (k: string, v: number) => { call.gts.push([k, v]); return b; },
      or: (f: string) => { call.ors.push(f); return b; },
      is: (k: string) => { call.isNull.push(k); return b; },
      not: (k: string) => { call.notNull.push(k); return b; },
      ilike: () => b,
      order: (k: string, o?: any) => { call.orders.push([k, o]); return b; },
      limit: (n: number) => { call.limit = n; return b; },
      then: (resolve: any) => { calls.push(call); const r = handler(call); resolve({ data: r.rows ?? (call.head ? null : []), count: r.count ?? null, error: r.error ?? null }); },
    };
    return b;
  };
  return { client: { from } as any, calls };
}
const cfg = { get: () => undefined } as any;
const row = (i: number, ours: number, bb: number) => ({ id: `id-${i}`, asin: `B00000000${i}`, marketplace_id: 'UK', label: null, title: `Item ${i}`, our_price: ours, buy_box_price: bb, sales_rank: i, currency: 'GBP', last_status: 'LOST', last_checked_at: '2026-10-20T06:00:00Z', last_error: null, created_at: '2026-10-01T00:00:00Z' });

describe('TrackedService.dashboardSummary', () => {
  it('reports status counts, the dearest-vs-Buy-Box list, freshness and refresh state', async () => {
    const { client, calls } = fake((c) => {
      if (c.head) {
        if (c.gts.length) return { count: 12 };
        if (c.ors.some((o) => o.startsWith('last_checked_at.is.null'))) return { count: 40 };
        const status = c.filters.find((f) => f[0] === 'last_status')?.[1];
        if (status === 'WON') return { count: 30 };
        if (status === 'LOST') return { count: 50 };
        if (status === 'NO_BUY_BOX') return { count: 5 };
        if (c.ors.some((o) => o.includes('last_status.is.null'))) return { count: 3 };
        if (c.isNull.includes('last_checked_at')) return { count: 7 };
        if (c.notNull.includes('last_error')) return { count: 2 };
        return { count: 95 };
      }
      if (c.gts.length) return { rows: [row(1, 9, 5), row(2, 7, 6)] };
      return { rows: [{ last_checked_at: '2026-10-20T06:31:00Z' }] };
    });
    const s = await new TrackedService(client, {} as any, cfg).dashboardSummary('u');
    expect(s.total).toBe(95);
    expect(s.counts).toEqual({ won: 30, lost: 50, noBuyBox: 5, unknown: 3, unchecked: 7, failed: 2 });
    expect(s.aboveBuyBox.count).toBe(12);
    expect(s.aboveBuyBox.top.map((i) => i.asin)).toEqual(['B000000001', 'B000000002']);
    expect(s.aboveBuyBox.top[0]).toMatchObject({ ourPrice: 9, buyBoxPrice: 5 });
    expect(s.freshness).toEqual({ lastCheckedAt: '2026-10-20T06:31:00Z', dueForCheck: 40, staleHours: 20 });
    expect(s.refresh).toEqual({ running: false, done: 0, total: 0 });
    expect(s.max).toBe(10000);
    const top = calls.find((c) => !c.head && c.gts.length)!;
    expect(top.orders[0]).toEqual(['gap', { ascending: false }]);
    expect(top.limit).toBe(8);
    expect(calls.every((c) => c.filters.some((f) => f[0] === 'user_id' && f[1] === 'u'))).toBe(true);
  });

  it('an empty watchlist gives zeros and no latest-check date', async () => {
    const { client } = fake((c) => (c.head ? { count: 0 } : { rows: [] }));
    const s = await new TrackedService(client, {} as any, cfg).dashboardSummary('u');
    expect(s.total).toBe(0);
    expect(s.freshness.lastCheckedAt).toBeNull();
    expect(s.aboveBuyBox).toEqual({ count: 0, top: [] });
  });

  it('a database problem is an error, not silently zero', async () => {
    const { client } = fake(() => ({ error: { message: 'column tracked_products.gap does not exist' } }));
    await expect(new TrackedService(client, {} as any, cfg).dashboardSummary('u')).rejects.toThrow(/does not exist/);
  });
});

describe('DashboardService', () => {
  const usage = { plan: 'FREE', used: { asinLookups: 1, aiAnalyses: 0 } } as any;
  const counts = { above: 3, near: 1, amazon: 2, nobb: 0, failed: 0, best: 9, lowest: 4 } as any;
  const ok = (over: Record<string, unknown> = {}) =>
    new DashboardService(
      { dashboardSummary: async () => ({ total: 3 }) } as any,
      { getUsage: async () => usage } as any,
      { counts: async () => counts } as any,
    ) && new DashboardService(
      ({ dashboardSummary: async () => ({ total: 3 }), ...over }) as any,
      { getUsage: async () => usage } as any,
      { counts: async () => counts } as any,
    );

  it('combines all three sections', async () => {
    expect(await ok().summary('u')).toEqual({ tracked: { total: 3 }, usage, insights: counts, errors: {} });
  });
  it('if one section fails, the others still load and the failure is reported for that card', async () => {
    expect(await ok({ dashboardSummary: async () => { throw new Error('boom'); } }).summary('u')).toEqual({ tracked: null, usage, insights: counts, errors: { tracked: 'boom' } });
    const svc = new DashboardService({ dashboardSummary: async () => ({ total: 1 }) } as any, { getUsage: async () => { throw new Error('no plan'); } } as any, { counts: async () => { throw new Error('no gap column'); } } as any);
    expect(await svc.summary('u')).toEqual({ tracked: { total: 1 }, usage: null, insights: null, errors: { usage: 'no plan', insights: 'no gap column' } });
  });
});
