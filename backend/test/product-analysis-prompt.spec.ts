import { buildProductAnalysisPrompt, ProductAnalysisInput } from '../src/modules/ai/product-analysis-prompt';

const baseInput: ProductAnalysisInput = {
  asin: 'B0GGT5PBKK',
  title: 'Test Kettle',
  brand: 'Acme',
  category: 'Kitchen',
  currentPrice: 19.99,
  currency: 'GBP',
  currentSalesRank: 5000,
  rating: 4.3,
  reviewCount: 200,
  sellerCount: 5,
  opportunityScore: 62,
  opportunityComponents: [
    { label: 'Demand', score: 70, available: true },
    { label: 'Competition', score: 55, available: true },
  ],
};

describe('buildProductAnalysisPrompt', () => {
  it('includes the product, analytics, and opportunity score in structured input', () => {
    const { structuredInput } = buildProductAnalysisPrompt(baseInput);
    expect(structuredInput.asin).toBe('B0GGT5PBKK');
    expect((structuredInput.product as any).title).toBe('Test Kettle');
    expect((structuredInput.analytics as any).current_price).toBe(19.99);
    expect((structuredInput.opportunity_score as any).overall).toBe(62);
  });

  it('passes through null fields rather than filling in guesses', () => {
    const input = { ...baseInput, currentSalesRank: null, reviewCount: null, sellerCount: null };
    const { structuredInput } = buildProductAnalysisPrompt(input);
    const analytics = structuredInput.analytics as any;
    expect(analytics.current_sales_rank).toBeNull();
    expect(analytics.review_count).toBeNull();
    expect(analytics.seller_count).toBeNull();
  });

  it('instructs the model not to recalculate or override the opportunity score', () => {
    const { instructions } = buildProductAnalysisPrompt(baseInput);
    expect(instructions).toMatch(/do not recalculate/i);
  });

  it('instructs the model not to invent sales volume or revenue figures', () => {
    const { instructions } = buildProductAnalysisPrompt(baseInput);
    expect(instructions).toMatch(/do not state or imply a specific sales volume/i);
  });

  it('instructs the model not to guarantee profitability or success', () => {
    const { instructions } = buildProductAnalysisPrompt(baseInput);
    expect(instructions).toMatch(/do not guarantee this will be profitable/i);
  });

  it('instructs the model to flag missing data rather than guess', () => {
    const { instructions } = buildProductAnalysisPrompt(baseInput);
    expect(instructions).toMatch(/explicitly note that gap rather/i);
  });

  it('instructs the model to omit optimized_content since this is not listing copy', () => {
    const { instructions } = buildProductAnalysisPrompt(baseInput);
    expect(instructions).toMatch(/leave optimized_content out entirely/i);
  });

  it('includes the opportunity score components array unchanged', () => {
    const { structuredInput } = buildProductAnalysisPrompt(baseInput);
    expect((structuredInput.opportunity_score as any).components).toEqual(baseInput.opportunityComponents);
  });
});
