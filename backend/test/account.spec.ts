import { AccountService } from '../src/modules/account/account.service';

function fakeSupabase(tables: Record<string, any>) {
  return {
    from: (name: string) => {
      const t = tables[name] ?? {};
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        gte: () => builder,
        order: () => builder,
        limit: () => builder,
        single: async () => ({ data: t.single }),
        then: (resolve: any) => resolve({ data: t.rows ?? [], error: t.error ?? null }),
      };
      return builder;
    },
  } as any;
}

describe('AccountService.getUsage', () => {
  it('sums usage by action and buckets them into the two limit categories', async () => {
    const supabase = fakeSupabase({
      profiles: { single: { plan: 'STARTER' } },
      plan_limits: { single: { asin_lookups_per_month: 100, ai_analyses_per_month: 50 } },
      usage_records: {
        rows: [
          { action: 'ASIN_LOOKUP' }, { action: 'ASIN_LOOKUP' }, { action: 'PRODUCT_FINDER' },
          { action: 'AI_ANALYSIS' }, { action: 'LISTING_OPTIMIZATION' }, { action: 'LISTING_OPTIMIZATION' },
        ],
      },
    });
    const svc = new AccountService(supabase);
    const usage = await svc.getUsage('user-1');
    expect(usage.plan).toBe('STARTER');
    expect(usage.limits).toEqual({ asinLookups: 100, aiAnalyses: 50 });
    expect(usage.used).toEqual({ asinLookups: 3, aiAnalyses: 3 });
    expect(usage.byAction.ASIN_LOOKUP).toBe(2);
    expect(usage.byAction.LISTING_OPTIMIZATION).toBe(2);
  });

  it('defaults to FREE plan and zero limits when nothing is set up yet', async () => {
    const supabase = fakeSupabase({ profiles: { single: null }, plan_limits: { single: null }, usage_records: { rows: [] } });
    const usage = await new AccountService(supabase).getUsage('user-1');
    expect(usage.plan).toBe('FREE');
    expect(usage.limits).toEqual({ asinLookups: 0, aiAnalyses: 0 });
  });
});

describe('AccountService.getAiHistory', () => {
  it('maps rows and derives a short summary per analysis type', async () => {
    const supabase = fakeSupabase({
      ai_analyses: {
        rows: [
          { id: '1', analysis_type: 'PRODUCT_ANALYSIS', model: 'm', created_at: 't1', expires_at: 'e1', response: { summary: 'Good opportunity' }, products: { asin: 'B000000001', title: 'Widget' } },
          { id: '2', analysis_type: 'IMAGE_ANALYSIS', model: 'm', created_at: 't2', expires_at: 'e2', response: { overall_score: 72, images: [{}, {}] }, products: null },
          { id: '3', analysis_type: 'APLUS_CONTENT', model: 'm', created_at: 't3', expires_at: 'e3', response: { optimized_content: { title: 'New A+ Title' } }, products: null },
        ],
      },
    });
    const history = await new AccountService(supabase).getAiHistory('user-1');
    expect(history[0]).toMatchObject({ analysisType: 'PRODUCT_ANALYSIS', asin: 'B000000001', summary: 'Good opportunity' });
    expect(history[1].summary).toBe('2 image(s) reviewed — score 72');
    expect(history[2].summary).toBe('New A+ Title');
  });

  it('throws a clear error if the query fails, rather than returning silently wrong data', async () => {
    const supabase = fakeSupabase({ ai_analyses: { rows: [], error: { message: 'boom' } } });
    await expect(new AccountService(supabase).getAiHistory('user-1')).rejects.toThrow(/boom/);
  });
});