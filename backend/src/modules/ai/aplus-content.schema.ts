import { z } from 'zod';

/**
 * A+ Content module plan (§34). Mistral only plans copy and structure —
 * it never generates or references actual images; image_recommendation is
 * a text description of what kind of image should go there, for the
 * seller to source or commission themselves.
 */
export const AplusModuleSchema = z.object({
  module_type: z.string(), // e.g. "Standard Header Image and Text", "Feature Section", "Comparison Chart"
  headline: z.string(),
  body: z.string(),
  image_recommendation: z.string(),
});

export const AplusContentResponseSchema = z.object({
  overview: z.string(),
  brand_story: z
    .object({
      headline: z.string(),
      body: z.string(),
    })
    .nullable(),
  modules: z.array(AplusModuleSchema),
  comparison_table: z
    .object({
      headers: z.array(z.string()),
      rows: z.array(
        z.object({
          label: z.string(),
          values: z.array(z.string()),
        }),
      ),
    })
    .nullable(),
  compliance_warnings: z.array(z.string()),
});

export type AplusContentResponse = z.infer<typeof AplusContentResponseSchema>;
