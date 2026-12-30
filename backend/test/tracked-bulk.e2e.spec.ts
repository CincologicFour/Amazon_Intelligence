import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { TrackedController } from '../src/modules/tracked/tracked.controller';
import { TrackedService } from '../src/modules/tracked/tracked.service';
import { SupabaseAuthGuard } from '../src/modules/auth/supabase-auth.guard';
import { AdminGuard } from '../src/common/admin.guard';
import { ListingsImportService } from '../src/modules/tracked/listings-import.service';
import { AllExceptionsFilter } from '../src/common/all-exceptions.filter';

async function sheet(rows: (string | null)[][], header = 'ASIN') {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  ws.addRow([header]);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Tracked Products: sheet upload and bulk remove (HTTP)', () => {
  let app: INestApplication;
  const tracked = {
    add: jest.fn(async (_u: string, raw: string[]) => ({ added: raw.filter((r) => /^B0/.test(r)).length, duplicates: [] as string[], invalid: raw.filter((r) => !/^B0/.test(r)) })),
    removeMany: jest.fn(async (_u: string, ids: string[]) => ids.length),
    list: jest.fn(), remove: jest.fn(), startRefreshForUser: jest.fn(), isRefreshing: () => false,
  };

  const imports = {
    start: jest.fn(() => ({ started: true })),
    getStatus: jest.fn(() => ({ state: 'idle', stage: '', startedAt: null, finishedAt: null, includeInactive: false, error: null, summary: null })),
  };
  let isOwner = true;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [TrackedController],
      providers: [{ provide: TrackedService, useValue: tracked }, { provide: ListingsImportService, useValue: imports }],
    })
      .overrideGuard(SupabaseAuthGuard)
      .useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = { id: 'user-1' }; return true; } })
      .overrideGuard(AdminGuard)
      .useValue({ canActivate: () => isOwner })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => { tracked.add.mockClear(); tracked.removeMany.mockClear(); });

  it('uploads a sheet: valid ASINs, a pasted link and junk are all handed to the same add logic, with the label', async () => {
    const buf = await sheet([['B000000001'], ['https://www.amazon.co.uk/dp/B000000002'], ['junk'], ['B000000001']]);
    const res = await request(app.getHttpServer()).post('/api/tracked-products/upload').field('label', 'Q4 range').attach('file', buf, 'asins.xlsx').expect(201);
    const [userId, raw, marketplace, label] = tracked.add.mock.calls[0] as any[];
    expect(userId).toBe('user-1');
    expect(raw).toEqual(['B000000001', 'B000000002', 'junk']); // the repeated ASIN was collapsed
    expect(marketplace).toBe('UK');
    expect(label).toBe('Q4 range');
    expect(res.body).toMatchObject({ added: 2, invalid: ['junk'], duplicatesInFile: 1, rowsInFile: 4 });
  });

  it('reads a CSV too', async () => {
    await request(app.getHttpServer()).post('/api/tracked-products/upload').attach('file', Buffer.from('ASIN\nB000000001\nB000000002\n'), 'asins.csv').expect(201);
    expect(tracked.add.mock.calls[0][1]).toEqual(['B000000001', 'B000000002']);
  });

  it('rejects a missing file, the wrong type, an empty sheet and an unknown marketplace — without adding anything', async () => {
    await request(app.getHttpServer()).post('/api/tracked-products/upload').expect(400);
    await request(app.getHttpServer()).post('/api/tracked-products/upload').attach('file', Buffer.from('x'), 'asins.txt').expect(400);
    const empty = await request(app.getHttpServer()).post('/api/tracked-products/upload').attach('file', await sheet([]), 'asins.xlsx').expect(400);
    expect(empty.body.error.message).toMatch(/No ASINs found/);
    await request(app.getHttpServer()).post('/api/tracked-products/upload').field('marketplace', 'ZZ').attach('file', await sheet([['B000000001']]), 'asins.xlsx').expect(400);
    expect(tracked.add).not.toHaveBeenCalled();
  });

  const ID1 = '11111111-1111-4111-8111-111111111111';
  const ID2 = '22222222-2222-4222-8222-222222222222';

  it('removes several at once and reports how many went', async () => {
    const res = await request(app.getHttpServer()).post('/api/tracked-products/remove-many').send({ ids: [ID1, ID2] }).expect(200);
    expect(res.body).toEqual({ removed: 2 });
    expect(tracked.removeMany).toHaveBeenCalledWith('user-1', [ID1, ID2]);
  });

  it('rejects an empty selection, a non-id value, and an oversized selection', async () => {
    await request(app.getHttpServer()).post('/api/tracked-products/remove-many').send({ ids: [] }).expect(400);
    await request(app.getHttpServer()).post('/api/tracked-products/remove-many').send({}).expect(400);
    await request(app.getHttpServer()).post('/api/tracked-products/remove-many').send({ ids: [ID1, "x'; drop table tracked_products;--"] }).expect(400);
    await request(app.getHttpServer()).post('/api/tracked-products/remove-many').send({ ids: Array.from({ length: 1001 }, () => ID1) }).expect(400);
    expect(tracked.removeMany).not.toHaveBeenCalled();
  });

  describe('importing your Amazon listings (owner only)', () => {
    beforeEach(() => { imports.start.mockClear(); isOwner = true; });

    it('starts an import for the signed-in owner; inactive listings only when explicitly asked for', async () => {
      await request(app.getHttpServer()).post('/api/tracked-products/import-listings').send({}).expect(202);
      await request(app.getHttpServer()).post('/api/tracked-products/import-listings').send({ includeInactive: true }).expect(202);
      await request(app.getHttpServer()).post('/api/tracked-products/import-listings').send({ includeInactive: 'yes' }).expect(202);
      expect(imports.start.mock.calls.map((c: any[]) => [c[0], c[1].includeInactive])).toEqual([['user-1', false], ['user-1', true], ['user-1', false]]);
    });
    it('reports progress', async () => {
      const res = await request(app.getHttpServer()).get('/api/tracked-products/import-listings').expect(200);
      expect(res.body).toMatchObject({ state: 'idle' });
    });
    it('is refused for anyone who is not the owner, and nothing starts', async () => {
      isOwner = false;
      await request(app.getHttpServer()).post('/api/tracked-products/import-listings').send({}).expect(403);
      await request(app.getHttpServer()).get('/api/tracked-products/import-listings').expect(403);
      expect(imports.start).not.toHaveBeenCalled();
    });
  });
});
