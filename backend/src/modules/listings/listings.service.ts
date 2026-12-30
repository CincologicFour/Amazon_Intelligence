import { Inject, Injectable } from '@nestjs/common';
import { AiUnavailableError, MistralService } from '../ai/mistral.service';
import { AiCacheService } from '../ai/ai-cache.service';
import { buildListingOptimizerPrompt, ListingOptimizerInput } from '../ai/listing-prompt';
import { extractKeywords, ListingText } from '../ai/keyword-extractor';
import { analyzeKeywordGap } from '../ai/keyword-gap';
import { buildImageAnalysisPrompt, ImageAnalysisContext } from '../ai/image-analysis-prompt';
import { buildAplusContentPrompt, AplusContentInput } from '../ai/aplus-content-prompt';
import { AmazonDataProvider } from '../provider/provider.interface';
import { AMAZON_DATA_PROVIDER } from '../provider/provider.factory';

const ANALYSIS_TYPE = 'LISTING_OPTIMIZATION';

@Injectable()
export class ListingsService {
  constructor(
    private readonly mistral: MistralService,
    private readonly aiCache: AiCacheService,
    @Inject(AMAZON_DATA_PROVIDER) private readonly provider: AmazonDataProvider,
  ) {}

  /**
   * Runs (or reuses a cached) listing analysis. Implements the AI cost
   * control from §31: identical structured input + model within the TTL
   * reuses the stored response instead of calling Mistral again.
   */
  async analyze(userId: string, input: ListingOptimizerInput, productId?: string) {
    const { structuredInput, instructions } = buildListingOptimizerPrompt(input);
    return this.aiCache.cachedCall(
      ANALYSIS_TYPE,
      structuredInput,
      this.mistral.getModel(),
      userId,
      productId ?? null,
      () => this.mistral.analyze(ANALYSIS_TYPE, structuredInput, instructions),
    );
  }

  /**
   * Deterministic keyword extraction (§25) — no AI, no paid search-volume
   * API. Every result is frequency/position-based "estimated relevance",
   * never presented as real Amazon search volume.
   */
  keywordResearch(listing: ListingText) {
    return extractKeywords(listing);
  }

  /**
   * Keyword Gap Analysis (§26). Fetches the competitor's title +
   * about_product/description straight from the provider — this is a
   * lightweight, uncached read since gap analysis is inherently a one-off
   * comparison, not something worth persisting to the products table.
   */
  async keywordGap(yourListing: ListingText, marketplaceId: string, competitorAsin?: string, competitorListing?: ListingText) {
    let competitor = competitorListing;

    if (!competitor && competitorAsin) {
      const product = await this.provider.getProduct(competitorAsin, marketplaceId);
      const raw = product.raw as Record<string, unknown> | undefined;
      competitor = {
        title: product.title,
        bullets: Array.isArray(raw?.about_product) ? (raw!.about_product as string[]) : [],
        description: typeof raw?.product_description === 'string' ? (raw!.product_description as string) : null,
      };
    }

    if (!competitor) {
      throw new Error('Provide either competitorAsin or competitorListing');
    }

    return analyzeKeywordGap(yourListing, competitor);
  }

  /**
   * Image Analyzer (§33). Uses Mistral's vision model. Cached the same way
   * as listing analysis (§31) — identical image set + context reuses the
   * stored response within the TTL rather than re-calling the vision API.
   */
  async analyzeImages(userId: string, imageUrls: string[], context?: ImageAnalysisContext) {
    const visionModel = this.mistral.getVisionModel();
    if (!visionModel) {
      // Fail before even touching the cache — the underlying call would throw the same error,
      // but this avoids passing a null cache key and gives the reason sooner.
      throw new AiUnavailableError(
        `${this.mistral.getProviderName()} has no free vision model — set AI_PROVIDER=OPENROUTER for image analysis`,
      );
    }
    const instructions = buildImageAnalysisPrompt(imageUrls.length, context);
    const structuredInput = { imageUrls, context: context ?? null };
    return this.aiCache.cachedCall(
      'IMAGE_ANALYSIS',
      structuredInput,
      visionModel,
      userId,
      null,
      () => this.mistral.analyzeImages(instructions, imageUrls),
    );
  }

  /**
   * A+ Content Assistant (§34). Text-only, uses the standard model. Same
   * caching pattern as everything else here.
   */
  async generateAplusContent(userId: string, input: AplusContentInput) {
    const { structuredInput, instructions } = buildAplusContentPrompt(input);
    return this.aiCache.cachedCall(
      'APLUS_CONTENT',
      structuredInput,
      this.mistral.getModel(),
      userId,
      null,
      () => this.mistral.generateAplusContent(structuredInput, instructions),
    );
  }
}