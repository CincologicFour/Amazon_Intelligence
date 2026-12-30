import { BadRequestException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { buildSearchRow, parseSearchCost } from '../src/modules/products/sourcing/sourcing-search';
import { SourcingController } from '../src/modules/products/sourcing/sourcing.controller';
import { SourcingJobsService } from '../src/modules/products/sourcing/sourcing-jobs.service';
import { ProductsService } from '../src/modules/products/products.service';
import { PricingSettingsService } from '../src/modules/pricing/pricing-settings.service';
import { AMAZON_DATA_PROVIDER } from '../src/modules/provider/provider.factory';
import { SupabaseAuthGuard } from '../src/modules/auth/supabase-auth.guard';
import { SUPABASE_CLIENT } from '../src/common/supabase.provider';
import { AllExceptionsFilter } from '../src/common/all-exceptions.filter';
import { defaultPricingSettings } from '../src/modules/pricing/channel-pricing.types';

describe('buildSearchRow — what was typed decides how it is searched', () => {
  it('a B0… code is an ASIN', () => {
    const { row, kind } = buildSearchRow('b07xj8c8f5', 3);
    expect(kind).toBe('ASIN');
    expect(row).toMatchObject({ asin: 'B07XJ8C8F5', cost: 3, description: '', barcode: null });
  });
  it('an Amazon link is an ASIN', () => {
    expect(buildSearchRow('https://www.amazon.co.uk/Some-Product/dp/B07XJ8C8F5?ref=abc', null)).toMatchObject({ kind: 'ASIN', row: { asin: 'B07XJ8C8F5' } });
  });
  it('a 10-letter word is NOT mistaken for an ASIN', () => {
    expect(buildSearchRow('Toothpaste', null)).toMatchObject({ kind: 'DESCRIPTION', row: { description: 'Toothpaste', asin: null } });
  });
  it('a valid EAN-13 is a barcode, ignoring spaces and hyphens', () => {
    const { row, kind } = buildSearchRow('5012 345-678900', null);
    expect(kind).toBe('BARCODE');
    expect(row.barcode).toEqual({ code: '5012345678900', type: 'EAN' });
    expect(row.barcodeRaw).toBe('5012345678900');
  });
  it('restores a leading zero Excel/typing dropped from a UPC', () => {
    expect(buildSearchRow('36000291452', null).row.barcode).toEqual({ code: '036000291452', type: 'UPC' });
  });
  it('rejects a barcode-shaped number whose check digit is wrong, instead of searching it as text', () => {
    expect(() => buildSearchRow('5012345678901', null)).toThrow(/check digit/);
  });
  it('anything else is a description, kept as typed', () => {
    expect(buildSearchRow('  Dove Shampoo 250ml Original ', null)).toMatchObject({ kind: 'DESCRIPTION', row: { description: 'Dove Shampoo 250ml Original' } });
  });
  it('a short number (not barcode-length) is treated as text', () => {
    expect(buildSearchRow('250', null).kind).toBe('DESCRIPTION');
  });
  it('refuses an empty search', () => {
    expect(() => buildSearchRow('   ', null)).toThrow(BadRequestException);
  });
});

describe('parseSearchCost', () => {
  it('blank / zero / missing means "no cost given"', () => {
    for (const v of [undefined, null, '', '  ', 0, '0']) expect(parseSearchCost(v)).toBeNull();
  });
  it('accepts numbers, strings, £ signs and comma decimals', () => {
    expect(parseSearchCost(2.5)).toBe(2.5);
    expect(parseSearchCost('£3.20')).toBe(3.2);
    expect(parseSearchCost('3,20')).toBe(3.2);
  });
  it('rejects nonsense and negatives', () => {
    expect(() => parseSearchCost('abc')).toThrow(BadRequestException);
    expect(() => parseSearchCost(-1)).toThrow(BadRequestException);
  });
});

function fakeSupabase() {
  const table = (name: string): any => ({
    select: () => ({ eq: () => ({ single: async () => ({ data: name === 'profiles' ? { plan: 'PRO' } : { asin_lookups_per_month: 1000 } }), eq: () => ({ gte: async () => ({ count: 0 }) }) }) }),
    insert: async () => ({}),
  });
  return { from: table };
}

const product = (asin: string, title: string) => ({
  asin, status: 'OK' as const, source: 'live' as const, error: null,
  row: {
    asin, title, current_sales_rank: 5000, current_buy_box: 12,
    raw_provider_data: { attributes: { item_weight: [{ value: 0.3, unit: 'kilograms' }] }, competitive_summary_digest: { lowestNewPrice: 12, buyBoxStatus: 'UNKNOWN', ourPrice: null } },
  },
});

describe('POST /api/sourcing/search (HTTP)', () => {
  let app: INestApplication;
  let searches: string[] = [];

  beforeAll(async () => {
    const provider: any = {
      findAsinsByBarcodes: async () => new Map([['5012345678900', { asins: ['B000000001'], error: null }]]),
      // five description hits — a sheet would keep only the best, a search shows them all
      searchProducts: async (q: string) => { searches.push(q); return ['B000000011', 'B000000012', 'B000000013', 'B000000014', 'B000000015', 'B000000016'].map((asin) => ({ asin })); },
    };
    const products: any = {
      lookupMany: async (asins: string[]) => asins.map((a) => product(a, a === 'B000000001' ? 'Shampoo 250ml' : `Dove Shampoo option ${a.slice(-2)}`)),
    };
    const mod = await Test.createTestingModule({
      controllers: [SourcingController],
      providers: [
        SourcingJobsService,
        { provide: ProductsService, useValue: products },
        { provide: AMAZON_DATA_PROVIDER, useValue: provider },
        { provide: PricingSettingsService, useValue: { get: async () => defaultPricingSettings() } },
        { provide: SUPABASE_CLIENT, useValue: fakeSupabase() },
      ],
    })
      .overrideGuard(SupabaseAuthGuard)
      .useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = { id: 'user-1' }; return true; } })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => { searches = []; });

  async function runToDone(jobId: string) {
    for (let i = 0; i < 60; i++) {
      const s = (await request(app.getHttpServer()).get(`/api/sourcing/${jobId}`).expect(200)).body;
      if (s.status !== 'RUNNING') return s;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('job did not finish');
  }

  it('a barcode finds the product and, with a cost, prices it', async () => {
    const res = await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: '5012345678900', cost: '2' }).expect(202);
    expect(res.body).toMatchObject({ rows: 1, kind: 'BARCODE', withoutCost: 0 });
    expect((await runToDone(res.body.jobId)).status).toBe('DONE');
    const rows = (await request(app.getHttpServer()).get(`/api/sourcing/${res.body.jobId}/results`).expect(200)).body.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ asin: 'B000000001', matchType: 'Barcode' });
    expect(rows[0].ourPrice).not.toBeNull();
  });

  it('without a cost it still returns the market data, just no price or decision', async () => {
    const res = await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: '5012345678900' }).expect(202);
    expect(res.body.withoutCost).toBe(1);
    await runToDone(res.body.jobId);
    const [row] = (await request(app.getHttpServer()).get(`/api/sourcing/${res.body.jobId}/results`).expect(200)).body.rows;
    expect(row).toMatchObject({ asin: 'B000000001', buyBoxPrice: 12, salesRank: 5000, ourPrice: null });
  });

  it('a description shows up to 5 candidate matches, not just the best one', async () => {
    const res = await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: 'Dove Shampoo 250ml', cost: 2 }).expect(202);
    expect(res.body.kind).toBe('DESCRIPTION');
    await runToDone(res.body.jobId);
    const rows = (await request(app.getHttpServer()).get(`/api/sourcing/${res.body.jobId}/results`).expect(200)).body.rows;
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((r: any) => r.asin)).size).toBe(5);
    expect(rows.every((r: any) => r.matchType === 'Description')).toBe(true);
    expect(searches).toEqual(['Dove Shampoo 250ml']);
  });

  it('an ASIN is looked up directly, with no description search', async () => {
    const res = await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: 'B000000001' }).expect(202);
    expect(res.body.kind).toBe('ASIN');
    await runToDone(res.body.jobId);
    expect(searches).toEqual([]);
  });

  it('rejects an empty search, a bad barcode, and a bad cost — without starting anything', async () => {
    await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: '  ' }).expect(400);
    const bad = await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: '5012345678901' }).expect(400);
    expect(bad.body.error.message).toMatch(/check digit/);
    await request(app.getHttpServer()).post('/api/sourcing/search').send({ query: 'Dove', cost: 'abc' }).expect(400);
  });
});

describe('a sheet still keeps only the best candidate per row (search behaviour is opt-in)', () => {
  it('process() without options returns one line for a multi-hit description', async () => {
    const provider: any = { findAsinsByBarcodes: async () => new Map(), searchProducts: async () => ['B000000011', 'B000000012', 'B000000013'].map((asin) => ({ asin })) };
    const products: any = { lookupMany: async (asins: string[]) => asins.map((a) => product(a, a === 'B000000012' ? 'Dove Shampoo 250ml Original' : 'Unrelated thing')) };
    const svc = new SourcingJobsService(products, { get: async () => defaultPricingSettings() } as any, provider);
    const rows = [{ rowNumber: 2, barcodeRaw: '', barcode: null, asin: null, description: 'Dove Shampoo 250ml Original', cost: 2 }];
    const sheet = await svc.process(rows, 'UK', defaultPricingSettings());
    const search = await svc.process(rows, 'UK', defaultPricingSettings(), undefined, { keepAllCandidates: true });
    svc.onModuleDestroy();
    expect(sheet.lines.map((l) => l.asin)).toEqual(['B000000012']);
    expect(search.lines).toHaveLength(3);
  });
});
