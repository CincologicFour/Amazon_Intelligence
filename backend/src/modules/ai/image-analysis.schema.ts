import { z } from 'zod';

/**
 * Per-image analysis result (§33). "role" is assigned by us based on
 * position (first = main, rest = secondary) — never guessed by the model.
 */
export const ImageAnalysisResultSchema = z.object({
  image_score: z.number().min(0).max(100),
  problems: z.array(z.string()),
  recommendations: z.array(z.string()),
});

export const ImageAnalysisResponseSchema = z.object({
  overall_score: z.number().min(0).max(100),
  images: z.array(ImageAnalysisResultSchema),
});

export type ImageAnalysisResponse = z.infer<typeof ImageAnalysisResponseSchema>;
