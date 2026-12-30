import { buildAplusContentPrompt } from '../src/modules/ai/aplus-content-prompt';

describe('buildAplusContentPrompt', () => {
  it('throws when no input is provided at all', () => {
    expect(() => buildAplusContentPrompt({})).toThrow();
  });

  it('does not throw when only brandInfo is provided', () => {
    expect(() => buildAplusContentPrompt({ brandInfo: 'Founded in 2010 in Leeds.' })).not.toThrow();
  });

  it('does not throw when only a current listing title is provided', () => {
    expect(() => buildAplusContentPrompt({ currentListing: { title: 'Test Kettle' } })).not.toThrow();
  });

  it('includes brand in structured input when provided', () => {
    const { structuredInput } = buildAplusContentPrompt({ brand: 'Acme', currentListing: { title: 'Test' } });
    expect(structuredInput.brand).toBe('Acme');
  });

  it('trims and filters current listing fields', () => {
    const { structuredInput } = buildAplusContentPrompt({
      currentListing: { title: '  Test  ', bullets: ['  Bullet 1  ', '', '  '], description: '  Desc  ' },
    });
    expect(structuredInput.current_listing).toEqual({
      title: 'Test',
      bullets: ['Bullet 1'],
      description: 'Desc',
    });
  });

  it('includes brand_info_supplied_by_seller only when non-empty', () => {
    const withInfo = buildAplusContentPrompt({ brandInfo: 'Founded in 2010.' }).structuredInput;
    expect(withInfo.brand_info_supplied_by_seller).toBe('Founded in 2010.');

    const withoutInfo = buildAplusContentPrompt({ currentListing: { title: 'Test' } }).structuredInput;
    expect(withoutInfo.brand_info_supplied_by_seller).toBeUndefined();
  });

  it('includes only non-null verified facts', () => {
    const { structuredInput } = buildAplusContentPrompt({
      currentListing: { title: 'Test' },
      verifiedFacts: { material: 'Steel', color: null, weight: '500g' },
    });
    expect(structuredInput.verified_product_facts).toEqual({ material: 'Steel', weight: '500g' });
  });

  it('includes competitor names when supplied', () => {
    const { structuredInput } = buildAplusContentPrompt({
      currentListing: { title: 'Test' },
      competitorProductNames: ['Competitor A', 'Competitor B'],
    });
    expect(structuredInput.competitor_product_names_for_comparison_table).toEqual(['Competitor A', 'Competitor B']);
  });

  it('instructs the model to set brand_story to null when no brand info is given', () => {
    const { instructions } = buildAplusContentPrompt({ currentListing: { title: 'Test' } });
    expect(instructions).toMatch(/set brand_story to null/i);
  });

  it('instructs the model to include a brand story when brand info is given', () => {
    const { instructions } = buildAplusContentPrompt({ brandInfo: 'Founded in 2010.' });
    expect(instructions).toMatch(/include a brand_story section/i);
  });

  it('instructs the model to set comparison_table to null when no competitors are given', () => {
    const { instructions } = buildAplusContentPrompt({ currentListing: { title: 'Test' } });
    expect(instructions).toMatch(/set comparison_table to null/i);
  });

  it('instructs the model to include a comparison table when competitors are given', () => {
    const { instructions } = buildAplusContentPrompt({
      currentListing: { title: 'Test' },
      competitorProductNames: ['Competitor A'],
    });
    expect(instructions).toMatch(/include a comparison_table/i);
  });

  it('forbids inventing company history or certifications', () => {
    const { instructions } = buildAplusContentPrompt({ currentListing: { title: 'Test' } });
    expect(instructions).toMatch(/never invent company history, certifications/i);
  });

  it('forbids disparaging competitors', () => {
    const { instructions } = buildAplusContentPrompt({
      currentListing: { title: 'Test' },
      competitorProductNames: ['Competitor A'],
    });
    expect(instructions).toMatch(/never disparage competitors/i);
  });
});
