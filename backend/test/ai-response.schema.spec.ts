import { AiAnalysisResponseSchema } from '../src/modules/ai/ai-response.schema';

const validResponse = {
  score: 82,
  summary: 'Solid listing with keyword gaps in bullets.',
  strengths: ['Clear title', 'Good image count'],
  weaknesses: ['Missing size in bullet 2'],
  recommendations: [
    {
      priority: 'HIGH',
      issue: 'Missing keyword coverage in title',
      reason: 'Main search term absent',
      suggested_action: 'Add primary keyword near the front of the title',
      expected_impact: 'Improved search visibility',
      confidence: 0.8,
    },
  ],
  optimized_content: {
    title: 'Optimized Title',
    bullets: ['Bullet 1', 'Bullet 2'],
  },
  compliance_warnings: [],
  unsupported_claims: [],
};

describe('AiAnalysisResponseSchema', () => {
  it('accepts a well-formed response', () => {
    expect(() => AiAnalysisResponseSchema.parse(validResponse)).not.toThrow();
  });

  it('rejects a score outside 0-100', () => {
    expect(() => AiAnalysisResponseSchema.parse({ ...validResponse, score: 150 })).toThrow();
  });

  it('rejects an invalid recommendation priority', () => {
    const bad = {
      ...validResponse,
      recommendations: [{ ...validResponse.recommendations[0], priority: 'URGENT' }],
    };
    expect(() => AiAnalysisResponseSchema.parse(bad)).toThrow();
  });

  it('rejects missing required fields', () => {
    const { summary, ...missingSummary } = validResponse;
    expect(() => AiAnalysisResponseSchema.parse(missingSummary)).toThrow();
  });

  it('rejects confidence outside 0-1', () => {
    const bad = {
      ...validResponse,
      recommendations: [{ ...validResponse.recommendations[0], confidence: 1.5 }],
    };
    expect(() => AiAnalysisResponseSchema.parse(bad)).toThrow();
  });
});
