import { SpApiProvider } from '../src/modules/provider/spapi.provider';
import { digestCompetitiveSummary } from '../src/modules/provider/spapi.normalizer';

// Shapes follow Amazon's published docs — NOT captured live responses.
const MP = 'A1F83G8C2ARO7P';
const catalogItem = (asin: string) => ({
  asin,
  summaries: [{ marketplaceId: MP, itemName: `Item ${asin}`, brand: 'Acme' }],
  salesRanks: [{ marketplaceId: MP, displayGroupRanks: [{ title: 'Home', rank: 100 }], classificationRanks: [{ title: 'Kettles', rank: 7 }] }],
});
const pricingBody = (asin: string, price: number) => ({
  asin,
  featuredBuyingOptions: [
    { buyingOptionType: 'NEW', segmentedFeaturedOffers: [{ sellerId: 'S1', listingPrice: { amount: price, currencyCode: 'GBP' } }] },
  ],
  lowestPricedOffers: [{ offers: [{ sellerId: 'S2', listingPrice: { amount: price - 1, currencyCode: 'GBP' } }] }],
});

function jsonRes(body: unknown, status = 200) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) } as any;
}

function makeProvider() {
  const auth: any = { isConfigured: () => true, getAccessToken: async () => 'tok', getSellerId: () => undefined };
  const p = new SpApiProvider(auth);
  for (const op of ['catalog', 'pricing', 'offers']) (p as any).intervalMs.set(op, 0); // no waiting in tests
  return p;
}

afterEach(() => jest.restoreAllMocks());

describe('SpApiProvider.getProductsBatch', () => {
  it('batches catalog + pricing per 20 ASINs, keeps input order, flags missing ASINs', async () => {
    const asins = Array.from({ length: 25 }, (_, i) => `B0000000${String(i).padStart(2, '0')}`);
    const missing = asins[3];
    const calls: string[] = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (input: any, init: any) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
      if (url.includes('/catalog/2022-04-01/items')) {
        const ids = new URL(url).searchParams.get('identifiers')!.split(',');
        return jsonRes({ items: ids.filter((a) => a !== missing).map(catalogItem) });
      }
      const reqs = JSON.parse(init.body).requests;
      return jsonRes({ responses: reqs.map((r: any) => ({ status: { statusCode: 200 }, body: pricingBody(r.asin, 20) })) });
    });

    const res = await makeProvider().getProductsBatch(asins, 'UK');

    expect(res.map((r) => r.asin)).toEqual(asins);
    expect(res[3].product).toBeNull();
    expect(res[3].error).toMatch(/not found/i);
    expect(res[0].product?.title).toBe('Item B000000000');
    expect(res[0].product?.currentBuyBox).toBe(20);
    expect(res[0].product?.currentSalesRank).toBe(100);
    expect(res[0].product?.category).toBe('Home');
    // 25 ASINs => 2 catalog calls + 2 pricing calls
    expect(calls.filter((c) => c.includes('/catalog/')).length).toBe(2);
    expect(calls.filter((c) => c.includes('competitiveSummary')).length).toBe(2);
  });

  it('still returns catalog data when the pricing call fails', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (input: any) =>
      String(input).includes('/catalog/') ? jsonRes({ items: [catalogItem('B000000001')] }) : jsonRes({ errors: [] }, 403),
    );
    const [r] = await makeProvider().getProductsBatch(['B000000001'], 'UK');
    expect(r.product?.title).toBe('Item B000000001');
    expect(r.product?.currentPrice).toBeNull();
  });

  it('retries on 429 then succeeds', async () => {
    let n = 0;
    jest.spyOn(global, 'fetch').mockImplementation(async () => (n++ === 0 ? jsonRes({}, 429) : jsonRes({ items: [] })));
    const p = makeProvider();
    await expect(p.searchProducts('kettle', 'UK')).resolves.toEqual([]);
    expect(n).toBe(2);
  });
});

describe('digestCompetitiveSummary', () => {
  it('returns nulls, not guesses, for an empty body', () => {
    expect(digestCompetitiveSummary({})).toMatchObject({ buyBoxPrice: null, lowestNewPrice: null, offerSellerCount: 0, buyBoxStatus: 'NO_BUY_BOX', ourPrice: null });
  });
});

describe('digestCompetitiveSummary — Buy Box ownership', () => {
  const body = (winner: string, bb: number, others: [string, number][]) => ({
    featuredBuyingOptions: [{ buyingOptionType: 'NEW', segmentedFeaturedOffers: [{ sellerId: winner, listingPrice: { amount: bb, currencyCode: 'GBP' } }] }],
    lowestPricedOffers: [{ offers: others.map(([sellerId, amount]) => ({ sellerId, listingPrice: { amount, currencyCode: 'GBP' } })) }],
  });

  it('WON when the featured offer is ours (case-insensitive), our price = Buy Box price', () => {
    const d = digestCompetitiveSummary(body('A1ME', 10, [['A1ME', 10]]), 'a1me');
    expect(d).toMatchObject({ buyBoxStatus: 'WON', ourPrice: 10 });
  });

  it('LOST: finds our price among the lowest offers', () => {
    const d = digestCompetitiveSummary(body('OTHER', 9.5, [['OTHER', 9.5], ['A1ME', 11.25]]), 'A1ME');
    expect(d).toMatchObject({ buyBoxStatus: 'LOST', buyBoxPrice: 9.5, ourPrice: 11.25 });
  });

  it('LOST with our price unknown when we are not among the listed offers', () => {
    const d = digestCompetitiveSummary(body('OTHER', 9.5, [['OTHER', 9.5]]), 'A1ME');
    expect(d).toMatchObject({ buyBoxStatus: 'LOST', ourPrice: null });
  });

  it('UNKNOWN (never a guess) when no seller ID is configured', () => {
    expect(digestCompetitiveSummary(body('OTHER', 9.5, []), undefined).buyBoxStatus).toBe('UNKNOWN');
  });
});
