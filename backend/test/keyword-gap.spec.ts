import { analyzeKeywordGap } from '../src/modules/ai/keyword-gap';

describe('analyzeKeywordGap', () => {
  it('identifies a keyword the competitor has that you are missing', () => {
    const rows = analyzeKeywordGap(
      { title: 'Kettle', bullets: [], description: '' },
      { title: 'Kettle Fast Boiling', bullets: [], description: '' },
    );
    const gap = rows.find((r) => r.keyword === 'boiling');
    expect(gap?.inYourListing).toBe(false);
    expect(gap?.inCompetitorListing).toBe(true);
  });

  it('marks a competitor title keyword as HIGH priority', () => {
    const rows = analyzeKeywordGap(
      { title: 'Basic Kettle', bullets: [], description: '' },
      { title: 'Premium Rapid-Boil Kettle', bullets: [], description: '' },
    );
    const gap = rows.find((r) => r.keyword === 'rapid-boil');
    expect(gap?.priority).toBe('HIGH');
    expect(gap?.recommendedLocation).toBe('Title');
  });

  it('does not treat a shared keyword as a gap', () => {
    const rows = analyzeKeywordGap(
      { title: 'Stainless Steel Kettle', bullets: [], description: '' },
      { title: 'Stainless Steel Kettle', bullets: [], description: '' },
    );
    const kettle = rows.find((r) => r.keyword === 'kettle')!;
    expect(kettle.inYourListing).toBe(true);
    expect(kettle.inCompetitorListing).toBe(true);
  });

  it('lists a keyword only you have, without treating it as a gap to close', () => {
    const rows = analyzeKeywordGap(
      { title: 'Kettle with Auto Shutoff', bullets: [], description: '' },
      { title: 'Kettle', bullets: [], description: '' },
    );
    const shutoff = rows.find((r) => r.keyword === 'shutoff')!;
    expect(shutoff.inYourListing).toBe(true);
    expect(shutoff.inCompetitorListing).toBe(false);
  });

  it('sorts real gaps (competitor has, you do not) before everything else', () => {
    const rows = analyzeKeywordGap(
      { title: 'Kettle with Unique Feature', bullets: [], description: '' },
      { title: 'Kettle with Rare Attribute', bullets: [], description: '' },
    );
    const firstRealGapIndex = rows.findIndex((r) => !r.inYourListing && r.inCompetitorListing);
    const firstNonGapIndex = rows.findIndex((r) => r.inYourListing || !r.inCompetitorListing);
    expect(firstRealGapIndex).toBeLessThan(firstNonGapIndex);
  });

  it('recommends the location where the competitor keyword actually appears', () => {
    const rows = analyzeKeywordGap(
      { title: 'Kettle', bullets: [], description: '' },
      { title: 'Kettle', bullets: ['Includes descaling filter'], description: '' },
    );
    const filter = rows.find((r) => r.keyword === 'filter');
    expect(filter?.recommendedLocation).toBe('Bullet');
  });

  it('handles two completely empty listings without throwing', () => {
    expect(() => analyzeKeywordGap({}, {})).not.toThrow();
    expect(analyzeKeywordGap({}, {})).toEqual([]);
  });
});
