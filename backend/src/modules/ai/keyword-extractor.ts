/**
 * Deterministic keyword extraction from listing text (§25). No AI, no paid
 * API — pure tokenization + stopword filtering. This is what makes Keyword
 * Research and Keyword Gap Analysis usable with zero cost and zero
 * dependency on a search-volume provider we don't have.
 *
 * IMPORTANT: this has no access to real Amazon search volume data. Per
 * §25's Known/Estimated/Unavailable labeling requirement, every result here
 * is frequency/position-based "Estimated relevance" — never presented as
 * real search volume.
 */

export type ListingLocation = 'Title' | 'Bullet' | 'Description';

export interface ExtractedKeyword {
  keyword: string;
  frequency: number;
  locations: ListingLocation[];
  /** Heuristic relevance based on position + repetition — NOT real search volume. */
  estimatedRelevance: 'High' | 'Medium' | 'Low';
}

export interface ListingText {
  title?: string | null;
  bullets?: string[] | null;
  description?: string | null;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'for', 'with',
  'is', 'are', 'was', 'were', 'be', 'been', 'this', 'that', 'these', 'those',
  'it', 'its', 'as', 'at', 'by', 'from', 'has', 'have', 'had', 'not', 'no',
  'your', 'you', 'our', 'their', 'will', 'can', 'all', 'any', 'each', 'more',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

/** Generates unigrams and bigrams from a token list — bigrams often carry more useful signal for Amazon search terms. */
function ngrams(tokens: string[]): string[] {
  const result = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    result.push(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return result;
}

export function extractKeywords(listing: ListingText): ExtractedKeyword[] {
  const counts = new Map<string, { frequency: number; locations: Set<ListingLocation> }>();

  const addFrom = (text: string | null | undefined, location: ListingLocation) => {
    if (!text?.trim()) return;
    const tokens = tokenize(text);
    for (const kw of ngrams(tokens)) {
      const entry = counts.get(kw) ?? { frequency: 0, locations: new Set() };
      entry.frequency += 1;
      entry.locations.add(location);
      counts.set(kw, entry);
    }
  };

  addFrom(listing.title, 'Title');
  for (const bullet of listing.bullets ?? []) addFrom(bullet, 'Bullet');
  addFrom(listing.description, 'Description');

  const results: ExtractedKeyword[] = [];
  for (const [keyword, { frequency, locations }] of counts.entries()) {
    const locArray = Array.from(locations);
    const inTitle = locArray.includes('Title');
    const relevance: ExtractedKeyword['estimatedRelevance'] =
      inTitle || frequency >= 3 ? 'High' : frequency === 2 || locArray.length > 1 ? 'Medium' : 'Low';

    results.push({ keyword, frequency, locations: locArray, estimatedRelevance: relevance });
  }

  // Highest relevance/frequency first — most actionable results at the top.
  return results.sort((a, b) => {
    const order = { High: 2, Medium: 1, Low: 0 };
    if (order[a.estimatedRelevance] !== order[b.estimatedRelevance]) {
      return order[b.estimatedRelevance] - order[a.estimatedRelevance];
    }
    return b.frequency - a.frequency;
  });
}
