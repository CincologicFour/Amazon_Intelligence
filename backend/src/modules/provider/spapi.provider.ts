import { Injectable, Logger } from '@nestjs/common';
import {
  AmazonDataProvider,
  BarcodeMatch,
  BarcodeQuery,
  BatchProductResult,
  FeeEstimate,
  ProviderUnavailableError,
} from './provider.interface';
import { BuyBoxPoint, Offer, PricePoint, Product, SalesRankPoint, Seller } from './models';
import { SpApiAuthService } from './spapi-auth.service';
import { AMAZON_RETAIL_SELLER_ID, getSpApiMarketplace } from './spapi-marketplaces';
import {
  applyCompetitiveSummary,
  CompetitiveSummaryDigest,
  digestCompetitiveSummary,
  normalizeSpApiCatalogItem,
  normalizeSpApiPricing,
  parseFeesEstimates,
  parseOwnPrices,
} from './spapi.normalizer';

const BATCH_SIZE = 20; // Amazon's max ASINs per searchCatalogItems / getCompetitiveSummary batch call
const MAX_RETRIES = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Conservative starting gaps between calls per operation (ms). SP-API tells us the
// real limit in the `x-amzn-RateLimit-Limit` response header; we adapt to that after
// the first response, so these only matter for the very first call.
const DEFAULT_INTERVAL_MS: Record<string, number> = { catalog: 500, pricing: 2000, offers: 1000, ownprice: 2000, fees: 2000 };

type Op = 'catalog' | 'pricing' | 'offers' | 'ownprice' | 'fees';

/**
 * Official Amazon Selling Partner API provider.
 *
 * Auth: Login-with-Amazon (LWA) refresh-token flow only — no AWS IAM / SigV4
 * signing is needed for these endpoints (see SpApiAuthService).
 *
 * Data sources:
 *  - Catalog Items 2022-04-01  -> title, brand, images, category, sales rank, listing text
 *  - Product Pricing 2022-05-01 getCompetitiveSummary -> Buy Box price, lowest new price
 *  - Product Pricing v0 getItemOffers -> per-seller offer list (existing Offers table)
 *
 * NOT available from SP-API: star rating, review count, price/BSR history.
 */
@Injectable()
export class SpApiProvider implements AmazonDataProvider {
  readonly name = 'SPAPI';
  private readonly logger = new Logger(SpApiProvider.name);

  private readonly nextSlot = new Map<Op, number>();
  private readonly intervalMs = new Map<Op, number>();

  constructor(private readonly auth: SpApiAuthService) {}

  /** Reserves the next call slot for an operation so concurrent callers queue instead of bursting. */
  private async waitTurn(op: Op) {
    const interval = this.intervalMs.get(op) ?? DEFAULT_INTERVAL_MS[op];
    const now = Date.now();
    const at = Math.max(now, this.nextSlot.get(op) ?? 0);
    this.nextSlot.set(op, at + interval);
    if (at > now) await sleep(at - now);
  }

  private async spApiRequest(
    op: Op,
    endpoint: string,
    method: 'GET' | 'POST',
    path: string,
    opts: { query?: Record<string, string>; body?: unknown } = {},
  ): Promise<any> {
    if (!this.auth.isConfigured()) {
      throw new ProviderUnavailableError(this.name, 'SP-API credentials are not set');
    }
    const url = new URL(`${endpoint}${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await this.waitTurn(op);
      const accessToken = await this.auth.getAccessToken();
      const res = await fetch(url.toString(), {
        method,
        headers: { 'x-amz-access-token': accessToken, 'content-type': 'application/json' },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });

      // Adapt spacing to the limit Amazon reports for this operation (requests/second).
      const limit = parseFloat(res.headers.get('x-amzn-ratelimit-limit') ?? '');
      if (Number.isFinite(limit) && limit > 0) {
        this.intervalMs.set(op, Math.ceil((1000 / limit) * 1.1));
      }

      if (res.status === 429 && attempt < MAX_RETRIES) {
        const base = this.intervalMs.get(op) ?? DEFAULT_INTERVAL_MS[op];
        const wait = base * 2 ** attempt + Math.random() * 250;
        this.logger.warn(`SP-API ${op} throttled (429); retry ${attempt + 1}/${MAX_RETRIES} in ${Math.round(wait)}ms`);
        await sleep(wait);
        continue;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.logger.error(`SP-API ${method} ${path} failed: ${res.status} — ${text.slice(0, 500)}`);
        let hint = '';
        if (res.status === 401) hint = ' (access token rejected — check client ID/secret/refresh token)';
        if (res.status === 403) hint = ' (app lacks the required role, e.g. Product Listing / Pricing, or wrong region)';
        throw new ProviderUnavailableError(this.name, `HTTP ${res.status}${hint}`);
      }
      return res.json();
    }
    throw new ProviderUnavailableError(this.name, 'still throttled after retries');
  }

  // ---------------------------------------------------------------- pricing

  /** Buy Box / lowest-price digest per ASIN for up to 20 ASINs in one call. Never throws for a single ASIN's failure. */
  private async getCompetitiveSummaries(asins: string[], marketplaceCode: string): Promise<Map<string, CompetitiveSummaryDigest>> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const out = new Map<string, CompetitiveSummaryDigest>();
    const data = await this.spApiRequest('pricing', mp.endpoint, 'POST', '/batches/products/pricing/2022-05-01/items/competitiveSummary', {
      body: {
        requests: asins.map((asin) => ({
          uri: '/products/pricing/2022-05-01/items/competitiveSummary',
          method: 'GET',
          asin,
          marketplaceId: mp.marketplaceId,
          includedData: ['featuredBuyingOptions', 'lowestPricedOffers'],
          lowestPricedOffersInputs: [{ itemCondition: 'New', offerType: 'Consumer' }],
        })),
      },
    });

    const responses: any[] = Array.isArray(data?.responses) ? data.responses : [];
    responses.forEach((r, i) => {
      const code = r?.status?.statusCode;
      if (code && code !== 200) return; // this ASIN has no pricing data; leave it out
      const body = r?.body ?? r;
      const asin: string | undefined = body?.asin ?? asins[i];
      if (asin) out.set(asin, digestCompetitiveSummary(body, this.auth.getSellerId(), AMAZON_RETAIL_SELLER_ID[marketplaceCode.toUpperCase()]));
    });

    // If we're not the featured offer and our offer wasn't among the 20 lowest, ask Amazon for our own
    // listing price directly so the "difference vs Buy Box" column can still be filled. Best effort.
    const sellerId = this.auth.getSellerId();
    if (sellerId) {
      const needOwn = [...out.entries()].filter(([, d]) => d.buyBoxStatus !== 'WON' && d.ourPrice === null).map(([a]) => a);
      if (needOwn.length > 0) {
        try {
          const own = await this.spApiRequest('ownprice', mp.endpoint, 'GET', '/products/pricing/v0/price', {
            query: { MarketplaceId: mp.marketplaceId, Asins: needOwn.join(','), ItemType: 'Asin', ItemCondition: 'New' },
          });
          for (const [asin, price] of parseOwnPrices(own)) {
            const d = out.get(asin);
            if (d) d.ourPrice = price;
          }
        } catch (e) {
          this.logger.warn(`Own-price lookup failed (${(e as Error).message}); our price may be blank for some ASINs`);
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- products

  async getProduct(asin: string, marketplaceCode: string): Promise<Product> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const catalog = await this.spApiRequest('catalog', mp.endpoint, 'GET', `/catalog/2022-04-01/items/${asin}`, {
      query: {
        marketplaceIds: mp.marketplaceId,
        includedData: 'attributes,images,productTypes,relationships,salesRanks,summaries',
      },
    });
    let product = normalizeSpApiCatalogItem(catalog, asin, marketplaceCode);

    // Pricing is a separate API/role; if it fails we still return the catalog data.
    try {
      const digests = await this.getCompetitiveSummaries([asin], marketplaceCode);
      product = applyCompetitiveSummary(product, digests.get(asin) ?? null);
    } catch (e) {
      this.logger.warn(`Pricing unavailable for ${asin}: ${(e as Error).message}`);
    }
    return product;
  }

  /** 20 ASINs per Catalog call + 20 per Pricing call. Results come back in input order. */
  async getProductsBatch(asins: string[], marketplaceCode: string): Promise<BatchProductResult[]> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const results: BatchProductResult[] = [];

    for (let i = 0; i < asins.length; i += BATCH_SIZE) {
      const chunk = asins.slice(i, i + BATCH_SIZE);

      let items: any[] = [];
      let chunkError: string | null = null;
      try {
        const data = await this.spApiRequest('catalog', mp.endpoint, 'GET', '/catalog/2022-04-01/items', {
          query: {
            identifiers: chunk.join(','),
            identifiersType: 'ASIN',
            marketplaceIds: mp.marketplaceId,
            includedData: 'attributes,images,productTypes,relationships,salesRanks,summaries',
            pageSize: String(BATCH_SIZE),
          },
        });
        items = Array.isArray(data?.items) ? data.items : [];
      } catch (e) {
        chunkError = (e as Error).message;
      }

      let digests = new Map<string, CompetitiveSummaryDigest>();
      let pricingWarning: string | null = null;
      if (!chunkError) {
        try {
          digests = await this.getCompetitiveSummaries(chunk, marketplaceCode);
        } catch (e) {
          pricingWarning = (e as Error).message;
          this.logger.warn(`Pricing batch failed (${pricingWarning}); returning catalog data without prices`);
        }
      }

      const byAsin = new Map<string, any>(items.map((it) => [String(it?.asin ?? '').toUpperCase(), it]));
      for (const asin of chunk) {
        if (chunkError) {
          results.push({ asin, product: null, error: chunkError });
          continue;
        }
        const item = byAsin.get(asin);
        if (!item) {
          results.push({ asin, product: null, error: 'Not found in this marketplace’s catalog' });
          continue;
        }
        const product = applyCompetitiveSummary(normalizeSpApiCatalogItem(item, asin, marketplaceCode), digests.get(asin) ?? null);
        results.push({ asin, product, error: null });
      }
    }
    return results;
  }

  // ---------------------------------------------------------------- sourcing helpers

  /** Barcode -> ASIN(s) via Catalog search (up to 20 codes of one type per call). */
  async findAsinsByBarcodes(queries: BarcodeQuery[], marketplaceCode: string): Promise<Map<string, BarcodeMatch>> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const out = new Map<string, BarcodeMatch>();
    const strip = (v: string) => v.replace(/\D/g, '').replace(/^0+/, '');

    const byType = new Map<string, BarcodeQuery[]>();
    for (const q of queries) byType.set(q.type, [...(byType.get(q.type) ?? []), q]);

    for (const [type, group] of byType) {
      for (let i = 0; i < group.length; i += BATCH_SIZE) {
        const chunk = group.slice(i, i + BATCH_SIZE);
        try {
          const data = await this.spApiRequest('catalog', mp.endpoint, 'GET', '/catalog/2022-04-01/items', {
            query: {
              identifiers: chunk.map((c) => c.code).join(','),
              identifiersType: type,
              marketplaceIds: mp.marketplaceId,
              includedData: 'identifiers,summaries',
              pageSize: String(BATCH_SIZE),
            },
          });
          const items: any[] = Array.isArray(data?.items) ? data.items : [];

          // Which of our barcodes does each returned item carry?
          const itemCodes = items.map((it) => {
            const entry = (it?.identifiers ?? []).find((e: any) => e?.marketplaceId === mp.marketplaceId) ?? it?.identifiers?.[0];
            return new Set<string>((entry?.identifiers ?? []).map((x: any) => strip(String(x?.identifier ?? ''))));
          });

          for (const q of chunk) {
            const wanted = strip(q.code);
            let asins = items.filter((_, idx) => itemCodes[idx].has(wanted)).map((it) => String(it.asin).toUpperCase());
            // If Amazon didn't echo identifiers back and we asked about a single code, trust the result.
            if (asins.length === 0 && chunk.length === 1 && items.length > 0 && itemCodes.every((s) => s.size === 0)) {
              asins = items.map((it) => String(it.asin).toUpperCase());
            }
            out.set(q.code, { asins: [...new Set(asins)], error: null });
          }
        } catch (e) {
          for (const q of chunk) out.set(q.code, { asins: [], error: (e as Error).message });
        }
      }
    }
    return out;
  }

  /** Product Fees estimate (referral + FBA/other) at a given selling price, up to 20 ASINs per call. */
  async getFeesEstimates(
    items: { asin: string; price: number }[],
    marketplaceCode: string,
    fulfilledByAmazon: boolean,
  ): Promise<Map<string, FeeEstimate>> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const currency = (await import('../../config/marketplaces.config')).getMarketplace(marketplaceCode).currency;
    const out = new Map<string, FeeEstimate>();
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const chunk = items.slice(i, i + BATCH_SIZE);
      try {
        const data = await this.spApiRequest('fees', mp.endpoint, 'POST', '/products/fees/v0/feesEstimate', {
          body: chunk.map((it) => ({
            IdType: 'ASIN',
            IdValue: it.asin,
            FeesEstimateRequest: {
              MarketplaceId: mp.marketplaceId,
              IsAmazonFulfilled: fulfilledByAmazon,
              Identifier: it.asin,
              PriceToEstimateFees: { ListingPrice: { CurrencyCode: currency, Amount: it.price } },
            },
          })),
        });
        for (const [k, v] of parseFeesEstimates(data)) out.set(k, v);
      } catch (e) {
        this.logger.warn(`Fees estimate batch failed: ${(e as Error).message}`);
      }
      for (const it of chunk) {
        if (!out.has(it.asin.toUpperCase())) {
          out.set(it.asin.toUpperCase(), { asin: it.asin, totalFees: null, referralFee: null, error: 'Fee estimate not returned by Amazon' });
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- offers

  async getOffers(asin: string, marketplaceCode: string): Promise<Offer[]> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const data = await this.spApiRequest('offers', mp.endpoint, 'GET', `/products/pricing/v0/items/${asin}/offers`, {
      query: { MarketplaceId: mp.marketplaceId, ItemCondition: 'New' },
    });
    return normalizeSpApiPricing(data);
  }

  // SP-API only exposes current-state data — no history.
  async getPriceHistory(): Promise<PricePoint[]> {
    return [];
  }
  async getSalesRankHistory(): Promise<SalesRankPoint[]> {
    return [];
  }
  async getBuyBoxHistory(): Promise<BuyBoxPoint[]> {
    return [];
  }

  async getSeller(): Promise<Seller> {
    throw new ProviderUnavailableError(this.name, 'getSeller not yet implemented for SP-API');
  }
  async getSellerOffers(): Promise<Offer[]> {
    throw new ProviderUnavailableError(this.name, 'getSellerOffers not yet implemented for SP-API');
  }

  async searchProducts(query: string, marketplaceCode: string): Promise<Product[]> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const data = await this.spApiRequest('catalog', mp.endpoint, 'GET', '/catalog/2022-04-01/items', {
      query: {
        keywords: query,
        marketplaceIds: mp.marketplaceId,
        includedData: 'images,productTypes,salesRanks,summaries',
        pageSize: '20',
      },
    });
    const items: any[] = Array.isArray(data?.items) ? data.items : [];
    return items.map((it) => normalizeSpApiCatalogItem(it, it.asin, marketplaceCode));
  }

  async getBestSellerList(): Promise<Product[]> {
    throw new ProviderUnavailableError(this.name, 'getBestSellerList not yet implemented for SP-API');
  }
}
