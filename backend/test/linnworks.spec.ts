import { ForbiddenException } from '@nestjs/common';
import { AdminGuard } from '../src/common/admin.guard';
import { LinnworksClient } from '../src/modules/linnworks/linnworks.client';
import { LinnworksService } from '../src/modules/linnworks/linnworks.service';

const cfg = (vars: Record<string, string | undefined>) => ({ get: (k: string) => vars[k] }) as any;
const FULL = { LINNWORKS_APPLICATION_ID: 'app', LINNWORKS_APPLICATION_SECRET: 'secret', LINNWORKS_TOKEN: 'perm' };

function jsonRes(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as any;
}
afterEach(() => jest.restoreAllMocks());

describe('LinnworksClient', () => {
  it('lists exactly which settings are missing', () => {
    expect(new LinnworksClient(cfg({ LINNWORKS_TOKEN: 'x' })).missingSettings()).toEqual(['LINNWORKS_APPLICATION_ID', 'LINNWORKS_APPLICATION_SECRET']);
    expect(new LinnworksClient(cfg(FULL)).isConfigured()).toBe(true);
    expect(new LinnworksClient(cfg({ ...FULL, LINNWORKS_TOKEN: '   ' })).isConfigured()).toBe(false);
  });

  it('signs in once, then calls the regional server it was given, as form fields with the session token', async () => {
    const calls: { url: string; init: any }[] = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return String(url).includes('AuthorizeByApplication')
        ? jsonRes({ Token: 'session-1', Server: 'https://eu-ext.linnworks.net/' })
        : jsonRes([{ ok: true }]);
    });
    const client = new LinnworksClient(cfg(FULL));
    await client.call('Stock/GetStockItems', { keyword: '', locationId: 'loc-1', entriesPerPage: 3, pageNumber: 1, flags: [1, 2] });
    await client.call('Inventory/GetStockLocations');

    expect(calls.filter((c) => c.url.includes('AuthorizeByApplication'))).toHaveLength(1); // session reused
    const auth = calls[0].init.body as URLSearchParams;
    expect(auth.get('applicationId')).toBe('app');
    expect(auth.get('token')).toBe('perm');

    const call = calls[1];
    expect(call.url).toBe('https://eu-ext.linnworks.net/api/Stock/GetStockItems');
    expect(call.init.headers.Authorization).toBe('session-1');
    const body = call.init.body as URLSearchParams;
    expect(body.get('locationId')).toBe('loc-1'); // strings go through raw, not JSON-quoted
    expect(body.get('entriesPerPage')).toBe('3');
    expect(body.get('flags')).toBe('[1,2]');
  });

  it('re-authorizes and retries once when the session has expired (401)', async () => {
    let apiCalls = 0;
    let signIns = 0;
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (String(url).includes('AuthorizeByApplication')) return jsonRes({ Token: `session-${++signIns}`, Server: 'https://api.linnworks.net' });
      return ++apiCalls === 1 ? jsonRes({}, 401) : jsonRes({ fine: true });
    });
    const result = await new LinnworksClient(cfg(FULL)).call('Anything');
    expect(result).toEqual({ fine: true });
    expect(signIns).toBe(2);
  });

  it('gives a clear error for rejected credentials, without echoing the secrets', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonRes({ Message: 'Invalid application' }, 400));
    const err: any = await new LinnworksClient(cfg(FULL)).call('X').catch((e) => e);
    expect(err.message).toMatch(/rejected the credentials \(HTTP 400\)/);
    expect(err.message).not.toMatch(/secret|perm/);
  });

  it('does not call Linnworks at all when settings are missing', async () => {
    const spy = jest.spyOn(global, 'fetch');
    await expect(new LinnworksClient(cfg({})).call('X')).rejects.toThrow(/missing LINNWORKS_APPLICATION_ID/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('LinnworksService.testConnection', () => {
  const clientWith = (impl: Record<string, any>) => ({ missingSettings: () => [], serverHost: async () => 'eu-ext.linnworks.net', call: async () => [], ...impl }) as any;

  it('reports what is missing instead of trying', async () => {
    const r = await new LinnworksService(clientWith({ missingSettings: () => ['LINNWORKS_TOKEN'] }), cfg({})).testConnection();
    expect(r).toEqual({ configured: false, missing: ['LINNWORKS_TOKEN'], steps: [] });
  });

  it('runs sign-in, locations and a stock sample, trimming what it echoes back', async () => {
    const calls: string[] = [];
    const client = clientWith({
      call: async (path: string) => {
        calls.push(path);
        return path === 'Inventory/GetStockLocations' ? [{ StockLocationId: 'loc-1', LocationName: 'Warehouse' }] : Array.from({ length: 10 }, (_, i) => ({ SKU: `S${i}` }));
      },
    });
    const r = await new LinnworksService(client, cfg({})).testConnection();
    expect(r.steps.map((s) => [s.name, s.ok])).toEqual([['Sign in to Linnworks', true], ['List stock locations', true], ['Fetch a few stock items', true]]);
    expect(r.server).toBe('eu-ext.linnworks.net');
    expect((r.sampleItems as any[]).length).toBe(3);
    expect(calls).toEqual(['Inventory/GetStockLocations', 'Stock/GetStockItems']);
  });

  it('stops at the first failing step and says which one', async () => {
    const r = await new LinnworksService(clientWith({ serverHost: async () => { throw new Error('bad credentials'); } }), cfg({})).testConnection();
    expect(r.steps).toEqual([{ name: 'Sign in to Linnworks', ok: false, error: 'bad credentials' }]);
  });

  it('uses LINNWORKS_LOCATION_ID when set, and reports clearly when no location ID can be found', async () => {
    let used: any;
    const client = clientWith({ call: async (path: string, params: any) => { if (path === 'Stock/GetStockItems') used = params; return path === 'Inventory/GetStockLocations' ? [{ Weird: 1 }] : []; } });
    const pinned = await new LinnworksService(client, cfg({ LINNWORKS_LOCATION_ID: 'pinned' })).testConnection();
    expect(used.locationId).toBe('pinned');
    expect(pinned.steps.every((s) => s.ok)).toBe(true);

    const unknown = await new LinnworksService(client, cfg({})).testConnection();
    expect(unknown.steps.at(-1)).toMatchObject({ name: 'Choose a stock location', ok: false });
  });
});

describe('AdminGuard', () => {
  const ctx = (user: any) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;
  const guard = (admins?: string) => new AdminGuard(cfg({ ADMIN_EMAILS: admins }));
  const confirmed = (email: string) => ({ email, email_confirmed_at: '2026-01-01' });

  it('lets a listed, confirmed email in — case-insensitively, among several', () => {
    expect(guard('boss@x.com, Ali@Vitapoint.co.uk').canActivate(ctx(confirmed('ali@vitapoint.co.uk')))).toBe(true);
  });
  it('turns away anyone not listed', () => {
    expect(() => guard('boss@x.com').canActivate(ctx(confirmed('stranger@x.com')))).toThrow(ForbiddenException);
  });
  it('turns away a listed address that was never confirmed', () => {
    expect(() => guard('boss@x.com').canActivate(ctx({ email: 'boss@x.com' }))).toThrow(ForbiddenException);
  });
  it('fails closed when ADMIN_EMAILS is not set — everyone is refused, with a message saying why', () => {
    expect(() => guard(undefined).canActivate(ctx(confirmed('boss@x.com')))).toThrow(/ADMIN_EMAILS is not set/);
    expect(() => guard('  ,  ').canActivate(ctx(confirmed('boss@x.com')))).toThrow(ForbiddenException);
  });
});

describe('LinnworksService.testStock', () => {
  const service = (call: (path: string, params: any) => Promise<unknown>, vars: Record<string, string> = {}) =>
    new LinnworksService({ missingSettings: () => [], call } as any, cfg(vars));

  const full = { ItemNumber: 'S1', ItemTitle: 'Dove 250ml', BarcodeNumber: '5012345678900', PurchasePrice: 1.2, Images: [{ x: 1 }], MetaData: 'long description', ItemChannelTitles: [{}], StockLevels: Array.from({ length: 9 }, (_, i) => ({ Location: { LocationName: `L${i}` }, StockLevel: i })), Suppliers: [{ PurchasePrice: 1.1 }] };
  const happy = async (path: string, params: any): Promise<unknown> => {
    if (path === 'Stock/GetStockItemsFull') {
      if (!params.dataRequirements.includes('Supplier')) throw new Error('Unknown data requirement');
      return [full, full, full, full];
    }
    if (path === 'Inventory/GetStockLocations') return [{ StockLocationId: 'loc-1' }];
    if (path === 'Stock/GetStockItems') return { Data: [{ IsCompositeParent: false }, { IsCompositeParent: true, ItemNumber: 'B1', ItemTitle: 'Dove - Pack of 6', StockItemId: 'id-bundle' }] };
    if (path === 'Inventory/GetInventoryItemCompositions') throw new Error('Not found');
    if (path === 'Inventory/GetInventoryItemsCompositionByIds') return [{ SKU: 'S1', Quantity: 6, PurchasePrice: 1.2 }];
    throw new Error(`unexpected ${path}`);
  };

  it('reports what is missing instead of trying', async () => {
    const r = await new LinnworksService({ missingSettings: () => ['LINNWORKS_TOKEN'] } as any, cfg({})).testStock();
    expect(r).toEqual({ configured: false, missing: ['LINNWORKS_TOKEN'], steps: [] });
  });

  it('finds single items and a bundle with its components, and says which request shapes worked', async () => {
    const r = await service(happy).testStock();
    expect(r.steps.every((s) => s.ok)).toBe(true);
    expect(r.accepted).toEqual({ items: 'StockLevels + Supplier, searchTypes SKU', composition: 'GetInventoryItemsCompositionByIds(inventoryItemIds)' });
    expect(r.bundle).toEqual({ itemNumber: 'B1', itemTitle: 'Dove - Pack of 6', stockItemId: 'id-bundle' });
    expect(r.composition).toEqual([{ SKU: 'S1', Quantity: 6, PurchasePrice: 1.2 }]);
    const singles = r.singles as any[];
    expect(singles).toHaveLength(3); // capped
    expect(singles[0]).toMatchObject({ ItemNumber: 'S1', BarcodeNumber: '5012345678900' });
    expect(singles[0]).not.toHaveProperty('Images'); // bulky parts dropped, field names kept
    expect(singles[0]).not.toHaveProperty('MetaData');
    expect(singles[0].StockLevels).toHaveLength(6);
  });

  it('tries the next request shape when Linnworks rejects one, and shows every reason if none works', async () => {
    const calls: string[] = [];
    const never = async (path: string, params: any) => { if (path === 'Stock/GetStockItemsFull') { calls.push(params.dataRequirements.join('+')); throw new Error('400 bad'); } return happy(path, params); };
    const r = await service(never).testStock();
    expect(calls).toEqual(['StockLevels+Supplier', 'StockLevels+Suppliers', 'StockLevels+Supplier', 'StockLevels']);
    const failed = r.steps.find((s) => !s.ok)!;
    expect(failed.name).toMatch(/single/);
    expect(failed.error).toMatch(/StockLevels only: 400 bad/);
    expect(r.steps.find((s) => /Find a bundle/.test(s.name))?.ok).toBe(true); // the rest still ran
  });

  it('says so when there is no bundle to look at, and when the bundle components cannot be read', async () => {
    const noBundle = await service(async (p, q) => (p === 'Stock/GetStockItems' ? { Data: [{ IsCompositeParent: false }] } : happy(p, q))).testStock();
    expect(noBundle.steps.at(-1)).toMatchObject({ ok: false, error: 'No bundle among the first 50 items.' });
    const noComp = await service(async (p, q) => { if (p.startsWith('Inventory/GetInventoryItem') && p !== 'Inventory/GetStockLocations') throw new Error('404'); return happy(p, q); }).testStock();
    expect(noComp.steps.at(-1)).toMatchObject({ ok: false });
    expect(noComp.steps.at(-1)!.error).toMatch(/GetInventoryItemCompositions.*404.*GetInventoryItemsCompositionByIds.*404/);
  });
});
