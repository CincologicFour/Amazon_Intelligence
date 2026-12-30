import { Inject, Injectable, Logger } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { AmazonDataProvider } from '../provider/provider.interface';
import { Product } from '../provider/models';
import { AMAZON_DATA_PROVIDER } from '../provider/provider.factory';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';
import { calculateOpportunityScore, OpportunityScoreResult } from './opportunity-score';
import { MistralService } from '../ai/mistral.service';
import { AiCacheService } from '../ai/ai-cache.service';
import { buildProductAnalysisPrompt } from '../ai/product-analysis-prompt';

const FRESHNESS_WINDOW_MS = 6 * 60 * 60 * 1000; // 6h — product data, configurable later
const OFFERS_FRESHNESS_WINDOW_MS = 15 * 60 * 1000; // 15 min — offers change more often, but this
// still prevents the exact bug we hit: two AI features on the same page both re-fetching offers
// from the paid/rate-limited provider within seconds of each other.

export interface BulkLookupResult {
  asin: string;
  status: 'OK' | 'NOT_FOUND' | 'ERROR';
  source: 'cache' | 'live';
  /** products-table shaped row (snake_case) when status is OK */
  row: Record<string, any> | null;
  error: string | null;
}

/**
 * Implements the ASIN search flow from spec §5:
 * check cache freshness → provider call → normalize → persist → return.
 * AI analysis is deliberately NOT triggered here (only on explicit request, §29).
 */
@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    @Inject(AMAZON_DATA_PROVIDER) private readonly provider: AmazonDataProvider,
    @Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient,
    private readonly mistral: MistralService,
    private readonly aiCache: AiCacheService,
  ) {}

  async lookup(asin: string, marketplaceId: string) {
    const { data: existing } = await this.supabase
      .from('products')
      .select('*')
      .eq('asin', asin)
      .eq('marketplace_id', marketplaceId)
      .maybeSingle();

    const isFresh =
      existing?.last_provider_sync &&
      Date.now() - new Date(existing.last_provider_sync).getTime() < FRESHNESS_WINDOW_MS;

    if (isFresh) {
      this.logger.debug(`Cache hit for ${asin}/${marketplaceId}`);
      return existing;
    }

    const product = await this.provider.getProduct(asin, marketplaceId);

    const { data: saved, error } = await this.supabase
      .from('products')
      .upsert(this.toRow(product, marketplaceId), { onConflict: 'asin,marketplace_id' })
      .select()
      .single();

    if (error) {
      this.logger.error(`Failed to persist product ${asin}: ${error.message}`);
      throw error;
    }

    return saved;
  }

  /** Internal Product -> `products` table row. Single mapping used by lookup() and bulk. */
  private toRow(product: Product, marketplaceId: string) {
    return {
      asin: product.asin,
      marketplace_id: marketplaceId,
      parent_asin: product.parentAsin,
      title: product.title,
      brand: product.brand,
      manufacturer: product.manufacturer,
      product_group: product.productGroup,
      category: product.category,
      subcategory: product.subcategory,
      product_type: product.productType,
      image_url: product.imageUrl,
      rating: product.rating,
      review_count: product.reviewCount,
      current_price: product.currentPrice,
      current_buy_box: product.currentBuyBox,
      current_sales_rank: product.currentSalesRank,
      currency: product.currency,
      availability: product.availability,
      is_amazon_selling: product.isAmazonSelling,
      raw_provider_data: product.raw,
      last_provider_sync: new Date().toISOString(),
    };
  }

  /**
   * Bulk lookup for the Excel upload. Serves fresh rows from the DB cache, fetches the
   * rest from the provider in batches (SP-API: 20 ASINs per call), persists them, and
   * returns one result per input ASIN in the same order. A failure on one ASIN never
   * fails the others.
   */
  async lookupMany(
    asins: string[],
    marketplaceId: string,
    onProgress?: (done: number) => void,
    opts: { useCache?: boolean } = {},
  ): Promise<BulkLookupResult[]> {
    const results = new Map<string, BulkLookupResult>();

    // 1) fresh cache hits
    const cutoff = Date.now() - FRESHNESS_WINDOW_MS;
    for (let i = 0; opts.useCache !== false && i < asins.length; i += 100) {
      const { data } = await this.supabase
        .from('products')
        .select('*')
        .eq('marketplace_id', marketplaceId)
        .in('asin', asins.slice(i, i + 100));
      for (const row of data ?? []) {
        if (row.last_provider_sync && new Date(row.last_provider_sync).getTime() > cutoff) {
          results.set(row.asin, { asin: row.asin, status: 'OK', source: 'cache', row, error: null });
        }
      }
    }
    onProgress?.(results.size);

    // 2) everything else from the provider
    const missing = asins.filter((a) => !results.has(a));
    const CHUNK = 20;
    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK);
      let batch: { asin: string; product: Product | null; error: string | null }[];
      try {
        if (this.provider.getProductsBatch) {
          batch = await this.provider.getProductsBatch(chunk, marketplaceId);
        } else {
          batch = [];
          for (const asin of chunk) {
            try {
              batch.push({ asin, product: await this.provider.getProduct(asin, marketplaceId), error: null });
            } catch (e) {
              batch.push({ asin, product: null, error: (e as Error).message });
            }
          }
        }
      } catch (e) {
        batch = chunk.map((asin) => ({ asin, product: null, error: (e as Error).message }));
      }

      const okRows = batch.filter((b) => b.product).map((b) => this.toRow(b.product!, marketplaceId));
      if (okRows.length > 0) {
        const { error } = await this.supabase.from('products').upsert(okRows, { onConflict: 'asin,marketplace_id' });
        if (error) this.logger.error(`Bulk persist failed (results still returned): ${error.message}`);
      }

      for (const b of batch) {
        if (b.product) {
          results.set(b.asin, { asin: b.asin, status: 'OK', source: 'live', row: this.toRow(b.product, marketplaceId), error: null });
        } else {
          const notFound = /not found/i.test(b.error ?? '');
          results.set(b.asin, {
            asin: b.asin,
            status: notFound ? 'NOT_FOUND' : 'ERROR',
            source: 'live',
            row: null,
            error: b.error ?? 'Unknown error',
          });
        }
      }
      onProgress?.(results.size);
    }

    return asins.map(
      (a) => results.get(a) ?? { asin: a, status: 'ERROR' as const, source: 'live' as const, row: null, error: 'No result returned' },
    );
  }

  /**
   * Fetches current offers for a product, upserts sellers (§11) and offers
   * (§10 — these are current-state rows, unlike price_history which is
   * append-only). Requires the product to already exist locally.
   */
  async getOffers(asin: string, marketplaceId: string) {
    const { data: product } = await this.supabase
      .from('products')
      .select('id')
      .eq('asin', asin)
      .eq('marketplace_id', marketplaceId)
      .maybeSingle();

    if (!product) {
      // Trigger a lookup first so offers has a product_id to attach to.
      await this.lookup(asin, marketplaceId);
    }

    const { data: productRow } = await this.supabase
      .from('products')
      .select('id')
      .eq('asin', asin)
      .eq('marketplace_id', marketplaceId)
      .single();

    const offers = await this.provider.getOffers(asin, marketplaceId);

    for (const offer of offers) {
      const { data: seller } = await this.supabase
        .from('sellers')
        .upsert(
          {
            provider_seller_id: offer.sellerId,
            seller_name: offer.sellerName,
            is_amazon: offer.isAmazon,
            last_seen: new Date().toISOString(),
          },
          { onConflict: 'provider_seller_id' },
        )
        .select('id')
        .single();

      await this.supabase.from('offers').upsert(
        {
          product_id: productRow!.id,
          seller_id: seller?.id,
          seller_name: offer.sellerName,
          price: offer.price,
          shipping: offer.shipping,
          total_price: offer.totalPrice,
          currency: offer.currency,
          condition: offer.condition,
          is_fba: offer.isFba,
          is_prime: offer.isPrime,
          is_amazon: offer.isAmazon,
          buy_box: offer.buyBox,
          stock: offer.stock,
          offer_position: offer.offerPosition,
          last_seen: new Date().toISOString(),
        },
        { onConflict: 'product_id,seller_id' },
      );
    }

    return offers;
  }

  /**
   * Free-form product search (§35, Product Finder foundation). Does NOT
   * persist results to the products table — search results are transient
   * browsing data, not something we cache/track until the user opens one.
   */
  async search(query: string, marketplaceId: string) {
    return this.provider.searchProducts(query, marketplaceId);
  }

  /**
   * Computes the deterministic opportunity score (§18) from the cached
   * product row + a fresh offers count. Ensures the product exists locally
   * first (triggers a lookup if not), same pattern as getOffers().
   */
  async getOpportunityScore(asin: string, marketplaceId: string): Promise<OpportunityScoreResult> {
    const { product, offers } = await this.getProductWithOffersForScoring(asin, marketplaceId);
    return calculateOpportunityScore({
      currentSalesRank: product?.current_sales_rank ?? null,
      reviewCount: product?.review_count ?? null,
      currentPrice: product?.current_price ?? null,
      sellerCount: offers.length > 0 ? offers.length : null,
    });
  }

  /** Shared by getOpportunityScore and aiProductAnalysis so both use identical, consistent data. */
  private async getProductWithOffersForScoring(asin: string, marketplaceId: string) {
    const { data: existingProduct } = await this.supabase
      .from('products')
      .select('id, title, brand, category, current_sales_rank, review_count, current_price, currency')
      .eq('asin', asin)
      .eq('marketplace_id', marketplaceId)
      .maybeSingle();

    if (existingProduct) {
      // Product already cached — only the offers freshness check/fetch remains.
      const offers = await this.getOffersForScoring(existingProduct.id, asin, marketplaceId);
      return { product: existingProduct, offers };
    }

    // Cold cache: product lookup and offers fetch are independent network
    // calls to the same provider — run them concurrently instead of one
    // after the other. This is the single biggest latency win available
    // without changing what data we actually need.
    const [, offers] = await Promise.all([
      this.lookup(asin, marketplaceId),
      this.provider.getOffers(asin, marketplaceId),
    ]);

    const { data: product } = await this.supabase
      .from('products')
      .select('id, title, brand, category, current_sales_rank, review_count, current_price, currency')
      .eq('asin', asin)
      .eq('marketplace_id', marketplaceId)
      .single();

    return { product, offers };
  }

  /**
   * Returns just the offer count needed for scoring, reusing a recent DB
   * snapshot when available instead of re-hitting the (rate-limited) provider.
   * This is what prevents two AI features on the same page — or repeated
   * clicks — from each burning a separate provider call within minutes of
   * each other.
   */
  private async getOffersForScoring(productId: string, asin: string, marketplaceId: string): Promise<unknown[]> {
    const cutoff = new Date(Date.now() - OFFERS_FRESHNESS_WINDOW_MS).toISOString();
    const { count } = await this.supabase
      .from('offers')
      .select('id', { count: 'exact', head: true })
      .eq('product_id', productId)
      .gte('last_seen', cutoff);

    if (count && count > 0) {
      this.logger.debug(`Offers cache hit for scoring (product ${productId}), count=${count}`);
      return new Array(count).fill(null); // only .length is used by callers here
    }

    return this.provider.getOffers(asin, marketplaceId);
  }

  /**
   * AI Product Analysis (§29/§52). Interprets the deterministic Opportunity
   * Score (never recalculates it) plus raw analytics in plain English, with
   * prioritized recommendations. Cached the same way as every other
   * AI-backed feature (§31). Returns the score alongside the AI response so
   * callers never need a second round-trip (and a second provider call) just
   * to show both together.
   */
  async aiProductAnalysis(userId: string, asin: string, marketplaceId: string) {
    const { product, offers } = await this.getProductWithOffersForScoring(asin, marketplaceId);

    const opportunityScore = calculateOpportunityScore({
      currentSalesRank: product?.current_sales_rank ?? null,
      reviewCount: product?.review_count ?? null,
      currentPrice: product?.current_price ?? null,
      sellerCount: offers.length > 0 ? offers.length : null,
    });

    const { structuredInput, instructions } = buildProductAnalysisPrompt({
      asin,
      title: product?.title ?? null,
      brand: product?.brand ?? null,
      category: product?.category ?? null,
      currentPrice: product?.current_price ?? null,
      currency: product?.currency ?? 'GBP',
      currentSalesRank: product?.current_sales_rank ?? null,
      rating: null, // not selected above — analytics here focuses on opportunity-score inputs
      reviewCount: product?.review_count ?? null,
      sellerCount: offers.length > 0 ? offers.length : null,
      opportunityScore: opportunityScore.overallScore,
      opportunityComponents: opportunityScore.components.map((c) => ({
        label: c.label,
        score: c.score,
        available: c.available,
      })),
    });

    const analysis = await this.aiCache.cachedCall(
      'PRODUCT_ANALYSIS',
      structuredInput,
      this.mistral.getModel(),
      userId,
      product?.id ?? null,
      () => this.mistral.analyze('PRODUCT_ANALYSIS', structuredInput, instructions),
    );

    return { opportunityScore, analysis };
  }
}
