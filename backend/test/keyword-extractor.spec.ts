import { extractKeywords } from '../src/modules/ai/keyword-extractor';

describe('extractKeywords', () => {
  it('extracts unigrams from title, bullets, and description', () => {
    const result = extractKeywords({
      title: 'Stainless Steel Kettle',
      bullets: ['Fast boiling technology'],
      description: 'A durable kettle for everyday use.',
    });
    const keywords = result.map((r) => r.keyword);
    expect(keywords).toContain('kettle');
    expect(keywords).toContain('stainless');
  });

  it('extracts bigrams as well as unigrams', () => {
    const result = extractKeywords({ title: 'Stainless Steel Kettle', bullets: [], description: '' });
    const keywords = result.map((r) => r.keyword);
    expect(keywords).toContain('stainless steel');
    expect(keywords).toContain('steel kettle');
  });

  it('filters out common stopwords', () => {
    const result = extractKeywords({ title: 'The Kettle for the Kitchen', bullets: [], description: '' });
    const keywords = result.map((r) => r.keyword);
    expect(keywords).not.toContain('the');
    expect(keywords).not.toContain('for');
  });

  it('tracks which locations a keyword appears in', () => {
    const result = extractKeywords({
      title: 'Kettle',
      bullets: ['Great kettle for tea'],
      description: 'This kettle is durable.',
    });
    const kettle = result.find((r) => r.keyword === 'kettle')!;
    expect(kettle.locations).toEqual(expect.arrayContaining(['Title', 'Bullet', 'Description']));
    expect(kettle.frequency).toBe(3);
  });

  it('marks a keyword appearing in the title as High relevance', () => {
    const result = extractKeywords({ title: 'Kettle', bullets: [], description: '' });
    const kettle = result.find((r) => r.keyword === 'kettle')!;
    expect(kettle.estimatedRelevance).toBe('High');
  });

  it('marks a low-frequency, non-title keyword as Low relevance', () => {
    const result = extractKeywords({ title: '', bullets: ['Mentions widget once'], description: '' });
    const widget = result.find((r) => r.keyword === 'widget')!;
    expect(widget.estimatedRelevance).toBe('Low');
  });

  it('sorts results with highest relevance/frequency first', () => {
    const result = extractKeywords({
      title: 'Kettle',
      bullets: ['Rarely mentioned widget'],
      description: '',
    });
    expect(result[0].keyword).toBe('kettle');
  });

  it('returns an empty array when no text is provided', () => {
    const result = extractKeywords({ title: null, bullets: null, description: null });
    expect(result).toEqual([]);
  });

  it('handles missing bullets array gracefully', () => {
    expect(() => extractKeywords({ title: 'Test', description: 'Test' })).not.toThrow();
  });

  it('is case-insensitive', () => {
    const result = extractKeywords({ title: 'KETTLE Kettle kettle', bullets: [], description: '' });
    const kettle = result.find((r) => r.keyword === 'kettle');
    expect(kettle?.frequency).toBe(3);
  });
});
