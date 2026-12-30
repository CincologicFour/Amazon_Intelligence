import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { BulkController } from '../src/modules/products/bulk/bulk.controller';
import { BulkJobsService } from '../src/modules/products/bulk/bulk-jobs.service';
import { ProductsService } from '../src/modules/products/products.service';
import { SupabaseAuthGuard } from '../src/modules/auth/supabase-auth.guard';
import { SUPABASE_CLIENT } from '../src/common/supabase.provider';
import { AllExceptionsFilter } from '../src/common/all-exceptions.filter';

// Minimal Supabase stub: PRO-ish plan with a configurable limit, usage counter in memory.
function fakeSupabase(limit: number) {
  let used = 0;
  const table = (name: string): any => ({
    select: () => ({
      eq: () => ({
        single: async () => ({ data: name === 'profiles' ? { plan: 'PRO' } : { asin_lookups_per_month: limit, ai_analyses_per_month: 5 } }),
        eq: () => ({ gte: async () => ({ count: used }) }),
      }),
    }),
    insert: async (rows: any[]) => { used += rows.length; return {}; },
  });
  return { from: table };
}

async function makeApp(limit: number) {
  const products = {
    lookupMany: async (asins: string[], _mp: string, onProgress?: (n: number) => void) => {
      onProgress?.(asins.length);
      return asins.map((asin) => asin === 'B000000404'
        ? { asin, status: 'NOT_FOUND', source: 'live', row: null, error: 'Not found' }
        : { asin, status: 'OK', source: 'live', error: null, row: { title: `T-${asin}`, current_price: 9.5, currency: 'GBP' } });
    },
  };
  const mod = await Test.createTestingModule({
    controllers: [BulkController],
    providers: [BulkJobsService, { provide: ProductsService, useValue: products }, { provide: SUPABASE_CLIENT, useValue: fakeSupabase(limit) }],
  })
    .overrideGuard(SupabaseAuthGuard).useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = { id: 'u1' }; return true; } })
    .compile();
  const app = mod.createNestApplication();
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();
  return app;
}

async function sheet(asins: string[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  ws.addRow(['ASIN']);
  asins.forEach((a) => ws.addRow([a]));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('bulk upload flow', () => {
  let app: INestApplication;
  afterEach(async () => app?.close());

  it('upload -> poll -> download an xlsx with one row per ASIN', async () => {
    app = await makeApp(100);
    const up = await request(app.getHttpServer())
      .post('/api/bulk-products')
      .field('marketplace', 'UK')
      .attach('file', await sheet(['B0GGT5PBKK', 'B000000404', 'oops']), 'my asins.xlsx')
      .expect(202);
    expect(up.body).toMatchObject({ total: 3, valid: 2, invalid: 1 });

    let st: any;
    for (let i = 0; i < 50; i++) {
      st = (await request(app.getHttpServer()).get(`/api/bulk-products/${up.body.jobId}`).expect(200)).body;
      if (st.status !== 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(st).toMatchObject({ status: 'DONE', processed: 3, total: 3 });

    const dl = await request(app.getHttpServer())
      .get(`/api/bulk-products/${up.body.jobId}/download`)
      .buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
      .expect(200);
    expect(dl.headers['content-disposition']).toContain('my_asins-results.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(dl.body);
    const ws = wb.getWorksheet('Results')!;
    expect([2, 3, 4].map((r) => ws.getRow(r).getCell(2).value)).toEqual(['OK', 'Not found', 'Invalid ASIN']);
  });

  it('rejects an upload that exceeds the remaining monthly quota', async () => {
    app = await makeApp(1);
    const res = await request(app.getHttpServer()).post('/api/bulk-products').attach('file', await sheet(['B0GGT5PBKK', 'B07XJ8C8F5']), 'a.xlsx').expect(429);
    expect(res.body.error.code).toBe('QUOTA_EXCEEDED');
    expect(res.body.error.message).toMatch(/needs 2/);
  });

  it('rejects wrong file types and missing files', async () => {
    app = await makeApp(100);
    await request(app.getHttpServer()).post('/api/bulk-products').expect(400);
    await request(app.getHttpServer()).post('/api/bulk-products').attach('file', Buffer.from('x'), 'a.txt').expect(400);
  });

  it("does not expose one user's job to another", async () => {
    app = await makeApp(100);
    const up = await request(app.getHttpServer()).post('/api/bulk-products').attach('file', await sheet(['B0GGT5PBKK']), 'a.xlsx').expect(202);
    const jobs = app.get(BulkJobsService);
    expect(jobs.get(up.body.jobId, 'someone-else')).toBeUndefined();
  });
});
