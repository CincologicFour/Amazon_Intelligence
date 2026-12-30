const ASIN_REGEX = /^[A-Z0-9]{10}$/;
const AMAZON_URL_ASIN_REGEX = /\/(?:dp|gp\/product|product)\/([A-Z0-9]{10})/i;

/** Strips spaces and uppercases; also extracts ASIN from a pasted Amazon URL. */
export function normalizeAsin(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(AMAZON_URL_ASIN_REGEX);
  if (urlMatch) return urlMatch[1].toUpperCase();
  return trimmed.replace(/\s+/g, '').toUpperCase();
}

export function isValidAsin(asin: string): boolean {
  return ASIN_REGEX.test(asin);
}
