/**
 * Search / filter / sort / paging for the watchlist. This runs in the database, not the browser: with
 * thousands of tracked ASINs the page only ever receives the one page it is showing. The same filters
 * drive the table, "select all matching" and the CSV export, so what you see is what you export.
 */

export type StatusFilter = 'ALL' | 'WON' | 'LOST' | 'NO_BUY_BOX' | 'UNKNOWN' | 'UNCHECKED' | 'FAILED';
export type SortKey = 'newest' | 'rank' | 'gap' | 'checked' | 'asin';

/** Filter value meaning "items with no label". */
export const NO_LABEL = '__none__';
export const PAGE_SIZES = [25, 50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 50;

export interface TrackedFilters {
  search: string;
  status: StatusFilter;
  /** 'ALL', NO_LABEL, or one specific label. */
  label: string;
}

export interface ListParams extends TrackedFilters {
  sort: SortKey;
  page: number;
  pageSize: number;
}

const STATUSES: StatusFilter[] = ['ALL', 'WON', 'LOST', 'NO_BUY_BOX', 'UNKNOWN', 'UNCHECKED', 'FAILED'];
const SORTS: SortKey[] = ['newest', 'rank', 'gap', 'checked', 'asin'];
const MAX_TERMS = 8;
const MAX_TERM_LENGTH = 50;
const MAX_LABEL_LENGTH = 100;

const asString = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : v === undefined || v === null ? '' : String(v));

/** Reads filters from a query string, falling back to "no filter" for anything unrecognised. */
export function parseFilters(raw: Record<string, unknown>): TrackedFilters {
  const status = asString(raw.status).toUpperCase() as StatusFilter;
  const label = asString(raw.label).trim().slice(0, MAX_LABEL_LENGTH);
  return {
    search: asString(raw.search).slice(0, 200),
    status: STATUSES.includes(status) ? status : 'ALL',
    label: label || 'ALL',
  };
}

export function parseListParams(raw: Record<string, unknown>): ListParams {
  const sort = asString(raw.sort) as SortKey;
  const pageSize = Math.round(Number(asString(raw.pageSize)));
  const page = Math.round(Number(asString(raw.page)));
  return {
    ...parseFilters(raw),
    sort: SORTS.includes(sort) ? sort : 'newest',
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE,
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  };
}

/**
 * Splits what was typed into lowercase words. Characters that mean something in a database pattern or
 * filter (% , ( ) * \ ") are dropped so a search can never change what the query does.
 */
export function searchTerms(search: string): string[] {
  return search
    .toLowerCase()
    .replace(/[%,()*\\"]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_TERMS)
    .map((t) => t.slice(0, MAX_TERM_LENGTH));
}

/** The bits of a Supabase query builder we use — typed loosely so tests can pass a recording fake. */
export interface FilterBuilder {
  ilike(column: string, pattern: string): this;
  is(column: string, value: null): this;
  not(column: string, operator: string, value: unknown): this;
  eq(column: string, value: unknown): this;
  or(filters: string): this;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this;
}

/** Every typed word must appear somewhere in the ASIN, title or label (any order, any case). */
export function applyFilters<T extends FilterBuilder>(query: T, f: TrackedFilters): T {
  let q = query;
  for (const term of searchTerms(f.search)) q = q.ilike('search_text', `%${term}%`);

  switch (f.status) {
    case 'WON':
    case 'LOST':
    case 'NO_BUY_BOX':
      q = q.not('last_checked_at', 'is', null).eq('last_status', f.status);
      break;
    case 'UNKNOWN': // checked, but we couldn't tell whose Buy Box it is
      q = q.not('last_checked_at', 'is', null).or('last_status.is.null,last_status.eq.UNKNOWN');
      break;
    case 'UNCHECKED':
      q = q.is('last_checked_at', null);
      break;
    case 'FAILED':
      q = q.not('last_error', 'is', null);
      break;
    default:
      break;
  }

  if (f.label === NO_LABEL) q = q.is('label', null);
  else if (f.label !== 'ALL') q = q.eq('label', f.label);
  return q;
}

/** Nulls always go last (except "checked", where never-checked comes first). `id` makes paging stable. */
export function applySort<T extends FilterBuilder>(query: T, sort: SortKey): T {
  let q = query;
  switch (sort) {
    case 'rank': // best (lowest) sales rank first
      q = q.order('sales_rank', { ascending: true, nullsFirst: false });
      break;
    case 'gap': // dearest-vs-Buy-Box first
      q = q.order('gap', { ascending: false, nullsFirst: false });
      break;
    case 'checked': // never-checked first, then the longest since last check
      q = q.order('last_checked_at', { ascending: true, nullsFirst: true });
      break;
    case 'asin':
      q = q.order('asin', { ascending: true });
      break;
    case 'newest':
    default:
      q = q.order('created_at', { ascending: false });
  }
  return q.order('id', { ascending: true });
}
