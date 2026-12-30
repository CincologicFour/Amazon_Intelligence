export interface ProductAnalysisInput {
  asin: string;
  title: string | null;
  brand: string | null;
  category: string | null;
  currentPrice: number | null;
  currency: string;
  currentSalesRank: number | null;
  rating: number | null;
  reviewCount: number | null;
  sellerCount: number | null;
  opportunityScore: number | null;
  opportunityComponents: { label: string; score: number | null; available: boolean }[];
}

export interface BuiltProductAnalysisPrompt {
  structuredInput: Record<string, unknown>;
  instructions: string;
}

/**
 * Builds structured input + instructions for AI Product Analysis (§29/§52).
 * This interprets the deterministic Opportunity Score (already computed by
 * opportunity-score.ts) and raw product metrics in plain English — it does
 * NOT recompute or override the score itself, since that must stay
 * deterministic per §18. Pure function — no I/O — fully unit-testable.
 */
export function buildProductAnalysisPrompt(input: ProductAnalysisInput): BuiltProductAnalysisPrompt {
  const structuredInput: Record<string, unknown> = {
    asin: input.asin,
    product: {
      title: input.title,
      brand: input.brand,
      category: input.category,
    },
    analytics: {
      current_price: input.currentPrice,
      currency: input.currency,
      current_sales_rank: input.currentSalesRank,
      rating: input.rating,
      review_count: input.reviewCount,
      seller_count: input.sellerCount,
    },
    // Pre-computed deterministically — the AI explains this, never recalculates it.
    opportunity_score: {
      overall: input.opportunityScore,
      components: input.opportunityComponents,
    },
  };

  const instructions = [
    'Explain this product\'s opportunity score and underlying metrics in plain English for an',
    'Amazon seller deciding whether to enter this market. The opportunity_score was already',
    'computed deterministically — do NOT recalculate, second-guess, or state a different overall',
    'number than the one given.',
    'Summarize what is driving the score (which components are strong/weak) in "summary".',
    'List concrete strengths and weaknesses grounded ONLY in the analytics provided.',
    'Give prioritized recommendations for a seller considering this product — e.g. entry risk,',
    'what to watch, or what data gaps mean they should investigate further before committing.',
    'Do NOT state or imply a specific sales volume, revenue figure, or "will sell X units" claim',
    'unless that exact figure was supplied in analytics — none was, so do not invent one.',
    'Do NOT guarantee this will be profitable or successful — frame everything as analysis, not a promise.',
    'If review_count, current_sales_rank, or seller_count is null, explicitly note that gap rather',
    'than guessing a plausible-sounding number.',
    'Leave optimized_content out entirely (set it to null) — this analysis is not about listing copy.',
  ].join(' ');

  return { structuredInput, instructions };
}
