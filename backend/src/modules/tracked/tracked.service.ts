import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';
import { getMarketplace } from '../../config/marketplaces.config';
import { ProductsService } from '../products/products.service';
import { isValidAsin, normalizeAsin } from '../products/asin.util';
import { buildSnapshotRows, buyBoxSellerFromRow, lowestNewPriceFromRow, ourPriceFromRow, statusFromRow } from './snapshot';
import { ListingRow } from './listings-report';
import { buildTrackedCsv, CsvRow } from './tracked-csv';
import { applyFilters, applySort, ListParams, SortKey, StatusFilter, TrackedFilters } from './tracked-query';

export const DEFAULT_MAX_TRACKED = 18_000;
const DEFAULT_STALE_HOURS = 20;

/** The data API returns at most 1,000 rows per request, however many match — so anything that needs "all of them" must page. */
const DB_PAGE = 1000;
/** Ids/ASINs per `.in(...)` filter. They go in the request URL, so a few hundred would be too long. */
const IN_CHUNK = 100;
const INSERT_CHUNK = 500;
/** ASINs fetched from Amazon and saved per step. Small enough to keep memory low and progress frequent. */
const REFRESH_CHUNK = 100;
const UPDATE_CONCURRENCY = 20;
/** A refresh that has made no progress for this long is treated as stuck. Amazon's pricing call allows roughly one batch per 30s, so progress is normally minutes apart at most. */
const STALE_PROGRESS_MS = 30 * 60 * 1000;

const ROW_COLUMNS = 'id, user_id, asin, marketplace_id, label, product_id, listing_price, listing_status';
const LIST_COLUMNS =
  'id, asin, marketplace_id, label, title, our_price, buy_box_price, sales_rank, currency, last_status, last_checked_at, last_error, created_at, sku, fulfillment, listing_status, listing_quantity';

export interface TrackedRow {
  id: string;
  user_id: string;
  asin: string;
  marketplace_id: string;
  label: string | null;
  product_id: string | null;
  /** From your imported Amazon listing, when there is one. */
  listing_price?: number | null;
  listing_status?: string | null;
}

export interface ApplyListingsResult {
  added: number;
  updated: number;
  markedRemoved: number;
  skippedInactive: number;
  skippedForLimit: number;
}

export interface RefreshStart {
  started: boolean;
  /** How many tracked ASINs were queued for checking. */
  queued: number;
  alreadyRunning: boolean;
  /** Set when nothing was started and there's a reason worth telling the person. */
  reason?: string;
}

export interface RefreshProgress {
  running: boolean;
  done: number;
  total: number;
}

export interface TrackedItem {
  id: string;
  asin: string;
  marketplaceId: string;
  label: string | null;
  title: string | null;
  /** Our own (Vitapoint) price on this ASIN as of the last check — null if we have no offer on it. */
  ourPrice: number | null;
  buyBoxPrice: number | null;
  salesRank: number | null;
  currency: string | null;
  status: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  /** From your imported Amazon listings (null for ASINs you added by hand). */
  sku: string | null;
  fulfillment: string | null;
  listingStatus: string | null;
  listingQuantity: number | null;
}

export interface TrackedPage {
  items: TrackedItem[];
  /** Rows matching the current search/filters. */
  total: number;
  /** Everything you track, ignoring filters. */
  totalTracked: number;
  page: number;
  pageSize: number;
}

/** What the dashboard shows about the watchlist. */
export interface DashboardTracked {
  total: number;
  /** Mutually exclusive, except `failed`, which counts rows whose last check errored whatever their status. */
  counts: { won: number; lost: number; noBuyBox: number; unknown: number; unchecked: number; failed: number };
  /** ASINs where our price is above the Buy Box, dearest first. */
  aboveBuyBox: { count: number; top: TrackedItem[] };
  freshness: { lastCheckedAt: string | null; dueForCheck: number; staleHours: number };
  refresh: RefreshProgress;
  max: number;
}

export interface LabelInfo {
  labels: { label: string; count: number }[];
  unlabelled: number;
}

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

async function runWithConcurrency(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) await tasks[next++]();
  });
  await Promise.all(workers);
}

/**
 * The watchlist plus the refresh job behind it. A refresh re-fetches live price / Buy Box / rank for
 * tracked ASINs and writes a snapshot into the three history tables — that accumulating history is the
 * only way to get "over time" data, since Amazon's API only returns current values.
 *
 * Built for thousands of ASINs: lists are paged in the database, the refresh works through the oldest-checked
 * first in small chunks (saving as it goes, so a restart loses little), and only ASINs not checked recently
 * are picked up by the scheduled run. Refreshing does not use up ASIN-lookup credits.
 */
@Injectable()
export class TrackedService {
  private readonly logger = new Logger(TrackedService.name);
  private refreshing = false;
  private lastProgressAt = 0;
  private currentRun = 0;
  private progress = { done: 0, total: 0 };

  constructor(
    @Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient,
    private readonly products: ProductsService,
    private readonly config: ConfigService,
  ) {}

  /** Most ASINs one person can track. Set TRACKED_MAX_PER_USER to change it. */
  get maxPerUser(): number {
    const n = Number(this.config.get<string>('TRACKED_MAX_PER_USER'));
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_TRACKED;
  }

  /** The scheduled refresh skips ASINs checked within this many hours. Set TRACKED_STALE_HOURS to change it. */
  get staleHours(): number {
    const n = Number(this.config.get<string>('TRACKED_STALE_HOURS'));
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_STALE_HOURS;
  }

  /**
   * True while a refresh is running. One that has made no progress for 30 minutes is treated as stuck
   * (e.g. a request that never came back) and stops blocking new runs — otherwise one hung call would
   * silently stop every future refresh until the server restarted.
   */
  isRefreshing(): boolean {
    if (this.refreshing && Date.now() - this.lastProgressAt > STALE_PROGRESS_MS) {
      this.logger.warn('A tracked refresh has made no progress for 30 minutes — treating it as stuck and allowing a new one.');
      this.refreshing = false;
    }
    return this.refreshing;
  }

  getRefreshProgress(): RefreshProgress {
    return { running: this.isRefreshing(), done: this.progress.done, total: this.progress.total };
  }

  // ------------------------------------------------------------------ reading

  /** Every row of a query, however many — the data API caps one response at 1,000, so this walks the pages. */
  private async fetchAllPages<T>(
    build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
    errorPrefix: string,
  ): Promise<T[]> {
    const all: T[] = [];
    for (let from = 0; ; from += DB_PAGE) {
      const { data, error } = await build(from, from + DB_PAGE - 1);
      if (error) throw new Error(`${errorPrefix}: ${error.message}`);
      all.push(...(data ?? []));
      if (!data || data.length < DB_PAGE) return all;
    }
  }

  private async countRows(userId: string | null, filters?: TrackedFilters): Promise<number> {
    let q: any = this.supabase.from('tracked_products').select('id', { count: 'exact', head: true });
    if (userId) q = q.eq('user_id', userId);
    if (filters) q = applyFilters(q, filters);
    const { count, error } = await q;
    if (error) throw new Error(`Could not count tracked products: ${error.message}`);
    return count ?? 0;
  }

  /** One page of the watchlist, with search/filter/sort applied in the database. A page past the end snaps to the last one. */
  async list(userId: string, p: ListParams): Promise<TrackedPage> {
    const totalTracked = await this.countRows(userId);
    const filtered = p.search.trim() !== '' || p.status !== 'ALL' || p.label !== 'ALL';
    const total = filtered ? await this.countRows(userId, p) : totalTracked;

    const page = Math.min(p.page, Math.max(1, Math.ceil(total / p.pageSize)));
    const from = (page - 1) * p.pageSize;

    let q: any = this.supabase.from('tracked_products').select(LIST_COLUMNS).eq('user_id', userId);
    q = applySort(applyFilters(q, p), p.sort);
    const { data, error } = await q.range(from, from + p.pageSize - 1);
    if (error) throw new Error(`Could not load tracked products: ${error.message}`);

    return { items: (data ?? []).map(toItem), total, totalTracked, page, pageSize: p.pageSize };
  }

  /** Ids of everything matching the filters (all pages) — for "select all N matching". */
  async listIds(userId: string, filters: TrackedFilters): Promise<string[]> {
    const rows = await this.fetchAllPages<{ id: string }>((from, to) => {
      let q: any = this.supabase.from('tracked_products').select('id').eq('user_id', userId);
      q = applyFilters(q, filters).order('id', { ascending: true });
      return q.range(from, to);
    }, 'Could not load tracked products');
    return rows.map((r) => r.id);
  }

  /** Everything the dashboard needs about the watchlist, in one go (a handful of light count queries). */
  async dashboardSummary(userId: string): Promise<DashboardTracked> {
    const only = (status: StatusFilter): TrackedFilters => ({ search: '', status, label: 'ALL' });
    const staleBefore = new Date(Date.now() - this.staleHours * 3_600_000).toISOString();

    const [total, won, lost, noBuyBox, unknown, unchecked, failed, aboveCount, top, lastCheckedAt, dueForCheck] = await Promise.all([
      this.countRows(userId),
      this.countRows(userId, only('WON')),
      this.countRows(userId, only('LOST')),
      this.countRows(userId, only('NO_BUY_BOX')),
      this.countRows(userId, only('UNKNOWN')),
      this.countRows(userId, only('UNCHECKED')),
      this.countRows(userId, only('FAILED')),
      this.countAboveBuyBox(userId),
      this.topAboveBuyBox(userId, 8),
      this.latestCheck(userId),
      this.countDue(userId, staleBefore),
    ]);

    return {
      total,
      counts: { won, lost, noBuyBox, unknown, unchecked, failed },
      aboveBuyBox: { count: aboveCount, top },
      freshness: { lastCheckedAt, dueForCheck, staleHours: this.staleHours },
      refresh: this.getRefreshProgress(),
      max: this.maxPerUser,
    };
  }

  private async countAboveBuyBox(userId: string): Promise<number> {
    const { count, error } = await this.supabase.from('tracked_products').select('id', { count: 'exact', head: true }).eq('user_id', userId).gt('gap', 0);
    if (error) throw new Error(`Could not count tracked products: ${error.message}`);
    return count ?? 0;
  }

  private async topAboveBuyBox(userId: string, limit: number): Promise<TrackedItem[]> {
    const { data, error } = await this.supabase
      .from('tracked_products')
      .select(LIST_COLUMNS)
      .eq('user_id', userId)
      .gt('gap', 0)
      .order('gap', { ascending: false })
      .order('id', { ascending: true })
      .limit(limit);
    if (error) throw new Error(`Could not load tracked products: ${error.message}`);
    return (data ?? []).map(toItem);
  }

  private async latestCheck(userId: string): Promise<string | null> {
    const { data, error } = await this.supabase
      .from('tracked_products')
      .select('last_checked_at')
      .eq('user_id', userId)
      .not('last_checked_at', 'is', null)
      .order('last_checked_at', { ascending: false })
      .limit(1);
    if (error) throw new Error(`Could not load tracked products: ${error.message}`);
    return (data?.[0] as { last_checked_at: string } | undefined)?.last_checked_at ?? null;
  }

  private async countDue(userId: string, staleBefore: string): Promise<number> {
    const { count, error } = await this.supabase
      .from('tracked_products')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .or(`last_checked_at.is.null,last_checked_at.lt.${staleBefore}`);
    if (error) throw new Error(`Could not count tracked products: ${error.message}`);
    return count ?? 0;
  }

  async labelInfo(userId: string): Promise<LabelInfo> {
    let labels: LabelInfo['labels'] = [];
    const { data, error } = await this.supabase.rpc('tracked_label_counts', { p_user: userId });
    if (error) this.logger.warn(`Could not load label counts (has migration 0007 been run?): ${error.message}`);
    else labels = ((data ?? []) as { label: string; n: number | string }[]).map((r) => ({ label: r.label, count: Number(r.n) }));

    const { count } = await this.supabase.from('tracked_products').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('label', null);
    return { labels, unlabelled: count ?? 0 };
  }

  /** Everything matching the filters, in the same order as the table, as a CSV file's text. */
  async exportCsv(userId: string, filters: TrackedFilters, sort: SortKey): Promise<{ csv: string; rows: number }> {
    const rows = await this.fetchAllPages<any>((from, to) => {
      let q: any = this.supabase
        .from('tracked_products')
        .select('id, asin, marketplace_id, label, title, our_price, buy_box_price, sales_rank, last_status, last_checked_at, last_error, created_at, sku, fulfillment, listing_status, listing_quantity')
        .eq('user_id', userId);
      q = applySort(applyFilters(q, filters), sort);
      return q.range(from, to);
    }, 'Could not load tracked products');

    const csvRows: CsvRow[] = rows.map((r) => ({
      asin: r.asin,
      title: r.title,
      label: r.label,
      ourPrice: r.our_price,
      buyBoxPrice: r.buy_box_price,
      salesRank: r.sales_rank,
      status: r.last_status,
      lastCheckedAt: r.last_checked_at,
      lastError: r.last_error,
      createdAt: r.created_at,
      sku: r.sku ?? null,
      fulfillment: r.fulfillment ?? null,
      listingStatus: r.listing_status ?? null,
      quantity: r.listing_quantity ?? null,
      link: `https://www.${domainFor(r.marketplace_id)}/dp/${r.asin}`,
    }));
    return { csv: buildTrackedCsv(csvRows), rows: csvRows.length };
  }

  // ------------------------------------------------------------------ changing

  /** Accepts one or many ASINs (or Amazon URLs). Returns what happened to each rather than failing the batch. */
  async add(userId: string, rawAsins: string[], marketplaceId = 'UK', label?: string) {
    const unique = new Map<string, string>(); // asin -> original input
    const invalid: string[] = [];
    for (const raw of rawAsins) {
      if (!raw.trim()) continue;
      const asin = normalizeAsin(raw);
      if (!isValidAsin(asin)) invalid.push(raw.trim());
      else unique.set(asin, raw);
    }
    if (unique.size === 0) {
      throw new BadRequestException(invalid.length ? `None of those look like valid ASINs: ${invalid.slice(0, 5).join(', ')}` : 'Enter at least one ASIN');
    }

    const existing = await this.fetchAllPages<{ asin: string }>(
      (from, to) =>
        this.supabase
          .from('tracked_products')
          .select('asin')
          .eq('user_id', userId)
          .eq('marketplace_id', marketplaceId)
          .order('id', { ascending: true })
          .range(from, to),
      'Could not check existing tracked products',
    );

    const have = new Set(existing.map((r) => r.asin));
    const fresh = [...unique.keys()].filter((a) => !have.has(a));
    const duplicates = [...unique.keys()].filter((a) => have.has(a));

    const max = this.maxPerUser;
    if (have.size + fresh.length > max) {
      throw new BadRequestException(
        `You can track up to ${max.toLocaleString('en-GB')} ASINs (you have ${have.size.toLocaleString('en-GB')}). Remove some first — each one is re-checked against Amazon's rate-limited API.`,
      );
    }

    const added: TrackedRow[] = [];
    let failure: Error | null = null;
    for (const part of chunk(fresh, INSERT_CHUNK)) {
      const { data, error } = await this.supabase
        .from('tracked_products')
        .insert(part.map((asin) => ({ user_id: userId, asin, marketplace_id: marketplaceId, label: label?.trim() || null })))
        .select(ROW_COLUMNS);
      if (error) {
        failure = new Error(`Could not add tracked products: ${error.message}`);
        break;
      }
      added.push(...((data ?? []) as TrackedRow[]));
    }
    // Check whatever did get added straight away so the page isn't empty until the next scheduled run.
    if (added.length > 0) void this.refreshRows(added);
    if (failure) throw failure;
    return { added: added.length, duplicates, invalid };
  }

  async remove(userId: string, id: string): Promise<void> {
    const { error } = await this.supabase.from('tracked_products').delete().eq('id', id).eq('user_id', userId);
    if (error) throw new Error(`Could not remove tracked product: ${error.message}`);
  }

  /**
   * Brings the watchlist in line with a list of your Amazon listings: new ones are added (active ones only, unless
   * includeInactive), ones already tracked get their SKU / status / stock / price refreshed (labels are never touched),
   * and ones that were imported before but are no longer on Amazon are marked REMOVED (their history stays).
   * Stops adding at the per-person limit rather than failing.
   */
  async applyListings(userId: string, marketplaceId: string, listings: ListingRow[], opts: { includeInactive: boolean; label: string }): Promise<ApplyListingsResult> {
    const existing = await this.fetchAllPages<{ id: string; asin: string; source: string; listing_status: string | null }>(
      (from, to) =>
        this.supabase
          .from('tracked_products')
          .select('id, asin, source, listing_status')
          .eq('user_id', userId)
          .eq('marketplace_id', marketplaceId)
          .order('id', { ascending: true })
          .range(from, to),
      'Could not load tracked products',
    );
    const have = new Map(existing.map((r) => [r.asin, r]));
    const seenAt = new Date().toISOString();
    const isActive = (l: ListingRow) => l.status === 'ACTIVE' || l.status === null;
    const listingColumns = (l: ListingRow) => ({
      sku: l.sku,
      listing_status: l.status,
      listing_quantity: l.quantity,
      fulfillment: l.fulfillment,
      listing_price: l.price,
      listing_seen_at: seenAt,
    });

    const toUpdate = listings.filter((l) => have.has(l.asin));
    let toAdd = listings.filter((l) => !have.has(l.asin));
    const skippedInactive = opts.includeInactive ? 0 : toAdd.filter((l) => !isActive(l)).length;
    if (!opts.includeInactive) toAdd = toAdd.filter(isActive);
    const capacity = Math.max(0, this.maxPerUser - existing.length);
    const skippedForLimit = Math.max(0, toAdd.length - capacity);
    toAdd = toAdd.slice(0, capacity);

    // Existing rows: only the listing columns are written, so labels and check results are left alone.
    for (const part of chunk(toUpdate, INSERT_CHUNK)) {
      const { error } = await this.supabase
        .from('tracked_products')
        .upsert(part.map((l) => ({ user_id: userId, asin: l.asin, marketplace_id: marketplaceId, ...listingColumns(l) })), { onConflict: 'user_id,asin,marketplace_id' });
      if (error) throw new Error(`Could not update your listings: ${error.message}`);
    }

    // Imported earlier but no longer on Amazon. (Skipped when the report was empty, so a bad report can't wipe the lot.)
    let markedRemoved = 0;
    if (listings.length > 0) {
      const inReport = new Set(listings.map((l) => l.asin));
      const gone = existing.filter((r) => r.source === 'AMAZON_LISTINGS' && !inReport.has(r.asin) && r.listing_status !== 'REMOVED').map((r) => r.id);
      for (const part of chunk(gone, IN_CHUNK)) {
        const { error } = await this.supabase.from('tracked_products').update({ listing_status: 'REMOVED', listing_seen_at: seenAt }).in('id', part).eq('user_id', userId);
        if (error) throw new Error(`Could not mark removed listings: ${error.message}`);
        markedRemoved += part.length;
      }
    }

    const added: TrackedRow[] = [];
    for (const part of chunk(toAdd, INSERT_CHUNK)) {
      const { data, error } = await this.supabase
        .from('tracked_products')
        .insert(part.map((l) => ({ user_id: userId, asin: l.asin, marketplace_id: marketplaceId, label: opts.label, source: 'AMAZON_LISTINGS', title: l.title, ...listingColumns(l) })))
        .select(ROW_COLUMNS);
      if (error) throw new Error(`Could not add your listings: ${error.message}`);
      added.push(...((data ?? []) as TrackedRow[]));
    }
    if (added.length > 0) void this.refreshRows(added); // check the new ones straight away

    return { added: added.length, updated: toUpdate.length, markedRemoved, skippedInactive, skippedForLimit };
  }

  /** Stops tracking several at once. Only ever deletes the caller's own rows. Returns how many were removed. */
  async removeMany(userId: string, ids: string[]): Promise<number> {
    let removed = 0;
    for (const part of chunk([...new Set(ids)], IN_CHUNK)) {
      const { data, error } = await this.supabase.from('tracked_products').delete().in('id', part).eq('user_id', userId).select('id');
      if (error) throw new Error(`Could not remove tracked products: ${error.message}`);
      removed += (data ?? []).length;
    }
    return removed;
  }

  // ------------------------------------------------------------------ refreshing

  /** The person's whole watchlist, started in the background — what "Refresh all now" does. */
  async startRefreshForUser(userId: string): Promise<RefreshStart> {
    if (this.isRefreshing()) return { started: false, queued: 0, alreadyRunning: true };
    const rows = await this.loadRows({ userId });
    if (rows.length === 0) return { started: false, queued: 0, alreadyRunning: false, reason: NOTHING_TRACKED };
    void this.refreshRows(rows);
    return { started: true, queued: rows.length, alreadyRunning: false };
  }

  /**
   * Everyone's watchlist, started in the background — what the external cron endpoint calls. By default only
   * ASINs not checked in the last TRACKED_STALE_HOURS (never-checked first, then oldest), so calling it often is
   * safe: it picks up where a previous run left off, and does nothing once everything is fresh.
   * Throws if the watchlist can't be read at all, so a broken setup shows as a failure, not a fake success.
   */
  async startRefreshAll(onlyStale = true): Promise<RefreshStart> {
    if (this.isRefreshing()) return { started: false, queued: 0, alreadyRunning: true };
    const rows = await this.loadRows({ onlyStale });
    if (rows.length === 0) {
      const anyTracked = onlyStale && (await this.countRows(null)) > 0;
      return {
        started: false,
        queued: 0,
        alreadyRunning: false,
        reason: anyTracked ? `Everything was checked within the last ${this.staleHours} hours — nothing needs refreshing yet.` : NOTHING_TRACKED,
      };
    }
    void this.refreshRows(rows);
    return { started: true, queued: rows.length, alreadyRunning: false };
  }

  /** Same as startRefreshAll but waits for it to finish — used by the in-process daily schedule. */
  async refreshAll(onlyStale = true): Promise<{ checked: number; failed: number } | null> {
    if (this.isRefreshing()) return null;
    return this.refreshRows(await this.loadRows({ onlyStale }));
  }

  /** Oldest-checked first (never-checked at the very front), so an interrupted run continues where it stopped. */
  private async loadRows(opts: { userId?: string; onlyStale?: boolean }): Promise<TrackedRow[]> {
    const staleBefore = new Date(Date.now() - this.staleHours * 3_600_000).toISOString();
    return this.fetchAllPages<TrackedRow>((from, to) => {
      let q: any = this.supabase.from('tracked_products').select(ROW_COLUMNS);
      if (opts.userId) q = q.eq('user_id', opts.userId);
      if (opts.onlyStale) q = q.or(`last_checked_at.is.null,last_checked_at.lt.${staleBefore}`);
      return q.order('last_checked_at', { ascending: true, nullsFirst: true }).order('id', { ascending: true }).range(from, to);
    }, 'Could not load tracked products');
  }

  /**
   * Works through the rows in chunks of 100 distinct ASINs: one live fetch per ASIN (even if several people track
   * it), save the results, record a snapshot — then move on. Each chunk is saved before the next starts, and a
   * failure on one ASIN is recorded against its row and never stops the rest.
   */
  async refreshRows(rows: TrackedRow[]): Promise<{ checked: number; failed: number } | null> {
    if (rows.length === 0) return { checked: 0, failed: 0 };
    if (this.isRefreshing()) return null;
    this.refreshing = true;
    this.lastProgressAt = Date.now();
    const runId = ++this.currentRun;
    this.progress = { done: 0, total: rows.length };
    const source = this.config.get<string>('AMAZON_DATA_PROVIDER') ?? 'RAPIDAPI';
    let checked = 0;
    let failed = 0;

    try {
      // marketplace -> asin -> the tracked rows for it, keeping the oldest-first order the rows arrived in
      const byMarketplace = new Map<string, Map<string, TrackedRow[]>>();
      for (const r of rows) {
        const asins = byMarketplace.get(r.marketplace_id) ?? new Map<string, TrackedRow[]>();
        const list = asins.get(r.asin);
        if (list) list.push(r);
        else asins.set(r.asin, [r]);
        byMarketplace.set(r.marketplace_id, asins);
      }

      outer: for (const [marketplaceId, byAsin] of byMarketplace) {
        for (const asinChunk of chunk([...byAsin.keys()], REFRESH_CHUNK)) {
          if (this.currentRun !== runId) break outer; // a newer run took over after this one was judged stuck
          const outcome = await this.refreshChunk(asinChunk, byAsin, marketplaceId, source);
          checked += outcome.checked;
          failed += outcome.failed;
          this.progress.done += outcome.checked + outcome.failed;
          this.lastProgressAt = Date.now();
        }
      }
    } catch (e) {
      this.logger.error(`Tracked refresh failed: ${(e as Error).message}`, (e as Error).stack);
    } finally {
      // Only the run that is still current clears the flag — an old stuck run finishing late must not
      // switch off the flag of a newer run that is in progress.
      if (this.currentRun === runId) this.refreshing = false;
    }
    this.logger.log(`Tracked refresh done: ${checked} checked, ${failed} failed`);
    return { checked, failed };
  }

  private async refreshChunk(asins: string[], byAsin: Map<string, TrackedRow[]>, marketplaceId: string, source: string) {
    const stamp = new Date();
    const stampIso = stamp.toISOString();

    let results: Awaited<ReturnType<ProductsService['lookupMany']>> = [];
    let batchError: string | null = null;
    try {
      results = await this.products.lookupMany(asins, marketplaceId, undefined, { useCache: false });
    } catch (e) {
      batchError = (e as Error).message;
    }
    const resultByAsin = new Map(results.map((r) => [r.asin, r]));
    const productIdByAsin = await this.productIds(asins, marketplaceId);

    const priceRows: any[] = [];
    const rankRows: any[] = [];
    const buyBoxRows: any[] = [];
    const saves: (() => Promise<void>)[] = [];
    let checked = 0;
    let failed = 0;

    for (const asin of asins) {
      const trackedRows = byAsin.get(asin) ?? [];
      const result = resultByAsin.get(asin);
      const productId = productIdByAsin.get(asin) ?? null;

      if (!result || result.status !== 'OK' || !result.row || !productId) {
        const reason = batchError ?? result?.error ?? (result?.row && !productId ? 'Saved product not found' : 'No result returned');
        for (const t of trackedRows) {
          failed++;
          saves.push(() => this.saveCheck(t, { last_checked_at: stampIso, last_error: reason }));
        }
        continue;
      }

      const row = result.row as any;
      // One snapshot per product, however many rows track it.
      const snap = buildSnapshotRows(productId, row, marketplaceId, stamp, source);
      priceRows.push(...snap.price);
      rankRows.push(...snap.rank);
      buyBoxRows.push(...snap.buyBox);

      const payload = {
        product_id: productId,
        last_checked_at: stampIso,
        last_error: null,
        last_status: statusFromRow(row),
        buy_box_seller_id: buyBoxSellerFromRow(row),
        lowest_new_price: lowestNewPriceFromRow(row),
        // Saved on the row itself so the list can show, sort and search them without joining another table.
        title: row.title ?? undefined,
        buy_box_price: row.current_buy_box ?? null,
        sales_rank: row.current_sales_rank ?? null,
        currency: row.currency ?? undefined,
      };
      // Amazon's offer data can miss our own offer (we're not among the lowest-priced). When that happens, fall back to the
      // price from the imported listing — but only for a listing that's active, since an inactive one isn't for sale.
      const ours = ourPriceFromRow(row);
      for (const t of trackedRows) {
        checked++;
        const fallback = t.listing_status === 'ACTIVE' && typeof t.listing_price === 'number' ? t.listing_price : null;
        saves.push(() => this.saveCheck(t, { ...payload, our_price: ours ?? fallback }));
      }
    }

    await runWithConcurrency(saves, UPDATE_CONCURRENCY);
    await this.insertSnapshot('price_history', priceRows);
    await this.insertSnapshot('sales_rank_history', rankRows);
    await this.insertSnapshot('buy_box_history', buyBoxRows);
    return { checked, failed };
  }

  private async saveCheck(tracked: TrackedRow, payload: Record<string, unknown>) {
    const { error } = await this.supabase.from('tracked_products').update(payload).eq('id', tracked.id);
    if (error) this.logger.error(`Could not save the check result for ${tracked.asin}: ${error.message}`);
  }

  /** product ids for the history rows (lookupMany's live rows don't carry them) */
  private async productIds(asins: string[], marketplaceId: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const part of chunk(asins, IN_CHUNK)) {
      const { data } = await this.supabase.from('products').select('id, asin').eq('marketplace_id', marketplaceId).in('asin', part);
      for (const p of (data ?? []) as { id: string; asin: string }[]) out.set(p.asin, p.id);
    }
    return out;
  }

  private async insertSnapshot(table: string, rows: unknown[]) {
    for (const part of chunk(rows, INSERT_CHUNK)) {
      const { error } = await this.supabase.from(table).insert(part);
      if (error) this.logger.error(`Could not save ${table} snapshot: ${error.message}`);
    }
  }
}

const NOTHING_TRACKED = 'Nothing is being tracked yet — add ASINs on the Tracked Products page first.';

function domainFor(marketplaceId: string): string {
  try {
    return getMarketplace(marketplaceId).amazonDomain;
  } catch {
    return 'amazon.co.uk';
  }
}

export function toItem(r: any): TrackedItem {
  return {
    id: r.id,
    asin: r.asin,
    marketplaceId: r.marketplace_id,
    label: r.label,
    title: r.title ?? null,
    ourPrice: r.our_price ?? null,
    buyBoxPrice: r.buy_box_price ?? null,
    salesRank: r.sales_rank ?? null,
    currency: r.currency ?? null,
    status: r.last_status,
    lastCheckedAt: r.last_checked_at,
    lastError: r.last_error,
    createdAt: r.created_at,
    sku: r.sku ?? null,
    fulfillment: r.fulfillment ?? null,
    listingStatus: r.listing_status ?? null,
    listingQuantity: r.listing_quantity ?? null,
  };
}
