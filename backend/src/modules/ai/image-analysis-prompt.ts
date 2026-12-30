export interface ImageAnalysisContext {
  productTitle?: string | null;
  category?: string | null;
}

/**
 * Builds the vision-model instructions for analyzing a set of listing
 * images (§33). Image #1 is always treated as the "main" image (Amazon
 * convention); the rest are "secondary". Pure function — no I/O — so it's
 * fully unit-testable without a live API key.
 */
export function buildImageAnalysisPrompt(imageCount: number, context?: ImageAnalysisContext): string {
  if (imageCount < 1) {
    throw new Error('At least one image URL is required');
  }

  const contextLine = context?.productTitle
    ? `Product context (for relevance only — do not invent specs from this): "${context.productTitle}"${context.category ? `, category: ${context.category}` : ''}.`
    : 'No product context was supplied — judge the images on general Amazon listing-image best practices only.';

  return [
    `You are shown ${imageCount} image${imageCount > 1 ? 's' : ''} from an Amazon product listing, in order.`,
    'Image 1 is the MAIN image. Any remaining images are SECONDARY images.',
    contextLine,
    '',
    'For the MAIN image, evaluate:',
    '- White/clean background (Amazon requires pure white for main images)',
    '- Product clearly visible and takes up an appropriate amount of the frame',
    '- No overlaid text, watermarks, logos, or badges',
    '- No additional props or objects that are not part of the product',
    '- Overall image clarity/sharpness',
    '',
    'For each SECONDARY image, evaluate:',
    '- Whether it communicates a feature, use-case, or scale/size effectively',
    '- Infographic clarity, if it appears to be an infographic',
    '- Whether it looks like an unnecessary duplicate of another image',
    '',
    'Score each image 0-100 individually, and give an overall_score for the whole image set.',
    'List concrete problems and recommendations per image — grounded only in what is visible',
    'in the image itself. Do not invent product specifications or claims not visible in the image.',
    'Do NOT claim or imply that following your recommendations guarantees Amazon policy approval —',
    'these are quality suggestions, not a compliance guarantee.',
  ].join('\n');
}
