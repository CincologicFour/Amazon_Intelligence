import { z } from 'zod';

/**
 * Every Mistral response must conform to this shape (§30). Nothing is stored
 * or shown to the user until it passes this validation.
 */
export const AiAnalysisResponseSchema = z.object({
  score: z.number().min(0).max(100),
  summary: z.string(),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  recommendations: z.array(
    z.object({
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']),
      issue: z.string(),
      reason: z.string(),
      suggested_action: z.string(),
      expected_impact: z.string(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  optimized_content: z
    .object({
      title: z.string().optional(),
      bullets: z.array(z.string()).optional(),
      description: z.string().optional(),
      backend_keywords: z.array(z.string()).optional(),
    })
    .optional(),
  compliance_warnings: z.array(z.string()),
  unsupported_claims: z.array(z.string()),
});

export type AiAnalysisResponse = z.infer<typeof AiAnalysisResponseSchema>;
