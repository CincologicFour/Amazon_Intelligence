import type { TrackedItem, TrackedSort, TrackedStatusFilter } from './api-client';

/** Small display helpers for the Tracked Products table. (Search, filters, sorting and paging happen on the server.) */

/** Filter value meaning "items with no label". */
export const NO_LABEL = '__none__';
export const PAGE_SIZES = [25, 50, 100, 200];

/** What the Buy Box column shows. Anything never checked is UNCHECKED, whatever status it carries. */
export function effectiveStatus(item: Pick<TrackedItem, 'lastCheckedAt' | 'status'>): 'UNCHECKED' | 'WON' | 'LOST' | 'NO_BUY_BOX' | 'UNKNOWN' {
  if (!item.lastCheckedAt) return 'UNCHECKED';
  return item.status === 'WON' || item.status === 'LOST' || item.status === 'NO_BUY_BOX' ? item.status : 'UNKNOWN';
}

/** Our price minus the Buy Box price: positive means we're dearer than the Buy Box. Null if either is missing. */
export function gapVsBuyBox(item: Pick<TrackedItem, 'ourPrice' | 'buyBoxPrice'>): number | null {
  if (item.ourPrice === null || item.buyBoxPrice === null) return null;
  return Math.round((item.ourPrice - item.buyBoxPrice) * 100) / 100;
}

/** At Amazon's default limit the pricing call allows about one batch of 20 ASINs every 30 seconds. */
export function estimateRefreshMinutes(asinCount: number): number {
  return Math.ceil(asinCount / 20) * 0.5;
}

export function formatDuration(minutes: number): string {
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `about ${Math.round(minutes)} minutes`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m === 0 ? `about ${h} hour${h === 1 ? '' : 's'}` : `about ${h} h ${m} min`;
}

// ---------------------------------------------------------------- the view, kept in the page address

/** Everything that decides which rows are on screen. Lives in the URL, so refresh / Back / bookmarks all keep it. */
export interface TrackedView {
  search: string;
  status: TrackedStatusFilter;
  label: string;
  sort: TrackedSort;
  page: number;
  pageSize: number;
}

export const DEFAULT_VIEW: TrackedView = { search: '', status: 'ALL', label: 'ALL', sort: 'newest', page: 1, pageSize: 50 };

const STATUSES: TrackedStatusFilter[] = ['ALL', 'WON', 'LOST', 'NO_BUY_BOX', 'UNKNOWN', 'UNCHECKED', 'FAILED'];
const SORTS: TrackedSort[] = ['newest', 'rank', 'gap', 'checked', 'asin'];

/** Reads a view from URL parameters; anything missing or invalid falls back to the default. */
export function parseView(params: { get(name: string): string | null }): TrackedView {
  const status = (params.get('status') ?? '').toUpperCase() as TrackedStatusFilter;
  const sort = (params.get('sort') ?? '') as TrackedSort;
  const pageSize = Math.round(Number(params.get('pageSize')));
  const page = Math.round(Number(params.get('page')));
  const label = (params.get('label') ?? '').trim().slice(0, 100);
  return {
    search: (params.get('search') ?? '').trim().slice(0, 200),
    status: STATUSES.includes(status) ? status : DEFAULT_VIEW.status,
    label: label || DEFAULT_VIEW.label,
    sort: SORTS.includes(sort) ? sort : DEFAULT_VIEW.sort,
    pageSize: PAGE_SIZES.includes(pageSize) ? pageSize : DEFAULT_VIEW.pageSize,
    page: Number.isFinite(page) && page >= 1 ? page : DEFAULT_VIEW.page,
  };
}

/** The query string for a view — defaults are left out, so the plain page keeps a clean address. */
export function viewToQuery(v: TrackedView): string {
  const p = new URLSearchParams();
  if (v.search) p.set('search', v.search);
  if (v.status !== DEFAULT_VIEW.status) p.set('status', v.status);
  if (v.label !== DEFAULT_VIEW.label) p.set('label', v.label);
  if (v.sort !== DEFAULT_VIEW.sort) p.set('sort', v.sort);
  if (v.pageSize !== DEFAULT_VIEW.pageSize) p.set('pageSize', String(v.pageSize));
  if (v.page > DEFAULT_VIEW.page) p.set('page', String(v.page));
  return p.toString();
}
