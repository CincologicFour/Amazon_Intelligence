export interface AplusContentInput {
  brand?: string | null;
  currentListing?: {
    title?: string | null;
    bullets?: string[] | null;
    description?: string | null;
  };
  brandInfo?: string | null; // free-text brand story facts the seller supplies themselves
  verifiedFacts?: Record<string, string | number | null | undefined>;
  competitorProductNames?: string[]; // for an optional comparison table — names only, never invented specs
}

export interface BuiltAplusPrompt {
  structuredInput: Record<string, unknown>;
  instructions: string;
}

/**
 * Builds structured input + instructions for A+ Content generation (§34).
 * Pure function — no I/O — fully unit-testable. Per §34, Mistral must never
 * invent company/product facts; brand story content only uses what the
 * seller explicitly supplies in brandInfo/verifiedFacts.
 */
export function buildAplusContentPrompt(input: AplusContentInput): BuiltAplusPrompt {
  const hasAnyInput =
    input.currentListing?.title?.trim() ||
    (input.currentListing?.bullets ?? []).some((b) => b?.trim()) ||
    input.currentListing?.description?.trim() ||
    input.brandInfo?.trim() ||
    (input.verifiedFacts && Object.keys(input.verifiedFacts).length > 0);

  if (!hasAnyInput) {
    throw new Error('Provide at least a current listing, brand info, or verified facts');
  }

  const structuredInput: Record<string, unknown> = {};

  if (input.brand) structuredInput.brand = input.brand;

  if (input.currentListing) {
    structuredInput.current_listing = {
      title: input.currentListing.title?.trim() || null,
      bullets: (input.currentListing.bullets ?? []).map((b) => b.trim()).filter(Boolean),
      description: input.currentListing.description?.trim() || null,
    };
  }

  if (input.brandInfo?.trim()) {
    structuredInput.brand_info_supplied_by_seller = input.brandInfo.trim();
  }

  if (input.verifiedFacts) {
    const facts = Object.fromEntries(Object.entries(input.verifiedFacts).filter(([, v]) => v != null));
    if (Object.keys(facts).length > 0) structuredInput.verified_product_facts = facts;
  }

  if (input.competitorProductNames && input.competitorProductNames.length > 0) {
    structuredInput.competitor_product_names_for_comparison_table = input.competitorProductNames;
  }

  const hasBrandInfo = !!(input.brandInfo?.trim() || input.verifiedFacts);
  const hasCompetitors = !!(input.competitorProductNames && input.competitorProductNames.length > 0);

  const instructions = [
    'Plan Amazon A+ Content for this product: a sequence of modules (e.g. Standard Header',
    'Image and Text, Feature Section, Lifestyle Image and Text) with headlines, body copy, and',
    'a text description of what each image should show (do not generate or reference an actual image).',
    'ONLY use facts present in current_listing, brand_info_supplied_by_seller, or verified_product_facts.',
    'Never invent company history, certifications, awards, manufacturing details, or claims not',
    'explicitly supplied.',
    hasBrandInfo
      ? 'Include a brand_story section using ONLY the supplied brand info — do not embellish or add unverified details.'
      : 'No brand info was supplied — set brand_story to null rather than inventing a company history.',
    hasCompetitors
      ? 'Include a comparison_table contrasting this product against the named competitor products using ONLY verified_product_facts — never invent competitor specs, and never disparage competitors.'
      : 'No competitor names were supplied — set comparison_table to null.',
    'Flag any potential compliance issues (unverifiable claims, restricted terms) in compliance_warnings,',
    'phrased as "potential issue" — never claim Amazon will reject anything.',
  ].join(' ');

  return { structuredInput, instructions };
}
