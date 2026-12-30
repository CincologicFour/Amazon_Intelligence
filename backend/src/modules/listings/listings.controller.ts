import { BadRequestException, Body, Controller, Post, Query, Req, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { forAction } from '../../common/usage-quota.guard';
import { ListingsService } from './listings.service';
import { ListingText } from '../ai/keyword-extractor';
import { AplusContentInput } from '../ai/aplus-content-prompt';

interface AnalyzeListingDto {
  asin?: string;
  title: string;
  bullets: string[];
  description: string;
  productFacts?: {
    brand?: string | null;
    category?: string | null;
    price?: number | null;
    currency?: string | null;
    rating?: number | null;
    reviewCount?: number | null;
  };
}

interface KeywordGapDto {
  yourListing: ListingText;
  competitorAsin?: string;
  competitorListing?: ListingText;
}

interface ImageAnalysisDto {
  imageUrls: string[];
  productTitle?: string | null;
  category?: string | null;
}

@Controller('api/listings')
@UseGuards(SupabaseAuthGuard)
export class ListingsController {
  constructor(private readonly listingsService: ListingsService) {}

  @Post('analyze')
  @UseGuards(forAction('LISTING_OPTIMIZATION'))
  async analyze(@Body() dto: AnalyzeListingDto, @Req() req: any) {
    if (!dto || (!dto.title?.trim() && !(dto.bullets ?? []).some((b) => b?.trim()) && !dto.description?.trim())) {
      throw new BadRequestException('Provide at least a title, one bullet, or a description');
    }
    // eslint-disable-next-line no-console
    console.log(`[ListingsController] analyze() received request for user ${req.user?.id}`);
    const result = await this.listingsService.analyze(
      req.user.id,
      {
        asin: dto.asin,
        title: dto.title ?? '',
        bullets: dto.bullets ?? [],
        description: dto.description ?? '',
        productFacts: dto.productFacts,
      },
    );
    // eslint-disable-next-line no-console
    console.log(`[ListingsController] analyze() completed for user ${req.user?.id}`);
    return result;
  }

  // POST /api/listings/keyword-research — deterministic, no AI call, no quota impact from AI usage
  @Post('keyword-research')
  @UseGuards(forAction('KEYWORD_ANALYSIS'))
  async keywordResearch(@Body() dto: ListingText) {
    if (!dto?.title?.trim() && !(dto?.bullets ?? []).some((b) => b?.trim()) && !dto?.description?.trim()) {
      throw new BadRequestException('Provide at least a title, one bullet, or a description');
    }
    return this.listingsService.keywordResearch(dto);
  }

  // POST /api/listings/keyword-gap?marketplace=UK
  @Post('keyword-gap')
  @UseGuards(forAction('KEYWORD_ANALYSIS'))
  async keywordGap(@Body() dto: KeywordGapDto, @Query('marketplace') marketplace = 'UK') {
    if (!dto?.yourListing) {
      throw new BadRequestException('yourListing is required');
    }
    if (!dto.competitorAsin && !dto.competitorListing) {
      throw new BadRequestException('Provide either competitorAsin or competitorListing');
    }
    return this.listingsService.keywordGap(
      dto.yourListing,
      marketplace.toUpperCase(),
      dto.competitorAsin,
      dto.competitorListing,
    );
  }

  // POST /api/listings/image-analysis — uses Mistral's vision model, metered as AI_ANALYSIS
  @Post('image-analysis')
  @UseGuards(forAction('AI_ANALYSIS'))
  async imageAnalysis(@Body() dto: ImageAnalysisDto, @Req() req: any) {
    if (!Array.isArray(dto?.imageUrls) || dto.imageUrls.length === 0) {
      throw new BadRequestException('imageUrls must be a non-empty array');
    }
    if (dto.imageUrls.length > 8) {
      throw new BadRequestException('Maximum 8 images per request');
    }
    return this.listingsService.analyzeImages(req.user.id, dto.imageUrls, {
      productTitle: dto.productTitle,
      category: dto.category,
    });
  }

  // POST /api/listings/aplus-content — text-only AI, metered as LISTING_OPTIMIZATION
  @Post('aplus-content')
  @UseGuards(forAction('LISTING_OPTIMIZATION'))
  async aplusContent(@Body() dto: AplusContentInput, @Req() req: any) {
    try {
      return await this.listingsService.generateAplusContent(req.user.id, dto);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Provide at least')) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}
