export interface ListingOptimizerInput {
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

export interface BuiltPrompt {
  structuredInput: Record<string, unknown>;
  instructions: string;
}

/**
 * Builds the structured input + task instructions sent to MistralService.
 * Pure function — no I/O — so it's fully unit-testable without a live API
 * key. Per §20/§29, only fields the caller actually supplied are included;
 * nothing is invented here, and the instructions explicitly forbid Mistral
 * from inventing facts not present in this structured input.
 */
export function buildListingOptimizerPrompt(input: ListingOptimizerInput): BuiltPrompt {
  if (!input.title?.trim() && input.bullets.every((b) => !b.trim()) && !input.description?.trim()) {
    throw new Error('At least one of title, bullets, or description must be provided');
  }

  const structuredInput: Record<string, unknown> = {
    current_listing: {
      title: input.title?.trim() || null,
      bullets: input.bullets.map((b) => b.trim()).filter(Boolean),
      description: input.description?.trim() || null,
    },
  };

  if (input.asin) structuredInput.asin = input.asin;

  if (input.productFacts) {
    const facts = Object.fromEntries(
      Object.entries(input.productFacts).filter(([, v]) => v != null),
    );
    if (Object.keys(facts).length > 0) {
      structuredInput.verified_product_facts = facts;
    }
  }

const instructions = [
  'Act as an expert Amazon UK marketplace listing optimisation specialist.',
  'Analyse the supplied Amazon listing, including its title, bullet points, description and verified product facts.',

  // LISTING QUALITY ANALYSIS
  'Evaluate the listing for SEO keyword coverage, title structure, readability, bullet point quality, description quality, factual accuracy and potential Amazon compliance risks.',
  'Give an honest overall listing quality score from 0 to 100.',
  'Provide a score_breakdown with: seo_keyword_coverage (25), title_quality (20), bullet_point_quality (20), description_quality (15), factual_accuracy (10), compliance_readability (10).',
  'The overall_score must equal the sum of the six score_breakdown categories.',
  'List specific strengths and weaknesses based on the actual listing. Avoid generic feedback.',

  // TITLE OPTIMISATION
  'Generate an improved Amazon title using the verified brand, product type, variant, relevant keywords and verified size or quantity.',
  'Prioritise the most relevant search terms near the beginning of the title.',
  'Use natural keyword placement without keyword stuffing or unnecessary repetition.',
  'Follow applicable Amazon UK category-specific title requirements and character limits.',
  'Keep the original product identity, brand and variant accurate.',
  'Do not add promotional wording, subjective superlatives or unsupported claims.',

  // BULLET POINT OPTIMISATION
  'Generate EXACTLY 5 detailed and informative bullet points.',
  'Each bullet must start with a short, descriptive feature heading followed by a colon.',
  'Explain the actual product feature and its relevant customer benefit.',
  'Make every bullet distinct, useful and sufficiently descriptive.',
  'Naturally include relevant search keywords without repetition.',
  'Avoid generic statements such as Great Quality, Best Product or Excellent Value.',
  'Do not invent ingredients, usage instructions, compatibility or product benefits.',

  // DESCRIPTION OPTIMISATION
  'Generate a complete, informative and customer-friendly product description.',
  'The optimized_content.description field is MANDATORY and must NEVER be empty or omitted.',
  'If the original listing has no description, create a new description using verified_product_facts and current_listing.',
  'Use clear paragraphs and natural keyword placement.',
  'Explain what the product is, its verified characteristics, variant and relevant benefits.',
  'Avoid copying the title or repeating the bullet points word for word.',
  'If product information is limited, write a shorter but accurate description rather than inventing details.',

  // FACTUAL ACCURACY
  'Use ONLY facts present in current_listing or verified_product_facts.',
  'Never invent or assume ingredients, materials, dimensions, weight, specifications, certifications, statistics, awards, testing results or performance claims.',
  'Do not change the actual product identity, intended purpose, brand, formulation, fragrance, flavour or size.',
  'Never convert an unsupported original claim into a verified product fact.',
  'Identify unverifiable statements from the original listing in unsupported_claims.',
  'For each unsupported claim, explain why it is unverified and recommend whether to remove or rewrite it.',
  'Do not automatically label a claim false simply because supporting information is missing.',

  // AMAZON COMPLIANCE
  'Identify potential Amazon compliance issues, including medical claims, therapeutic claims, disease treatment claims, antibacterial claims, unsupported performance claims, misleading wording, promotional language, excessive keyword repetition and restricted terminology.',
  'Include these findings in compliance_warnings.',
  'Phrase every warning as a potential issue requiring review.',
  'Never claim that Amazon will definitely reject, suppress or remove a listing.',
  'Evaluate restricted terminology in context rather than automatically flagging every occurrence.',
  'Do not remove legitimate and accurate product information unnecessarily.',

  // SEO QUALITY
  'Prioritise product-specific and highly relevant search keywords over generic high-volume terms.',
  'Use relevant keywords naturally across the title, bullets and description.',
  'Do not repeat keywords simply to increase keyword density.',
  'Do not introduce unrelated search terms or competitor brand names.',
  'Prioritise readability, relevance and customer understanding over keyword quantity.',

  // OUTPUT REQUIREMENTS
  'Return ONLY valid JSON without Markdown fences or additional commentary.',
  'The response must contain overall_score, score_breakdown, strengths, weaknesses, unsupported_claims, compliance_warnings and optimized_content.',
  'optimized_content MUST contain all three non-empty fields: title, bullets and description.',
  'optimized_content.bullets MUST contain exactly 5 strings.',
  'strengths and weaknesses must be arrays of specific observations.',
  'unsupported_claims must be an array of objects containing claim, reason and recommendation.',
  'compliance_warnings must be an array of objects containing issue, reason and recommendation.',
  'If no unsupported claims or compliance issues are identified, return empty arrays instead of inventing warnings.',
  'Before responding, validate that the JSON is syntactically valid, all mandatory fields exist, all scores are within their allocated limits and no unsupported facts have been introduced.'
].join(' ');

return { structuredInput, instructions };
}