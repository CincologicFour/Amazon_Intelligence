import { buildListingOptimizerPrompt } from '../src/modules/ai/listing-prompt';

describe('buildListingOptimizerPrompt', () => {
  it('builds structured input from title, bullets, and description', () => {
    const { structuredInput } = buildListingOptimizerPrompt({
      title: 'Test Kettle 1.7L',
      bullets: ['Fast boiling', 'BPA free'],
      description: 'A great kettle.',
    });
    expect(structuredInput.current_listing).toEqual({
      title: 'Test Kettle 1.7L',
      bullets: ['Fast boiling', 'BPA free'],
      description: 'A great kettle.',
    });
  });

  it('trims whitespace and drops empty bullets', () => {
    const { structuredInput } = buildListingOptimizerPrompt({
      title: '  Test Kettle  ',
      bullets: ['  Fast boiling  ', '', '   '],
      description: '  A great kettle.  ',
    });
    const listing = structuredInput.current_listing as any;
    expect(listing.title).toBe('Test Kettle');
    expect(listing.bullets).toEqual(['Fast boiling']);
    expect(listing.description).toBe('A great kettle.');
  });

  it('includes asin when provided', () => {
    const { structuredInput } = buildListingOptimizerPrompt({
      asin: 'B0GGT5PBKK',
      title: 'Test',
      bullets: [],
      description: '',
    });
    expect(structuredInput.asin).toBe('B0GGT5PBKK');
  });

  it('omits asin when not provided', () => {
    const { structuredInput } = buildListingOptimizerPrompt({
      title: 'Test',
      bullets: [],
      description: '',
    });
    expect(structuredInput.asin).toBeUndefined();
  });

  it('includes only the non-null verified product facts supplied', () => {
    const { structuredInput } = buildListingOptimizerPrompt({
      title: 'Test',
      bullets: [],
      description: '',
      productFacts: { brand: 'Acme', category: null, price: 19.99, currency: undefined, rating: null, reviewCount: 100 },
    });
    expect(structuredInput.verified_product_facts).toEqual({ brand: 'Acme', price: 19.99, reviewCount: 100 });
  });

  it('omits verified_product_facts entirely when nothing is supplied', () => {
    const { structuredInput } = buildListingOptimizerPrompt({
      title: 'Test',
      bullets: [],
      description: '',
      productFacts: { brand: null, category: null },
    });
    expect(structuredInput.verified_product_facts).toBeUndefined();
  });

  it('throws when title, bullets, and description are all empty', () => {
    expect(() => buildListingOptimizerPrompt({ title: '', bullets: ['', '  '], description: '' })).toThrow();
  });

  it('does not throw when only bullets are provided', () => {
    expect(() =>
      buildListingOptimizerPrompt({ title: '', bullets: ['Some bullet'], description: '' }),
    ).not.toThrow();
  });

  it('instructions explicitly forbid inventing facts', () => {
    const { instructions } = buildListingOptimizerPrompt({
      title: 'Test',
      bullets: [],
      description: '',
    });
    expect(instructions).toMatch(/do not invent/i);
  });

  it('instructions require compliance warnings to be phrased as "potential", not a guarantee', () => {
    const { instructions } = buildListingOptimizerPrompt({
      title: 'Test',
      bullets: [],
      description: '',
    });
    expect(instructions).toMatch(/potential issue/i);
    expect(instructions).toMatch(/never claim amazon will reject/i);
  });
});
