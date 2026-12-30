import { supabase } from './supabase-client';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface Product {
  asin: string;
  marketplace_id: string;
  title: string | null;
  brand: string | null;
  image_url: string | null;
  rating: number | null;
  review_count: number | null;
  current_price: number | null;
  current_buy_box: number | null;
  current_sales_rank: number | null;
  currency: string;
  // Full raw provider payload — includes fields not normalized into typed
  // columns (e.g. RapidAPI's about_product/product_description), useful for
  // prefill-style features that don't need a schema change to access them.
  raw_provider_data?: {
    about_product?: string[];
    product_description?: string | null;
    product_photos?: string[];
    [key: string]: unknown;
  };
}

/** Thin fetch wrapper that attaches the Supabase session token and surfaces
 *  the backend's { error: { code, message } } shape as a typed error. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  }

  return res.json();
}

// Note: /api/products/:asin/offers returns the provider's Offer model directly
// (camelCase) rather than a Supabase row shape, unlike Product above.
export interface Offer {
  sellerId: string;
  sellerName: string | null;
  price: number;
  shipping: number;
  totalPrice: number;
  currency: string;
  condition: string;
  isFba: boolean;
  isPrime: boolean;
  isAmazon: boolean;
  buyBox: boolean;
  offerPosition: number | null;
}

export function getProduct(asin: string, marketplace = 'UK') {
  return apiFetch<Product>(`/api/products/${asin}?marketplace=${marketplace}`);
}

export function getOffers(asin: string, marketplace = 'UK') {
  return apiFetch<Offer[]>(`/api/products/${asin}/offers?marketplace=${marketplace}`);
}

export function searchProducts(query: string, marketplace = 'UK') {
  return apiFetch<Product[]>(`/api/products/search?query=${encodeURIComponent(query)}&marketplace=${marketplace}`);
}

export interface ScoreComponent {
  label: string;
  score: number | null;
  available: boolean;
  reason?: string;
  weight: number;
}

export interface OpportunityScore {
  overallScore: number | null;
  components: ScoreComponent[];
  unavailableComponents: string[];
}

export function getOpportunityScore(asin: string, marketplace = 'UK') {
  return apiFetch<OpportunityScore>(`/api/products/${asin}/opportunity-score?marketplace=${marketplace}`);
}

export function getAiProductAnalysis(asin: string, marketplace = 'UK') {
  return apiFetch<{ opportunityScore: OpportunityScore; analysis: ListingAnalysis }>(
    `/api/products/${asin}/ai-analysis?marketplace=${marketplace}`,
  );
}

export interface ListingAnalysis {
  score: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  recommendations: {
    priority: 'HIGH' | 'MEDIUM' | 'LOW';
    issue: string;
    reason: string;
    suggested_action: string;
    expected_impact: string;
    confidence: number;
  }[];
  optimized_content?: {
    title?: string;
    bullets?: string[];
    description?: string;
    backend_keywords?: string[];
  };
  compliance_warnings: string[];
  unsupported_claims: string[];
}

export interface AnalyzeListingRequest {
  asin?: string;
  title: string;
  bullets: string[];
  description: string;
  productFacts?: {
    brand?: string | null;
    category?: string | null;
    price?: number | null;
    currency?: string | null;
    rating?: number | null;
    reviewCount?: number | null;
  };
}

export function analyzeListing(req: AnalyzeListingRequest) {
  return apiFetch<ListingAnalysis>(`/api/listings/analyze`, {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export interface ListingTextInput {
  title?: string | null;
  bullets?: string[] | null;
  description?: string | null;
}

export interface ExtractedKeyword {
  keyword: string;
  frequency: number;
  locations: string[];
  estimatedRelevance: 'High' | 'Medium' | 'Low';
}

export function keywordResearch(listing: ListingTextInput) {
  return apiFetch<ExtractedKeyword[]>(`/api/listings/keyword-research`, {
    method: 'POST',
    body: JSON.stringify(listing),
  });
}

export interface KeywordGapRow {
  keyword: string;
  inYourListing: boolean;
  inCompetitorListing: boolean;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  recommendedLocation: string | null;
}

export function keywordGap(
  yourListing: ListingTextInput,
  competitor: { competitorAsin?: string; competitorListing?: ListingTextInput },
  marketplace = 'UK',
) {
  return apiFetch<KeywordGapRow[]>(`/api/listings/keyword-gap?marketplace=${marketplace}`, {
    method: 'POST',
    body: JSON.stringify({ yourListing, ...competitor }),
  });
}

export interface ImageAnalysisResult {
  image_score: number;
  problems: string[];
  recommendations: string[];
}

export interface ImageAnalysisResponse {
  overall_score: number;
  images: ImageAnalysisResult[];
}

export function analyzeImages(imageUrls: string[], context?: { productTitle?: string | null; category?: string | null }) {
  return apiFetch<ImageAnalysisResponse>(`/api/listings/image-analysis`, {
    method: 'POST',
    body: JSON.stringify({ imageUrls, ...context }),
  });
}

export interface AplusModule {
  module_type: string;
  headline: string;
  body: string;
  image_recommendation: string;
}

export interface AplusContentResponse {
  overview: string;
  brand_story: { headline: string; body: string } | null;
  modules: AplusModule[];
  comparison_table: { headers: string[]; rows: { label: string; values: string[] }[] } | null;
  compliance_warnings: string[];
}

export interface AplusContentRequest {
  brand?: string | null;
  currentListing?: { title?: string | null; bullets?: string[] | null; description?: string | null };
  brandInfo?: string | null;
  verifiedFacts?: Record<string, string | number | null | undefined>;
  competitorProductNames?: string[];
}

export function generateAplusContent(req: AplusContentRequest) {
  return apiFetch<AplusContentResponse>(`/api/listings/aplus-content`, {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

// ---------------------------------------------------------------- bulk ASIN upload (Excel/CSV)

export interface BulkUploadResponse {
  jobId: string;
  total: number;
  valid: number;
  invalid: number;
  duplicatesSkipped: number;
}

export interface BulkJobStatus {
  status: 'RUNNING' | 'DONE' | 'FAILED';
  processed: number;
  total: number;
  error: string | null;
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Multipart upload — must NOT set Content-Type (the browser adds the boundary). */
export async function startBulkLookup(file: File, marketplace = 'UK'): Promise<BulkUploadResponse> {
  const form = new FormData();
  form.append('file', file);
  form.append('marketplace', marketplace);
  const res = await fetch(`${API_BASE}/api/bulk-products`, { method: 'POST', headers: await authHeader(), body: form });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Upload failed (${res.status})`);
  }
  return res.json();
}

export function getBulkStatus(jobId: string) {
  return apiFetch<BulkJobStatus>(`/api/bulk-products/${jobId}`);
}

/** Downloads the finished results workbook and triggers a browser save. */
export async function downloadBulkResults(jobId: string, filename: string) {
  const res = await fetch(`${API_BASE}/api/bulk-products/${jobId}/download`, { headers: await authHeader() });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Download failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------- pricing settings (channels)

export type Channel = 'amazon' | 'ebay' | 'bnq' | 'tiktok' | 'temu' | 'onbuy';

export interface MarginBracket {
  upTo: number;
  marginPct: number;
}

export interface PostageBracket {
  minWeightG: number;
  maxWeightG: number;
  postage: number;
  isPrime: boolean;
  isLL: boolean;
}

export interface ChannelSettings {
  enabled: boolean;
  marginBrackets: MarginBracket[];
  marginOverridePct: number | null;
  postageOverride: number | null;
  postageBrackets: PostageBracket[] | null;
  packagingCost: number;
  feeRateOverridePct: number | null;
}

export interface GlobalPricingSettings {
  vatRatePct: number;
  isPrime: boolean;
  isLL: boolean;
  defaultCategory: 'general' | 'diy';
  maxSalesRank: number;
}

export interface PricingSettings {
  global: GlobalPricingSettings;
  channels: Record<Channel, ChannelSettings>;
}

export const CHANNEL_LABELS: Record<Channel, string> = {
  amazon: 'Amazon', ebay: 'eBay', bnq: 'B&Q', tiktok: 'TikTok Shop', temu: 'Temu', onbuy: 'OnBuy',
};

export const getPricingSettings = () => apiFetch<PricingSettings>('/api/pricing-settings');

export async function savePricingSettings(settings: PricingSettings): Promise<PricingSettings> {
  const res = await fetch(`${API_BASE}/api/pricing-settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error(`Could not save settings (${res.status})`);
  return res.json();
}

export async function resetPricingSettings(): Promise<PricingSettings> {
  const res = await fetch(`${API_BASE}/api/pricing-settings/reset`, { method: 'POST', headers: await authHeader() });
  if (!res.ok) throw new Error(`Could not reset settings (${res.status})`);
  return res.json();
}

// ---------------------------------------------------------------- sourcing check (supplier price list)

export interface SourcingUploadResponse {
  jobId: string;
  rows: number;
  detected: { barcode?: string; asin?: string; description?: string; cost?: string };
  withoutCost: number;
  invalidBarcodes: number;
}

export interface SourcingJobStatus {
  status: 'RUNNING' | 'DONE' | 'FAILED';
  stage: string;
  progress: number;
  error: string | null;
}

export async function startSourcing(file: File, marketplace = 'UK', maxRank?: number): Promise<SourcingUploadResponse> {
  const form = new FormData();
  form.append('file', file);
  form.append('marketplace', marketplace);
  if (maxRank !== undefined) form.append('maxRank', String(maxRank));
  const res = await fetch(`${API_BASE}/api/sourcing`, { method: 'POST', headers: await authHeader(), body: form });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Upload failed (${res.status})`);
  }
  return res.json();
}

export function getSourcingStatus(jobId: string) {
  return apiFetch<SourcingJobStatus>(`/api/sourcing/${jobId}`);
}

export interface SourcingRow {
  input: { rowNumber: number; barcodeRaw: string; description: string; cost: number | null };
  matchType: 'ASIN' | 'Barcode' | 'Description' | null;
  asin: string | null;
  title: string | null;
  matchSimilarityPct: number | null;
  packQty: number | null;
  weightG: number | null;
  isDefaultWeight: boolean;
  postageCost: number | null;
  salesRank: number | null;
  buyBoxPrice: number | null;
  ourPrice: number | null;
  gapVsBuyBox: number | null;
  alreadyListed: 'Yes' | 'No' | 'Unknown';
  win: 'WIN' | 'CHECK' | 'NO' | 'UNKNOWN' | null;
  buyDecision: 'BUY' | 'REVIEW' | "DON'T BUY";
  buyReason: string;
  checkBeforeBuying: string[];
  edited: { pack?: boolean; weight?: boolean; cost?: boolean };
}

export const getSourcingResults = (jobId: string) => apiFetch<{ rows: SourcingRow[] }>(`/api/sourcing/${jobId}/results`);

export async function updateSourcingRow(jobId: string, index: number, overrides: { packQty?: number; weightKg?: number; cost?: number }): Promise<SourcingRow> {
  const res = await fetch(`${API_BASE}/api/sourcing/${jobId}/rows/${index}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify(overrides),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Could not update row (${res.status})`);
  }
  return res.json();
}

export async function downloadSourcingResults(jobId: string, filename: string) {
  const res = await fetch(`${API_BASE}/api/sourcing/${jobId}/download`, { headers: await authHeader() });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Download failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------- account: usage + AI history

export type MeteredAction = 'ASIN_LOOKUP' | 'PRODUCT_ANALYSIS' | 'AI_ANALYSIS' | 'LISTING_OPTIMIZATION' | 'KEYWORD_ANALYSIS' | 'PRODUCT_FINDER';

export interface UsageSummary {
  plan: string;
  periodStart: string;
  periodEnd: string;
  limits: { asinLookups: number; aiAnalyses: number };
  used: { asinLookups: number; aiAnalyses: number };
  byAction: Record<MeteredAction, number>;
}

export interface AiHistoryEntry {
  id: string;
  analysisType: string;
  model: string;
  createdAt: string;
  expiresAt: string;
  asin: string | null;
  productTitle: string | null;
  summary: string | null;
}

export const getUsageSummary = () => apiFetch<UsageSummary>('/api/account/usage');
export const getAiHistory = (limit = 50) => apiFetch<AiHistoryEntry[]>(`/api/account/ai-history?limit=${limit}`);

// ---------------------------------------------------------------- analytics: offers + sellers

export interface OfferRow {
  id: string;
  asin: string | null;
  productTitle: string | null;
  sellerName: string | null;
  price: number | null;
  shipping: number | null;
  totalPrice: number | null;
  currency: string | null;
  condition: string | null;
  isFba: boolean;
  isPrime: boolean;
  isAmazon: boolean;
  buyBox: boolean;
  lastSeen: string | null;
}

export interface SellerRow {
  id: string;
  sellerId: string;
  sellerName: string | null;
  rating: number | null;
  ratingCount: number | null;
  country: string | null;
  isAmazon: boolean;
  firstSeen: string | null;
  lastSeen: string | null;
  offerCount: number;
}

export const getOffersAnalytics = (limit = 100) => apiFetch<OfferRow[]>(`/api/analytics/offers?limit=${limit}`);
export const getSellersAnalytics = (limit = 100) => apiFetch<SellerRow[]>(`/api/analytics/sellers?limit=${limit}`);

// ---------------------------------------------------------------- tracked products (watchlist)

export type TrackedStatusFilter = 'ALL' | 'WON' | 'LOST' | 'NO_BUY_BOX' | 'UNKNOWN' | 'UNCHECKED' | 'FAILED';
export type TrackedSort = 'newest' | 'rank' | 'gap' | 'checked' | 'asin';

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

export interface TrackedFilters {
  search: string;
  status: TrackedStatusFilter;
  /** 'ALL', '__none__' (no label), or a specific label. */
  label: string;
}

export interface TrackedQuery extends TrackedFilters {
  sort: TrackedSort;
  page: number;
  pageSize: number;
}

export interface TrackedList {
  items: TrackedItem[];
  /** Rows matching the current search and filters. */
  total: number;
  /** Everything tracked, ignoring filters. */
  totalTracked: number;
  page: number;
  pageSize: number;
  refreshing: boolean;
  progress: { running: boolean; done: number; total: number };
  max: number;
}

export interface TrackedLabels {
  labels: { label: string; count: number }[];
  unlabelled: number;
}

export interface AddTrackedResult {
  added: number;
  duplicates: string[];
  invalid: string[];
}

export interface RefreshStart {
  started: boolean;
  queued: number;
  alreadyRunning: boolean;
  reason?: string;
}

function filterParams(f: TrackedFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.search) p.set('search', f.search);
  if (f.status !== 'ALL') p.set('status', f.status);
  if (f.label !== 'ALL') p.set('label', f.label);
  return p;
}

export function getTrackedProducts(q: TrackedQuery) {
  const p = filterParams(q);
  p.set('sort', q.sort);
  p.set('page', String(q.page));
  p.set('pageSize', String(q.pageSize));
  return apiFetch<TrackedList>(`/api/tracked-products?${p}`);
}

export const getTrackedLabels = () => apiFetch<TrackedLabels>('/api/tracked-products/labels');

/** Ids of EVERYTHING matching the filters (every page) — for "select all N matching". */
export async function getTrackedIds(f: TrackedFilters): Promise<string[]> {
  return (await apiFetch<{ ids: string[] }>(`/api/tracked-products/ids?${filterParams(f)}`)).ids;
}

/** Downloads a CSV of everything matching the filters (not just the page on screen). */
export async function exportTrackedCsv(q: TrackedFilters & { sort: TrackedSort }): Promise<void> {
  const p = filterParams(q);
  p.set('sort', q.sort);
  const res = await fetch(`${API_BASE}/api/tracked-products/export?${p}`, { headers: await authHeader() });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Export failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `tracked-products-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function addTrackedProducts(asins: string[], label?: string): Promise<AddTrackedResult> {
  const res = await fetch(`${API_BASE}/api/tracked-products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ asins, label }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Could not add (${res.status})`);
  }
  return res.json();
}

export async function removeTrackedProduct(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/tracked-products/${id}`, { method: 'DELETE', headers: await authHeader() });
  if (!res.ok) throw new Error(`Could not remove (${res.status})`);
}

export async function refreshTrackedProducts(): Promise<RefreshStart> {
  const res = await fetch(`${API_BASE}/api/tracked-products/refresh`, { method: 'POST', headers: await authHeader() });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Could not start refresh (${res.status})`);
  }
  return res.json();
}

// ---------------------------------------------------------------- integrations: Linnworks (owner only)

export interface LinnworksConnectionTest {
  configured: boolean;
  missing: string[];
  steps: { name: string; ok: boolean; error?: string }[];
  server?: string;
  locations?: unknown;
  sampleItems?: unknown;
}

export const testLinnworksConnection = () => apiFetch<LinnworksConnectionTest>('/api/integrations/linnworks/test');

export interface LinnworksStockTest {
  configured: boolean;
  missing: string[];
  steps: { name: string; ok: boolean; error?: string }[];
  singles?: unknown;
  bundle?: { itemNumber: string; itemTitle: string; stockItemId: string };
  composition?: unknown;
  accepted?: { items?: string; composition?: string };
}

export const testLinnworksStock = () => apiFetch<LinnworksStockTest>('/api/integrations/linnworks/test-stock');

export interface UploadTrackedResult extends AddTrackedResult {
  rowsInFile: number;
  duplicatesInFile: number;
}

export async function uploadTrackedProducts(file: File, label?: string): Promise<UploadTrackedResult> {
  const form = new FormData();
  form.append('file', file);
  if (label) form.append('label', label);
  const res = await fetch(`${API_BASE}/api/tracked-products/upload`, { method: 'POST', headers: await authHeader(), body: form });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Upload failed (${res.status})`);
  }
  return res.json();
}

/** Removes any number of ids, 1,000 per request, and reports progress as it goes. Returns how many were removed. */
export async function removeManyTrackedProducts(ids: string[], onProgress?: (done: number, total: number) => void): Promise<number> {
  let removed = 0;
  for (let i = 0; i < ids.length; i += 1000) {
    const res = await fetch(`${API_BASE}/api/tracked-products/remove-many`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ ids: ids.slice(i, i + 1000) }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error?.message ?? `Could not remove (${res.status})`);
    }
    removed += (await res.json()).removed as number;
    onProgress?.(Math.min(i + 1000, ids.length), ids.length);
  }
  return removed;
}

// ---------------------------------------------------------------- sourcing: single-product search

export type SearchKind = 'ASIN' | 'BARCODE' | 'DESCRIPTION';

/** Look up ONE product by barcode, ASIN, Amazon link or description. Returns a job like a sheet upload does. */
export async function startSourcingSearch(query: string, cost?: number, maxRank?: number): Promise<SourcingUploadResponse & { kind: SearchKind }> {
  const res = await fetch(`${API_BASE}/api/sourcing/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ query, cost, maxRank }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Search failed (${res.status})`);
  }
  return res.json();
}

// ---------------------------------------------------------------- dashboard

export interface DashboardTracked {
  total: number;
  counts: { won: number; lost: number; noBuyBox: number; unknown: number; unchecked: number; failed: number };
  aboveBuyBox: { count: number; top: TrackedItem[] };
  freshness: { lastCheckedAt: string | null; dueForCheck: number; staleHours: number };
  refresh: { running: boolean; done: number; total: number };
  max: number;
}

export type InsightKey = 'above' | 'near' | 'amazon' | 'nobb' | 'failed' | 'best';
export type InsightCounts = Record<InsightKey, number> & { lowest: number };

export interface DashboardSummary {
  tracked: DashboardTracked | null;
  usage: UsageSummary | null;
  insights: InsightCounts | null;
  /** Sections that couldn't be loaded — the page says so on that card instead of failing as a whole. */
  errors: { tracked?: string; usage?: string; insights?: string };
}

export interface InsightItem extends TrackedItem {
  buyBoxSellerId: string | null;
}
export interface InsightList {
  key: InsightKey;
  count: number;
  items: InsightItem[];
}
export interface TrendPoint {
  day: string;
  won: number;
  lost: number;
}
export interface Competitor {
  sellerId: string;
  asins: number;
  isAmazon: boolean;
}

export const getDashboard = () => apiFetch<DashboardSummary>('/api/dashboard');
export const getInsight = (key: InsightKey, limit = 10) => apiFetch<InsightList>(`/api/dashboard/insights/${key}?limit=${limit}`);
export const getBuyBoxTrend = (days: number) => apiFetch<TrendPoint[]>(`/api/dashboard/buybox-trend?days=${days}`);
export const getCompetitors = () => apiFetch<Competitor[]>('/api/dashboard/competitors');

// ---------------------------------------------------------------- importing your Amazon listings (owner only)

export interface ListingsImportSummary {
  listingsInReport: number;
  active: number;
  inactive: number;
  invalidRows: number;
  duplicateSkus: number;
  added: number;
  updated: number;
  markedRemoved: number;
  skippedInactive: number;
  skippedForLimit: number;
}

export interface ListingsImportStatus {
  state: 'idle' | 'running' | 'done' | 'failed';
  stage: string;
  startedAt: string | null;
  finishedAt: string | null;
  includeInactive: boolean;
  error: string | null;
  summary: ListingsImportSummary | null;
}

/** The import's progress, or null if this person isn't the account owner (so the panel stays hidden). */
export async function getListingsImportStatus(): Promise<ListingsImportStatus | null> {
  const res = await fetch(`${API_BASE}/api/tracked-products/import-listings`, { headers: await authHeader() });
  if (res.status === 403) return null;
  if (!res.ok) throw new Error(`Could not load the import status (${res.status})`);
  return res.json();
}

export async function startListingsImport(includeInactive: boolean): Promise<{ started: boolean; reason?: string }> {
  const res = await fetch(`${API_BASE}/api/tracked-products/import-listings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ includeInactive }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Could not start the import (${res.status})`);
  }
  return res.json();
}
