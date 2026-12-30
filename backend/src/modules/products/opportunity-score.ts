/**
 * Deterministic Product Opportunity Score (§18). Never AI-assigned — every
 * component is a plain arithmetic function of real data, so results are
 * reproducible and explainable.
 *
 * IMPORTANT LIMITATION: the spec's full formula (§18) weights Price
 * Stability and Buy Box Stability at 25% combined — both require historical
 * data this free-tier provider doesn't have. Rather than fake those
 * components, this implementation computes only the components current-
 * snapshot data supports, and renormalizes the remaining weights so they
 * still sum to 100. Each component result says whether it's `available`,
 * and the overall score is null (not a guessed number) if no components
 * could be computed at all.
 */

export interface ScoreComponent {
  label: string;
  score: number | null; // 0-100, or null if not computable from available data
  available: boolean;
  reason?: string; // why it's unavailable, when applicable
  weight: number; // 0-1, renormalized weight actually used in the final average
}

export interface OpportunityScoreResult {
  overallScore: number | null; // 0-100, or null if nothing was computable
  components: ScoreComponent[];
  unavailableComponents: string[]; // component labels that spec §18 calls for but we can't compute yet
}

export interface OpportunityScoreInput {
  currentSalesRank: number | null;
  reviewCount: number | null;
  currentPrice: number | null;
  sellerCount: number | null;
}

// Base weights per §18, for the components we CAN compute from a snapshot.
// Price Stability (15%) and Buy Box Stability (10%) are omitted here — see
// module doc — and their weight is redistributed proportionally below.
const BASE_WEIGHTS = {
  demand: 0.25, // from BSR — lower rank = higher demand
  competition: 0.2, // from seller count — fewer sellers = better opportunity
  reviewBarrier: 0.1, // from review count — fewer reviews = lower barrier to entry
  salesRankConfidence: 0.1, // §18 lists "Sales Rank" as its own 10% component distinct from Demand
} as const;

const UNAVAILABLE_COMPONENTS = ['Price Stability', 'Buy Box Stability', 'Price Margin Potential'];

/** Lower BSR = more sales velocity. Log scale so rank 1 and rank 100 aren't treated near-linearly. */
function scoreFromBsr(bsr: number): number {
  const clamped = Math.max(1, Math.min(bsr, 2_000_000));
  const logScore = 1 - Math.log10(clamped) / Math.log10(2_000_000);
  return Math.round(Math.max(0, Math.min(1, logScore)) * 100);
}

/** Fewer competing sellers = better opportunity. */
function scoreFromSellerCount(count: number): number {
  const clamped = Math.max(0, Math.min(count, 50));
  return Math.round((1 - clamped / 50) * 100);
}

/** Fewer reviews = lower barrier for a new listing to compete on social proof. */
function scoreFromReviewCount(count: number): number {
  const clamped = Math.max(0, Math.min(count, 10_000));
  return Math.round((1 - clamped / 10_000) * 100);
}

export function calculateOpportunityScore(input: OpportunityScoreInput): OpportunityScoreResult {
  const components: ScoreComponent[] = [];

  const demandAvailable = input.currentSalesRank != null;
  const demandScore = demandAvailable ? scoreFromBsr(input.currentSalesRank!) : null;

  const competitionAvailable = input.sellerCount != null;
  const competitionScore = competitionAvailable ? scoreFromSellerCount(input.sellerCount!) : null;

  const reviewAvailable = input.reviewCount != null;
  const reviewScore = reviewAvailable ? scoreFromReviewCount(input.reviewCount!) : null;

  // "Sales Rank" as its own §18 component is really the same signal as Demand
  // at snapshot granularity (no trend to distinguish them) — reuse demandScore.
  const salesRankAvailable = demandAvailable;
  const salesRankScore = demandScore;

  const raw = [
    { label: 'Demand', score: demandScore, available: demandAvailable, weight: BASE_WEIGHTS.demand, reason: demandAvailable ? undefined : 'No BSR returned for this ASIN' },
    { label: 'Competition', score: competitionScore, available: competitionAvailable, weight: BASE_WEIGHTS.competition, reason: competitionAvailable ? undefined : 'No seller/offer data available' },
    { label: 'Review Barrier', score: reviewScore, available: reviewAvailable, weight: BASE_WEIGHTS.reviewBarrier, reason: reviewAvailable ? undefined : 'No review count returned for this ASIN' },
    { label: 'Sales Rank', score: salesRankScore, available: salesRankAvailable, weight: BASE_WEIGHTS.salesRankConfidence, reason: salesRankAvailable ? undefined : 'No BSR returned for this ASIN' },
  ];

  // Renormalize weights across only the AVAILABLE components so they sum to 1.
  const availableWeightSum = raw.filter((c) => c.available).reduce((sum, c) => sum + c.weight, 0);

  for (const c of raw) {
    components.push({
      ...c,
      weight: c.available && availableWeightSum > 0 ? c.weight / availableWeightSum : 0,
    });
  }

  const overallScore =
    availableWeightSum > 0
      ? Math.round(components.reduce((sum, c) => sum + (c.available ? c.score! * c.weight : 0), 0))
      : null;

  return {
    overallScore,
    components,
    unavailableComponents: UNAVAILABLE_COMPONENTS,
  };
}
