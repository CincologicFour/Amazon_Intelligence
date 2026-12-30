import { AnalyticsService } from '../src/modules/analytics/analytics.service';

function fakeSupabase(tables: Record<string, any>) {
  return {
    from: (name: string) => {
      const t = tables[name] ?? {};
      const builder: any = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        in: () => builder,
        then: (resolve: any) => resolve({ data: t.rows ?? [], error: t.error ?? null }),
      };
      return builder;
    },
  } as any;
}

describe('AnalyticsService.getOffers', () => {
  it('flattens the products join and maps every field', async () => {
    const supabase = fakeSupabase({
      offers: {
        rows: [{
          id: 'o1', price: 9.99, shipping: 0, total_price: 9.99, currency: 'GBP', condition: 'New',
          is_fba: true, is_prime: true, is_amazon: false, buy_box: true, seller_name: 'Acme',
          last_seen: '2026-01-01', products: { asin: 'B000000001', title: 'Widget' },
        }],
      },
    });
    const offers = await new AnalyticsService(supabase).getOffers();
    expect(offers[0]).toMatchObject({ asin: 'B000000001', productTitle: 'Widget', sellerName: 'Acme', buyBox: true });
  });

  it('propagates a query error clearly', async () => {
    const supabase = fakeSupabase({ offers: { rows: [], error: { message: 'db down' } } });
    await expect(new AnalyticsService(supabase).getOffers()).rejects.toThrow(/db down/);
  });
});

describe('AnalyticsService.getSellers', () => {
  it('counts offers per seller without an N+1 query', async () => {
    const supabase = fakeSupabase({
      sellers: { rows: [{ id: 's1', provider_seller_id: 'A1', seller_name: 'Acme', rating: 4.5, rating_count: 10, country: 'UK', is_amazon: false, first_seen: 't0', last_seen: 't1' }] },
      offers: { rows: [{ seller_id: 's1' }, { seller_id: 's1' }, { seller_id: 's2' }] },
    });
    const sellers = await new AnalyticsService(supabase).getSellers();
    expect(sellers[0]).toMatchObject({ sellerId: 'A1', sellerName: 'Acme', offerCount: 2 });
  });

  it('returns an empty list without an extra query when there are no sellers yet', async () => {
    let offersQueried = false;
    const supabase: any = {
      from: (name: string) => {
        if (name === 'offers') offersQueried = true;
        const builder: any = { select: () => builder, order: () => builder, limit: () => builder, in: () => builder, then: (r: any) => r({ data: [], error: null }) };
        return builder;
      },
    };
    const sellers = await new AnalyticsService(supabase).getSellers();
    expect(sellers).toEqual([]);
    expect(offersQueried).toBe(false);
  });
});