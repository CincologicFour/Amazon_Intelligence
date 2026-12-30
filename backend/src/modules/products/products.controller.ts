import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { forAction } from '../../common/usage-quota.guard';
import { ProductsService } from './products.service';
import { isValidAsin, normalizeAsin } from './asin.util';

@Controller('api/products')
@UseGuards(SupabaseAuthGuard)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  // GET /api/products/search?query=...&marketplace=UK
  // Must be registered before ':asin' — otherwise Nest matches "search" as an ASIN param.
  @Get('search')
  @UseGuards(forAction('PRODUCT_FINDER'))
  async search(@Query('query') query: string, @Query('marketplace') marketplace = 'UK') {
    if (!query?.trim()) {
      throw new BadRequestException('query is required');
    }
    return this.productsService.search(query.trim(), marketplace.toUpperCase());
  }

  // GET /api/products/:asin?marketplace=UK
  @Get(':asin')
  @UseGuards(forAction('ASIN_LOOKUP'))
  async getProduct(@Param('asin') asinParam: string, @Query('marketplace') marketplace = 'UK') {
    const asin = normalizeAsin(asinParam);
    if (!isValidAsin(asin)) {
      throw new BadRequestException(`"${asinParam}" is not a valid ASIN`);
    }
    return this.productsService.lookup(asin, marketplace.toUpperCase());
  }

  // GET /api/products/:asin/offers?marketplace=UK
  @Get(':asin/offers')
  @UseGuards(forAction('ASIN_LOOKUP'))
  async getOffers(@Param('asin') asinParam: string, @Query('marketplace') marketplace = 'UK') {
    const asin = normalizeAsin(asinParam);
    if (!isValidAsin(asin)) {
      throw new BadRequestException(`"${asinParam}" is not a valid ASIN`);
    }
    return this.productsService.getOffers(asin, marketplace.toUpperCase());
  }

  // GET /api/products/:asin/opportunity-score?marketplace=UK
  @Get(':asin/opportunity-score')
  @UseGuards(forAction('PRODUCT_ANALYSIS'))
  async getOpportunityScore(@Param('asin') asinParam: string, @Query('marketplace') marketplace = 'UK') {
    const asin = normalizeAsin(asinParam);
    if (!isValidAsin(asin)) {
      throw new BadRequestException(`"${asinParam}" is not a valid ASIN`);
    }
    return this.productsService.getOpportunityScore(asin, marketplace.toUpperCase());
  }

  // GET /api/products/:asin/ai-analysis?marketplace=UK — the only AI-metered route here
  @Get(':asin/ai-analysis')
  @UseGuards(forAction('AI_ANALYSIS'))
  async aiAnalysis(@Param('asin') asinParam: string, @Query('marketplace') marketplace = 'UK', @Req() req: any) {
    const asin = normalizeAsin(asinParam);
    if (!isValidAsin(asin)) {
      throw new BadRequestException(`"${asinParam}" is not a valid ASIN`);
    }
    return this.productsService.aiProductAnalysis(req.user.id, asin, marketplace.toUpperCase());
  }
}
