import { coerceToSchemaShape } from '../src/modules/ai/response-coercion';
import { AiAnalysisResponseSchema } from '../src/modules/ai/ai-response.schema';

describe('coerceToSchemaShape', () => {
  it('renames listing_quality_score to score', () => {
    const result = coerceToSchemaShape({ listing_quality_score: 45 }) as any;
    expect(result.score).toBe(45);
  });

  it('flattens {aspect, details} objects to "aspect: details" strings', () => {
    const result = coerceToSchemaShape({
      strengths: [{ aspect: 'clarity', details: 'Clear title.' }],
    }) as any;
    expect(result.strengths).toEqual(['clarity: Clear title.']);
  });

  it('flattens {issue} objects (no aspect) to plain strings', () => {
    const result = coerceToSchemaShape({
      compliance_warnings: [{ issue: 'potential issue: unverified claim' }],
    }) as any;
    expect(result.compliance_warnings).toEqual(['potential issue: unverified claim']);
  });

  it('derives placeholder recommendations from weaknesses when recommendations is missing', () => {
    const result = coerceToSchemaShape({
      weaknesses: ['Missing keywords', 'Weak bullets'],
    }) as any;
    expect(result.recommendations).toHaveLength(2);
    expect(result.recommendations[0].issue).toBe('Missing keywords');
    expect(result.recommendations[0].priority).toBe('MEDIUM');
  });

  it('normalizes lowercase or non-standard priority values to a valid enum member', () => {
    const result = coerceToSchemaShape({
      recommendations: [{ priority: 'high', issue: 'x', reason: 'y', suggested_action: 'z', expected_impact: 'w', confidence: 0.5 }],
    }) as any;
    expect(result.recommendations[0].priority).toBe('HIGH');
  });

  it('defaults an unrecognized priority value to MEDIUM rather than failing', () => {
    const result = coerceToSchemaShape({
      recommendations: [{ priority: 'URGENT', issue: 'x', reason: 'y', suggested_action: 'z', expected_impact: 'w', confidence: 0.5 }],
    }) as any;
    expect(result.recommendations[0].priority).toBe('MEDIUM');
  });

  it('fills missing array fields with empty arrays rather than leaving them undefined', () => {
    const result = coerceToSchemaShape({}) as any;
    expect(result.strengths).toEqual([]);
    expect(result.weaknesses).toEqual([]);
    expect(result.compliance_warnings).toEqual([]);
    expect(result.unsupported_claims).toEqual([]);
  });

  it('passes through an already-correct response unchanged in shape', () => {
    const good = {
      score: 80,
      summary: 'Fine listing.',
      strengths: ['Clear title'],
      weaknesses: ['Short description'],
      recommendations: [
        { priority: 'LOW', issue: 'x', reason: 'y', suggested_action: 'z', expected_impact: 'w', confidence: 0.4 },
      ],
      compliance_warnings: [],
      unsupported_claims: [],
    };
    const result = coerceToSchemaShape(good) as any;
    expect(result.score).toBe(80);
    expect(result.recommendations).toHaveLength(1);
  });

  // Regression test: the EXACT deviation shape observed from a real Mistral
  // response (Aug 2026) that originally caused AI_RESPONSE_INVALID.
  it('fully repairs the real-world deviation shape into a schema-valid response', () => {
    const realWorldBadResponse = {
      listing_quality_score: 45,
      strengths: [
        { aspect: 'clarity', details: 'The title and description clearly state the product name.' },
        { aspect: 'compliance', details: 'No overtly restricted terms are present.' },
      ],
      weaknesses: [
        { aspect: 'keyword_coverage', details: "Missing key terms like 'long-lasting'." },
        { aspect: 'bullet_points', details: 'Bullets are too brief.' },
      ],
      unsupported_claims: [],
      compliance_warnings: [
        { issue: "potential issue: the term 'Max' may imply an unsubstantiated performance claim." },
      ],
      optimized_content: {
        title: 'Improved Title',
        bullets: ['Bullet one', 'Bullet two'],
      },
    };

    const coerced = coerceToSchemaShape(realWorldBadResponse);
    // Must not throw — this is the actual regression check.
    expect(() => AiAnalysisResponseSchema.parse(coerced)).not.toThrow();

    const parsed = AiAnalysisResponseSchema.parse(coerced);
    expect(parsed.score).toBe(45);
    expect(parsed.strengths[0]).toBe('clarity: The title and description clearly state the product name.');
    expect(parsed.compliance_warnings[0]).toContain('potential issue');
    expect(parsed.recommendations.length).toBeGreaterThan(0);
    expect(parsed.summary).toEqual(expect.any(String));
  });
});
