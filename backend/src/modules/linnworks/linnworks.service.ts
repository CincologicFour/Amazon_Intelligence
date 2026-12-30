import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LinnworksClient } from './linnworks.client';

export interface ConnectionStep {
  name: string;
  ok: boolean;
  error?: string;
}

export interface ConnectionTest {
  configured: boolean;
  missing: string[];
  steps: ConnectionStep[];
  server?: string;
  /** Raw responses, trimmed — shows the real field names so features can be built against them. */
  locations?: unknown;
  sampleItems?: unknown;
}

export interface StockProbe {
  configured: boolean;
  missing: string[];
  steps: ConnectionStep[];
  /** A few single-unit items with their barcode, per-location stock and supplier prices. */
  singles?: unknown;
  /** A bundle ("Pack of 6") found among the items, and what it is made of. */
  bundle?: { itemNumber: string; itemTitle: string; stockItemId: string };
  composition?: unknown;
  /** Which request shape Linnworks accepted — so the real sync uses the right one. */
  accepted?: { items?: string; composition?: string };
}

interface Variant {
  label: string;
  path: string;
  params: Record<string, unknown>;
}

const LOCATION_ID_KEYS = ['StockLocationId', 'LocationId', 'LocationID', 'Id', 'pkStockLocationId'];

/** Cap what we echo back: enough to see the field names, never a whole inventory. */
const trim = (value: unknown, max = 5) => (Array.isArray(value) ? value.slice(0, max) : value);

@Injectable()
export class LinnworksService {
  constructor(private readonly client: LinnworksClient, private readonly config: ConfigService) {}

  /**
   * Walks the connection step by step — sign in, list stock locations, fetch a few stock items — and
   * reports exactly which step fails and why. Read-only: nothing here changes anything in Linnworks.
   */
  async testConnection(): Promise<ConnectionTest> {
    const missing = this.client.missingSettings();
    if (missing.length > 0) return { configured: false, missing, steps: [] };

    const result: ConnectionTest = { configured: true, missing: [], steps: [] };
    const step = async <T>(name: string, fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        const value = await fn();
        result.steps.push({ name, ok: true });
        return value;
      } catch (e) {
        result.steps.push({ name, ok: false, error: (e as Error).message });
        return undefined;
      }
    };

    result.server = await step('Sign in to Linnworks', () => this.client.serverHost());
    if (!result.server) return result;

    const locations = await step('List stock locations', () => this.client.call<unknown>('Inventory/GetStockLocations'));
    if (locations === undefined) return result;
    result.locations = trim(locations);

    const locationId = this.config.get<string>('LINNWORKS_LOCATION_ID')?.trim() || findLocationId(locations);
    if (!locationId) {
      result.steps.push({ name: 'Choose a stock location', ok: false, error: 'Could not find a location ID in the response above — send it over and we will adjust.' });
      return result;
    }

    const items = await step('Fetch a few stock items', () =>
      this.client.call<unknown>('Stock/GetStockItems', { keyword: '', locationId, entriesPerPage: 3, pageNumber: 1 }),
    );
    if (items !== undefined) result.sampleItems = trim(items, 3);
    return result;
  }

  /**
   * A second, deeper look: single-unit items (barcodes, stock per location, supplier prices) and one bundle with its
   * components. Linnworks' parameter names aren't fully documented, so each request tries a few shapes and reports which
   * one worked — a failure shows Linnworks' own error message instead of a silent miss. Read-only.
   */
  async testStock(): Promise<StockProbe> {
    const missing = this.client.missingSettings();
    if (missing.length > 0) return { configured: false, missing, steps: [] };

    const accepted: NonNullable<StockProbe['accepted']> = {};
    const result: StockProbe = { configured: true, missing: [], steps: [], accepted };
    const step = async <T>(name: string, fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        const value = await fn();
        result.steps.push({ name, ok: true });
        return value;
      } catch (e) {
        result.steps.push({ name, ok: false, error: (e as Error).message });
        return undefined;
      }
    };

    const base = { keyword: '', loadCompositeParents: false, loadVariationParents: false, entriesPerPage: 3, pageNumber: 1 };
    const itemVariants: Variant[] = [
      { label: 'StockLevels + Supplier, searchTypes SKU', path: 'Stock/GetStockItemsFull', params: { ...base, dataRequirements: ['StockLevels', 'Supplier'], searchTypes: ['SKU'] } },
      { label: 'StockLevels + Suppliers, searchTypes SKU', path: 'Stock/GetStockItemsFull', params: { ...base, dataRequirements: ['StockLevels', 'Suppliers'], searchTypes: ['SKU'] } },
      { label: 'StockLevels + Supplier, no searchTypes', path: 'Stock/GetStockItemsFull', params: { ...base, dataRequirements: ['StockLevels', 'Supplier'] } },
      { label: 'StockLevels only', path: 'Stock/GetStockItemsFull', params: { ...base, dataRequirements: ['StockLevels'] } },
    ];
    const singles = await step('Fetch a few single (non-bundle) items with stock levels and supplier prices', async () => {
      const { value, label } = await this.firstThatWorks(itemVariants);
      accepted.items = label;
      return value;
    });
    if (singles !== undefined) result.singles = asList(singles).slice(0, 3).map(slimFullItem);

    const locations = await step('List stock locations', () => this.client.call<unknown>('Inventory/GetStockLocations'));
    const locationId = this.config.get<string>('LINNWORKS_LOCATION_ID')?.trim() || (locations ? findLocationId(locations) : null);
    if (!locationId) return result;

    const bundle = await step('Find a bundle ("Pack of N") to inspect', async () => {
      const page = await this.client.call<unknown>('Stock/GetStockItems', { keyword: '', locationId, entriesPerPage: 50, pageNumber: 1 });
      const found = asList(page).find((i: any) => i?.IsCompositeParent === true);
      if (!found) throw new Error('No bundle among the first 50 items.');
      return found as any;
    });
    if (!bundle) return result;
    result.bundle = { itemNumber: bundle.ItemNumber, itemTitle: bundle.ItemTitle, stockItemId: bundle.StockItemId };

    await step('Read what the bundle is made of', async () => {
      const { value, label } = await this.firstThatWorks([
        { label: 'GetInventoryItemCompositions(inventoryItemId)', path: 'Inventory/GetInventoryItemCompositions', params: { inventoryItemId: bundle.StockItemId } },
        { label: 'GetInventoryItemsCompositionByIds(inventoryItemIds)', path: 'Inventory/GetInventoryItemsCompositionByIds', params: { inventoryItemIds: [bundle.StockItemId] } },
      ]);
      accepted.composition = label;
      result.composition = trim(value, 10);
    });
    return result;
  }

  /** Tries each request shape in turn; if none works, the error lists what Linnworks said to each. */
  private async firstThatWorks(variants: Variant[]): Promise<{ value: unknown; label: string }> {
    const errors: string[] = [];
    for (const v of variants) {
      try {
        return { value: await this.client.call<unknown>(v.path, v.params), label: v.label };
      } catch (e) {
        errors.push(`${v.label}: ${(e as Error).message}`);
      }
    }
    throw new Error(errors.join(' | '));
  }
}

function findLocationId(locations: unknown): string | null {
  const first = Array.isArray(locations) ? locations[0] : null;
  if (!first || typeof first !== 'object') return null;
  for (const key of LOCATION_ID_KEYS) {
    const v = (first as Record<string, unknown>)[key];
    if (typeof v === 'string' && v) return v;
  }
  return null;
}

/** Linnworks returns either a plain array or a page object with the rows under Data. */
function asList(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  const data = (value as { Data?: unknown } | null)?.Data;
  return Array.isArray(data) ? data : [];
}

/** Drops the bulky parts (images, long descriptions, per-channel text) and caps the lists, keeping the field names visible. */
function slimFullItem(item: any) {
  const { Images, ItemChannelDescriptions, ItemChannelTitles, ItemChannelPrices, MetaData, ...rest } = item ?? {};
  return {
    ...rest,
    StockLevels: trim(rest.StockLevels, 6),
    Suppliers: trim(rest.Suppliers, 3),
    ItemExtendedProperties: trim(rest.ItemExtendedProperties, 10),
  };
}
