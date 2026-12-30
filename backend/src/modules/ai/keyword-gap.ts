import { ExtractedKeyword, extractKeywords, ListingText } from './keyword-extractor';

export type GapPriority = 'HIGH' | 'MEDIUM' | 'LOW';

export interface KeywordGapRow {
  keyword: string;
  inYourListing: boolean;
  inCompetitorListing: boolean;
  priority: GapPriority;
  recommendedLocation: 'Title' | 'Bullet' | 'Description' | null;
}

/**
 * Compares extracted keywords from your listing against a competitor's
 * (§26). Purely deterministic — no AI, no paid keyword-volume API. Priority
 * is derived from where/how strongly the keyword appears in the
 * competitor's listing (their title = highest priority gap to close).
 */
export function analyzeKeywordGap(yourListing: ListingText, competitorListing: ListingText): KeywordGapRow[] {
  const yours = extractKeywords(yourListing);
  const theirs = extractKeywords(competitorListing);

  const yourKeywords = new Map(yours.map((k) => [k.keyword, k]));
  const theirKeywords = new Map(theirs.map((k) => [k.keyword, k]));

  const allKeywords = new Set([...yourKeywords.keys(), ...theirKeywords.keys()]);
  const rows: KeywordGapRow[] = [];

  for (const keyword of allKeywords) {
    const yourEntry = yourKeywords.get(keyword);
    const theirEntry = theirKeywords.get(keyword);

    const inYourListing = !!yourEntry;
    const inCompetitorListing = !!theirEntry;

    // Only genuine gaps (competitor has it, you don't) get a real priority;
    // keywords you already cover, or that neither of you use, aren't a gap.
    let priority: GapPriority = 'LOW';
    let recommendedLocation: KeywordGapRow['recommendedLocation'] = null;

    if (!inYourListing && inCompetitorListing) {
      priority = priorityFromKeyword(theirEntry!);
      recommendedLocation = recommendLocation(theirEntry!);
    } else if (inYourListing && !inCompetitorListing) {
      priority = 'LOW'; // you have a keyword they don't — informational, not a gap to close
    } else {
      priority = 'LOW'; // both have it — no action needed
    }

    rows.push({ keyword, inYourListing, inCompetitorListing, priority, recommendedLocation });
  }

  // Real gaps (you're missing something they have) surface first, ordered by priority.
  const order = { HIGH: 2, MEDIUM: 1, LOW: 0 };
  return rows.sort((a, b) => {
    const aIsGap = !a.inYourListing && a.inCompetitorListing;
    const bIsGap = !b.inYourListing && b.inCompetitorListing;
    if (aIsGap !== bIsGap) return aIsGap ? -1 : 1;
    return order[b.priority] - order[a.priority];
  });
}

function priorityFromKeyword(entry: ExtractedKeyword): GapPriority {
  if (entry.estimatedRelevance === 'High') return 'HIGH';
  if (entry.estimatedRelevance === 'Medium') return 'MEDIUM';
  return 'LOW';
}

function recommendLocation(entry: ExtractedKeyword): KeywordGapRow['recommendedLocation'] {
  if (entry.locations.includes('Title')) return 'Title';
  if (entry.locations.includes('Bullet')) return 'Bullet';
  if (entry.locations.includes('Description')) return 'Description';
  return null;
}
