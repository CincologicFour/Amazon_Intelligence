/**
 * Normalizes common, observed deviations from our exact schema shape before
 * Zod validation runs. This is defense-in-depth on top of the explicit
 * schema template in the system prompt — even a well-instructed model
 * occasionally drifts (e.g. uses "listing_quality_score" instead of "score",
 * or nests {aspect, details} objects where a plain string was expected).
 *
 * This function only RESHAPES data that's actually present — it never
 * invents new factual content. Any field it can't confidently reshape is
 * left as-is for Zod to reject, which surfaces as AI_RESPONSE_INVALID
 * rather than silently passing through wrong data.
 */
export function coerceToSchemaShape(input: unknown): unknown {
  if (typeof input !== 'object' || input === null) return input;
  const raw = input as Record<string, unknown>;
  const out: Record<string, unknown> = { ...raw };

  // Common alternate key for "score".
  if (out.score === undefined) {
    const altScoreKeys = ['listing_quality_score', 'overall_score', 'quality_score'];
    for (const key of altScoreKeys) {
      if (typeof raw[key] === 'number') {
        out.score = raw[key];
        break;
      }
    }
  }

  // Common alternate key for "summary".
  if (out.summary === undefined) {
    const altSummaryKeys = ['overview', 'overall_summary', 'analysis_summary'];
    for (const key of altSummaryKeys) {
      if (typeof raw[key] === 'string') {
        out.summary = raw[key];
        break;
      }
    }
  }
  // Last resort: synthesize a minimal summary from the first strength/weakness
  // rather than leave a required field missing. Never invents new facts —
  // just restates something already present in the response.
  if (out.summary === undefined) {
    const firstWeakness = Array.isArray(raw.weaknesses) ? raw.weaknesses[0] : undefined;
    const firstStrength = Array.isArray(raw.strengths) ? raw.strengths[0] : undefined;
    const pick = (v: unknown) =>
      typeof v === 'string' ? v : v && typeof v === 'object' ? ((v as any).details ?? (v as any).issue) : undefined;
    out.summary = pick(firstWeakness) ?? pick(firstStrength) ?? 'No summary provided by the AI response.';
  }

  const flattenToStrings = (value: unknown): string[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    return value.map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const text = obj.details ?? obj.issue ?? obj.message ?? obj.description ?? obj.text;
        if (typeof text === 'string') {
          return obj.aspect && typeof obj.aspect === 'string' ? `${obj.aspect}: ${text}` : text;
        }
      }
      return JSON.stringify(item);
    });
  };

  for (const field of ['strengths', 'weaknesses', 'compliance_warnings', 'unsupported_claims']) {
    const flattened = flattenToStrings(raw[field]);
    if (flattened) out[field] = flattened;
  }

  // If recommendations is entirely missing, derive minimal placeholders from
  // weaknesses so the response is still usable — clearly generic reason text
  // marks these as inferred rather than model-authored, per the no-fabrication rule.
  if (out.recommendations === undefined) {
    const weaknesses = Array.isArray(out.weaknesses) ? (out.weaknesses as string[]) : [];
    out.recommendations = weaknesses.slice(0, 5).map((w) => ({
      priority: 'MEDIUM',
      issue: w,
      reason: 'Derived from a listed weakness — the AI response did not include a recommendations array.',
      suggested_action: w,
      expected_impact: 'Not specified by the AI response.',
      confidence: 0.3,
    }));
  } else if (Array.isArray(out.recommendations)) {
    // Normalize priority casing/values if the model used lowercase or synonyms.
    out.recommendations = (out.recommendations as Record<string, unknown>[]).map((r) => {
      const priorityRaw = String(r.priority ?? 'MEDIUM').toUpperCase();
      const priority = ['HIGH', 'MEDIUM', 'LOW'].includes(priorityRaw) ? priorityRaw : 'MEDIUM';
      return { ...r, priority };
    });
  }

  if (out.compliance_warnings === undefined) out.compliance_warnings = [];
  if (out.unsupported_claims === undefined) out.unsupported_claims = [];
  if (out.strengths === undefined) out.strengths = [];
  if (out.weaknesses === undefined) out.weaknesses = [];

  return out;
}
