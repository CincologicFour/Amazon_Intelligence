import { calculateOpportunityScore } from '../src/modules/products/opportunity-score';

describe('calculateOpportunityScore', () => {
  it('returns a high demand score for a low (good) BSR', () => {
    const result = calculateOpportunityScore({
      currentSalesRank: 50,
      reviewCount: 100,
      currentPrice: 20,
      sellerCount: 5,
    });
    const demand = result.components.find((c) => c.label === 'Demand');
    expect(demand?.available).toBe(true);
    expect(demand?.score).toBeGreaterThan(70);
  });

  it('returns a low demand score for a very high (bad) BSR', () => {
    const result = calculateOpportunityScore({
      currentSalesRank: 1_500_000,
      reviewCount: 100,
      currentPrice: 20,
      sellerCount: 5,
    });
    const demand = result.components.find((c) => c.label === 'Demand');
    expect(demand?.score).toBeLessThan(20);
  });

  it('scores fewer sellers as better competition opportunity', () => {
    const fewSellers = calculateOpportunityScore({
      currentSalesRank: 5000,
      reviewCount: 500,
      currentPrice: 20,
      sellerCount: 2,
    });
    const manySellers = calculateOpportunityScore({
      currentSalesRank: 5000,
      reviewCount: 500,
      currentPrice: 20,
      sellerCount: 40,
    });
    const fewScore = fewSellers.components.find((c) => c.label === 'Competition')!.score!;
    const manyScore = manySellers.components.find((c) => c.label === 'Competition')!.score!;
    expect(fewScore).toBeGreaterThan(manyScore);
  });

  it('scores fewer reviews as a lower barrier to entry', () => {
    const fewReviews = calculateOpportunityScore({
      currentSalesRank: 5000,
      reviewCount: 10,
      currentPrice: 20,
      sellerCount: 5,
    });
    const manyReviews = calculateOpportunityScore({
      currentSalesRank: 5000,
      reviewCount: 9000,
      currentPrice: 20,
      sellerCount: 5,
    });
    const fewScore = fewReviews.components.find((c) => c.label === 'Review Barrier')!.score!;
    const manyScore = manyReviews.components.find((c) => c.label === 'Review Barrier')!.score!;
    expect(fewScore).toBeGreaterThan(manyScore);
  });

  it('marks Demand and Sales Rank unavailable, and renormalizes remaining weights, when BSR is null', () => {
    const result = calculateOpportunityScore({
      currentSalesRank: null,
      reviewCount: 500,
      currentPrice: 20,
      sellerCount: 5,
    });
    const demand = result.components.find((c) => c.label === 'Demand')!;
    const salesRank = result.components.find((c) => c.label === 'Sales Rank')!;
    expect(demand.available).toBe(false);
    expect(demand.score).toBeNull();
    expect(salesRank.available).toBe(false);

    // Remaining available components' weights should sum to 1.
    const availableWeightSum = result.components
      .filter((c) => c.available)
      .reduce((sum, c) => sum + c.weight, 0);
    expect(availableWeightSum).toBeCloseTo(1, 5);
  });

  it('returns overallScore null when NO components are available (never fabricates a number)', () => {
    const result = calculateOpportunityScore({
      currentSalesRank: null,
      reviewCount: null,
      currentPrice: null,
      sellerCount: null,
    });
    expect(result.overallScore).toBeNull();
    expect(result.components.every((c) => !c.available)).toBe(true);
  });

  it('always lists Price Stability, Buy Box Stability, and Price Margin Potential as unavailable', () => {
    const result = calculateOpportunityScore({
      currentSalesRank: 5000,
      reviewCount: 500,
      currentPrice: 20,
      sellerCount: 5,
    });
    expect(result.unavailableComponents).toEqual(
      expect.arrayContaining(['Price Stability', 'Buy Box Stability', 'Price Margin Potential']),
    );
  });

  it('produces an overall score between 0 and 100 when all snapshot components are available', () => {
    const result = calculateOpportunityScore({
      currentSalesRank: 5000,
      reviewCount: 500,
      currentPrice: 20,
      sellerCount: 5,
    });
    expect(result.overallScore).not.toBeNull();
    expect(result.overallScore!).toBeGreaterThanOrEqual(0);
    expect(result.overallScore!).toBeLessThanOrEqual(100);
  });

  it('is deterministic — same input always produces the same output', () => {
    const input = { currentSalesRank: 12345, reviewCount: 321, currentPrice: 15.5, sellerCount: 8 };
    const first = calculateOpportunityScore(input);
    const second = calculateOpportunityScore(input);
    expect(first).toEqual(second);
  });
});
