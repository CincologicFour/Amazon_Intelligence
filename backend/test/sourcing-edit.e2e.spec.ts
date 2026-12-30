import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { SourcingController } from '../src/modules/products/sourcing/sourcing.controller';
import { SourcingJobsService } from '../src/modules/products/sourcing/sourcing-jobs.service';
import { ProductsService } from '../src/modules/products/products.service';
import { PricingSettingsService } from '../src/modules/pricing/pricing-settings.service';
import { AMAZON_DATA_PROVIDER } from '../src/modules/provider/provider.factory';
import { SupabaseAuthGuard } from '../src/modules/auth/supabase-auth.guard';
import { SUPABASE_CLIENT } from '../src/common/supabase.provider';
import { AllExceptionsFilter } from '../src/common/all-exceptions.filter';
import { defaultPricingSettings } from '../src/modules/pricing/channel-pricing.types';

function fakeSupabase() {
  const table = (name: string): any => ({
    select: () => ({ eq: () => ({ single: async () => ({ data: name === 'profiles' ? { plan: 'PRO' } : { asin_lookups_per_month: 1000 } }), eq: () => ({ gte: async () => ({ count: 0 }) }) }) }),
    insert: async () => ({}),
  });
  return { from: table };
}

async function sheet() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  ws.addRow(['Barcode', 'Description', 'Cost Price']);
  ws.addRow(['5012345678900', 'Shampoo 250ml', 1]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('sourcing results view: results + row edit endpoints', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const provider: any = {
      findAsinsByBarcodes: async () => new Map([['5012345678900', { asins: ['B000000001'], error: null }]]),
      searchProducts: async () => [],
    };
    const products: any = {
      lookupMany: async (asins: string[]) => asins.map((a) => ({
        asin: a, status: 'OK' as const, source: 'live' as const, error: null,
        row: { asin: a, title: 'Shampoo 250ml', current_sales_rank: 5000, current_buy_box: 9,
          raw_provider_data: { attributes: {}, competitive_summary_digest: { lowestNewPrice: 9, buyBoxStatus: 'UNKNOWN', ourPrice: null } } },
      })),
    };
    const pricingSettings = { get: async () => defaultPricingSettings() } as unknown as PricingSettingsService;

    const mod = await Test.createTestingModule({
      controllers: [SourcingController],
      providers: [
        SourcingJobsService,
        { provide: ProductsService, useValue: products },
        { provide: AMAZON_DATA_PROVIDER, useValue: provider },
        { provide: PricingSettingsService, useValue: pricingSettings },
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

  it('upload -> results -> edit a row -> download reflects the edit', async () => {
    const up = await request(app.getHttpServer()).post('/api/sourcing').attach('file', await sheet(), 'sheet.xlsx').expect(202);
    const jobId = up.body.jobId;

    let status: any;
    for (let i = 0; i < 50; i++) {
      status = (await request(app.getHttpServer()).get(`/api/sourcing/${jobId}`).expect(200)).body;
      if (status.status !== 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(status.status).toBe('DONE');

    const results = await request(app.getHttpServer()).get(`/api/sourcing/${jobId}/results`).expect(200);
    expect(results.body.rows).toHaveLength(1);
    const before = results.body.rows[0];
    expect(before.asin).toBe('B000000001');

    const edited = await request(app.getHttpServer()).post(`/api/sourcing/${jobId}/rows/0`).send({ weightKg: 9 }).expect(200);
    expect(edited.body.weightG).toBe(9000);
    expect(edited.body.edited.weight).toBe(true);
    expect(edited.body.ourPrice).not.toBe(before.ourPrice);

    const dl = await request(app.getHttpServer())
      .get(`/api/sourcing/${jobId}/download`)
      .buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(dl.body);
    const ws = wb.getWorksheet('Results')!;
    const headers = (ws.getRow(1).values as string[]).slice(1);
    expect(ws.getRow(2).getCell(headers.indexOf('Weight (kg)') + 1).value).toBe(9);
  });

  it('rejects an invalid edit value', async () => {
    const up = await request(app.getHttpServer()).post('/api/sourcing').attach('file', await sheet(), 'sheet2.xlsx').expect(202);
    const jobId = up.body.jobId;
    for (let i = 0; i < 50; i++) {
      const s = (await request(app.getHttpServer()).get(`/api/sourcing/${jobId}`).expect(200)).body;
      if (s.status !== 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await request(app.getHttpServer()).post(`/api/sourcing/${jobId}/rows/0`).send({ weightKg: -5 }).expect(400);
    await request(app.getHttpServer()).post(`/api/sourcing/${jobId}/rows/99`).send({ packQty: 2 }).expect(404);
  });
});