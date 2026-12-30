'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  TrackedItem,
  TrackedLabels,
  TrackedList,
  TrackedSort,
  TrackedStatusFilter,
  addTrackedProducts,
  exportTrackedCsv,
  getTrackedIds,
  getTrackedLabels,
  getTrackedProducts,
  refreshTrackedProducts,
  removeManyTrackedProducts,
  removeTrackedProduct,
  uploadTrackedProducts,
  ListingsImportStatus,
  getListingsImportStatus,
  startListingsImport,
} from '../../lib/api-client';
import { useConfirm, useToast } from '../../components/feedback';
import { NO_LABEL, PAGE_SIZES, TrackedView, effectiveStatus, estimateRefreshMinutes, formatDuration, gapVsBuyBox, parseView, viewToQuery } from '../../lib/tracked-view';

const STATUS: Record<string, { label: string; className: string; hint: string }> = {
  WON: { label: 'Won', className: 'bg-green-100 text-green-800', hint: 'You hold the Buy Box' },
  LOST: { label: 'Lost', className: 'bg-red-100 text-red-800', hint: 'Someone else holds the Buy Box' },
  NO_BUY_BOX: { label: 'No Buy Box', className: 'bg-neutral-100 text-neutral-600', hint: 'Amazon is not showing a Buy Box right now' },
  UNKNOWN: { label: 'Unknown', className: 'bg-neutral-100 text-neutral-500', hint: 'Set SPAPI_SELLER_ID so we can tell whether the Buy Box is yours' },
};

const STATUS_FILTERS: { value: TrackedStatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All statuses' },
  { value: 'WON', label: 'Won Buy Box' },
  { value: 'LOST', label: 'Lost Buy Box' },
  { value: 'NO_BUY_BOX', label: 'No Buy Box' },
  { value: 'UNKNOWN', label: 'Unknown' },
  { value: 'UNCHECKED', label: 'Not checked yet' },
  { value: 'FAILED', label: 'Last check failed' },
];

const SORTS: { value: TrackedSort; label: string }[] = [
  { value: 'newest', label: 'Newest added' },
  { value: 'rank', label: 'Best sales rank' },
  { value: 'gap', label: 'Dearest vs Buy Box' },
  { value: 'checked', label: 'Longest since checked' },
  { value: 'asin', label: 'ASIN A–Z' },
];

const n = (v: number) => v.toLocaleString('en-GB');
const LISTING_LABEL: Record<string, string> = { INACTIVE: 'Inactive', INCOMPLETE: 'Incomplete', REMOVED: 'No longer listed' };
const symbol = (currency: string | null) => (currency === 'GBP' || !currency ? '£' : `${currency} `);
const money = (v: number | null, currency: string | null) => (v === null ? '—' : `${symbol(currency)}${v.toFixed(2)}`);

function ago(iso: string | null): string {
  if (!iso) return 'Never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString('en-GB');
}

function downloadTemplate() {
  const blob = new Blob(['ASIN\nB0GGT5PBKK\nB07XJ8C8F5\n'], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tracked-asins-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function OurPrice({ item }: { item: TrackedItem }) {
  if (item.ourPrice === null) {
    const hint = !item.lastCheckedAt
      ? 'Not checked yet'
      : effectiveStatus(item) === 'UNKNOWN'
        ? 'Set SPAPI_SELLER_ID on the server so we can tell which offer is yours'
        : "You have no offer on this ASIN (or it isn't among the lowest-priced offers Amazon returned)";
    return <span className="text-neutral-400" title={hint}>—</span>;
  }
  const gap = gapVsBuyBox(item);
  return (
    <div>
      <div className="font-medium">{money(item.ourPrice, item.currency)}</div>
      {gap !== null && gap !== 0 && (
        <div className={`text-xs ${gap > 0 ? 'text-red-600' : 'text-green-700'}`} title="Our price minus the Buy Box price">
          {gap > 0 ? '+' : '−'}{symbol(item.currency)}{Math.abs(gap).toFixed(2)} vs Buy Box
        </div>
      )}
    </div>
  );
}

const btn = 'rounded-md border border-neutral-300 px-2.5 py-1 text-sm bg-white disabled:opacity-40';

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  const [text, setText] = useState(String(page));
  useEffect(() => setText(String(page)), [page]);
  const go = () => {
    const v = Math.round(Number(text));
    if (Number.isFinite(v) && v >= 1) onPage(Math.min(v, pages));
    else setText(String(page));
  };
  return (
    <div className="flex items-center gap-1.5 text-sm">
      <button className={btn} disabled={page <= 1} onClick={() => onPage(1)} aria-label="First page">«</button>
      <button className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Prev</button>
      <span className="mx-1 text-neutral-600">
        Page{' '}
        <input
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
          onBlur={go}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="w-14 rounded border border-neutral-300 px-1.5 py-0.5 text-center"
          aria-label="Page number"
        />{' '}
        of {n(pages)}
      </span>
      <button className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)}>Next ›</button>
      <button className={btn} disabled={page >= pages} onClick={() => onPage(pages)} aria-label="Last page">»</button>
    </div>
  );
}

// useSearchParams needs a Suspense boundary so the page can still be pre-built.
export default function TrackedProductsPage() {
  return (
    <Suspense fallback={<div className="text-sm text-neutral-500">Loading…</div>}>
      <TrackedProducts />
    </Suspense>
  );
}

function TrackedProducts() {
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  // The view (search, filters, sort, page, page size) lives in the address bar, so refresh / Back / bookmarks keep it.
  const view = useMemo(() => parseView(params), [params]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const go = useCallback(
    (patch: Partial<TrackedView>, mode: 'push' | 'replace' = 'push') => {
      const qs = viewToQuery({ ...viewRef.current, ...patch });
      router[mode](qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname],
  );

  const [data, setData] = useState<TrackedList | null>(null);
  const [labels, setLabels] = useState<TrackedLabels | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // 'selecting' | 'removing' | 'exporting' | 'refreshing'
  const [removeProgress, setRemoveProgress] = useState<string | null>(null);

  // add by paste / upload
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Importing your Amazon listings (owner only — the panel stays hidden for anyone else)
  const [importStatus, setImportStatus] = useState<ListingsImportStatus | null>(null);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [importStarting, setImportStarting] = useState(false);
  const prevImportState = useRef<string | null>(null);

  // The search box: what's typed, applied to the address a moment after typing stops.
  const [searchInput, setSearchInput] = useState(view.search);
  const pushedSearch = useRef<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const wanted = searchInput.trim();
      if (wanted !== viewRef.current.search) {
        pushedSearch.current = wanted;
        go({ search: wanted, page: 1 }, 'replace');
      }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, go]);
  // If the address changed some other way (Back, a link from the dashboard), show it in the box — but not our own update, or typing would be overwritten.
  useEffect(() => {
    if (pushedSearch.current === view.search) {
      pushedSearch.current = null;
      return;
    }
    setSearchInput(view.search);
  }, [view.search]);

  // A selection means "rows from the view I'm looking at": changing the search or a filter starts it afresh.
  useEffect(() => {
    setSelected(new Set());
  }, [view.search, view.status, view.label]);

  const latest = useRef(0);
  const load = useCallback(
    async (silent = false) => {
      const id = ++latest.current;
      if (!silent) setLoading(true);
      try {
        const res = await getTrackedProducts(view);
        if (id !== latest.current) return; // a newer request has replaced this one
        setData(res);
        if (res.page !== view.page) go({ page: res.page }, 'replace'); // the server snaps to the last page if this one no longer exists
      } catch (e) {
        if (id === latest.current) setError((e as Error).message);
      } finally {
        if (id === latest.current) setLoading(false);
      }
    },
    [view, go],
  );

  const loadLabels = useCallback(() => {
    getTrackedLabels().then(setLabels).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    loadLabels();
  }, [loadLabels]);

  // While a refresh is running, keep the page up to date so results appear without a manual reload.
  useEffect(() => {
    if (!data?.refreshing) return;
    const t = setInterval(() => load(true), 6000);
    return () => clearInterval(t);
  }, [data?.refreshing, load]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / view.pageSize));
  const filtersActive = view.search !== '' || view.status !== 'ALL' || view.label !== 'ALL';
  const allOnPageSelected = items.length > 0 && items.every((i) => selected.has(i.id));
  const someOnPageSelected = items.some((i) => selected.has(i.id));
  const firstShown = total === 0 ? 0 : (view.page - 1) * view.pageSize + 1;
  const lastShown = Math.min(view.page * view.pageSize, total);

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function togglePage() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const i of items) {
        if (allOnPageSelected) next.delete(i.id);
        else next.add(i.id);
      }
      return next;
    });
  }
  async function selectAllMatching() {
    setBusy('selecting');
    setError(null);
    try {
      setSelected(new Set(await getTrackedIds(view)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  function clearFilters() {
    pushedSearch.current = '';
    setSearchInput('');
    go({ search: '', status: 'ALL', label: 'ALL', page: 1 });
  }
  async function afterChange() {
    await load(true);
    loadLabels();
  }

  async function handleAdd() {
    const asins = text.split(/[\s,;]+/).filter(Boolean);
    if (asins.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const r = await addTrackedProducts(asins, label.trim() || undefined);
      const parts = [`Added ${n(r.added)}`];
      if (r.duplicates.length) parts.push(`${n(r.duplicates.length)} already tracked`);
      if (r.invalid.length) parts.push(`${n(r.invalid.length)} not valid ASINs (${r.invalid.slice(0, 3).join(', ')})`);
      (r.added > 0 ? toast.success : toast.info)(parts.join(' · '));
      setText('');
      setLabel('');
      await afterChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function handleUpload() {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const r = await uploadTrackedProducts(file, label.trim() || undefined);
      const parts = [`Added ${n(r.added)} from ${n(r.rowsInFile)} row${r.rowsInFile === 1 ? '' : 's'}`];
      if (r.duplicates.length) parts.push(`${n(r.duplicates.length)} already tracked`);
      if (r.duplicatesInFile) parts.push(`${n(r.duplicatesInFile)} repeated in the sheet`);
      if (r.invalid.length) parts.push(`${n(r.invalid.length)} not valid ASINs (${r.invalid.slice(0, 3).join(', ')})`);
      (r.added > 0 ? toast.success : toast.info)(parts.join(' · '));
      setFile(null);
      setLabel('');
      if (fileInput.current) fileInput.current.value = '';
      await afterChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleRefresh() {
    const count = data?.totalTracked ?? 0;
    if (count > 200) {
      const ok = await confirm({
        title: `Re-check all ${n(count)} ASINs?`,
        message: `At Amazon's rate limit this takes ${formatDuration(estimateRefreshMinutes(count))}. It runs in the background, so you can leave this page and come back.`,
        confirmLabel: 'Start refresh',
      });
      if (!ok) return;
    }
    setError(null);
    setBusy('refreshing');
    try {
      const r = await refreshTrackedProducts();
      if (r.alreadyRunning) toast.info('A refresh is already running.');
      else if (r.started) toast.success(`Refreshing ${n(r.queued)} ASINs — results appear as they come in.`);
      else toast.info(r.reason ?? 'Nothing to refresh.');
      await load(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove(item: TrackedItem) {
    const ok = await confirm({
      title: 'Stop tracking this ASIN?',
      message: <>{item.asin}{item.title ? ` — ${item.title}` : ''}. It won&apos;t be re-checked any more; its saved history stays.</>,
      confirmLabel: 'Stop tracking',
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeTrackedProduct(item.id);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      toast.success(`Stopped tracking ${item.asin}.`);
      await afterChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleRemoveSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    const ok = await confirm({
      title: `Stop tracking ${n(ids.length)} ASIN${ids.length === 1 ? '' : 's'}?`,
      message: 'They will no longer be re-checked. Their saved price and rank history stays. This can\'t be undone from here (you\'d have to add them again).',
      confirmLabel: `Stop tracking ${n(ids.length)}`,
      destructive: true,
      requireText: ids.length > 100 ? 'REMOVE' : undefined,
    });
    if (!ok) return;
    setError(null);
    setBusy('removing');
    try {
      const removed = await removeManyTrackedProducts(ids, (done, all) => setRemoveProgress(`Removing ${n(done)} of ${n(all)}…`));
      toast.success(`Stopped tracking ${n(removed)} ASIN${removed === 1 ? '' : 's'}.`);
      setSelected(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setRemoveProgress(null);
      await afterChange();
    }
  }

  async function handleExport() {
    setError(null);
    setBusy('exporting');
    try {
      await exportTrackedCsv(view);
      toast.success(`Exported ${n(total)} row${total === 1 ? '' : 's'} to CSV.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const loadImportStatus = useCallback(() => {
    getListingsImportStatus().then(setImportStatus).catch(() => undefined);
  }, []);
  useEffect(() => {
    loadImportStatus();
  }, [loadImportStatus]);
  useEffect(() => {
    if (importStatus?.state !== 'running') return;
    const t = setInterval(loadImportStatus, 4000);
    return () => clearInterval(t);
  }, [importStatus?.state, loadImportStatus]);
  // When a running import finishes, say so and show the new rows.
  useEffect(() => {
    const prev = prevImportState.current;
    prevImportState.current = importStatus?.state ?? null;
    if (prev !== 'running') return;
    if (importStatus?.state === 'done') {
      toast.success('Your Amazon listings have been imported.');
      afterChange();
    } else if (importStatus?.state === 'failed') {
      toast.error(importStatus.error ?? 'The import failed.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importStatus?.state]);

  async function handleImport() {
    const ok = await confirm({
      title: 'Import your Amazon listings?',
      message: `Amazon builds a report of every listing on your seller account, which takes a few minutes. New ${includeInactive ? '' : 'active '}listings are added to this watchlist with the label "Amazon listings", and ones already here get their SKU, stock and price updated. Nothing you track is removed.`,
      confirmLabel: 'Start import',
    });
    if (!ok) return;
    setImportStarting(true);
    setError(null);
    try {
      const r = await startListingsImport(includeInactive);
      if (!r.started) toast.info(r.reason ?? 'The import did not start.');
      loadImportStatus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImportStarting(false);
    }
  }

  const selectCls = 'rounded-md border border-neutral-300 px-2 py-1.5 text-sm bg-white';
  const progress = data?.progress;
  const progressPct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <div className="max-w-full">
      <h1 className="text-xl font-semibold mb-1">Tracked Products</h1>
      <p className="text-sm text-neutral-500 mb-4 max-w-3xl">
        A watchlist of ASINs. Each one is re-checked automatically about once a day, and every check is saved — that saved history is what
        Price History, Sales Rank History and Buy Box Analytics will chart. History starts building from the moment you add an ASIN.
      </p>

      <div className="rounded-lg border border-neutral-200 bg-white p-4 mb-4 max-w-3xl space-y-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder="Paste ASINs or Amazon links — one per line, or separated by commas"
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <div className="flex gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (optional, e.g. “Q4 shampoo range”) — applies to what you add or upload"
            className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
          />
          <button onClick={handleAdd} disabled={adding || !text.trim()} className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
            {adding ? 'Adding…' : 'Track'}
          </button>
        </div>
        <div className="border-t border-neutral-100 pt-3">
          <div className="text-sm text-neutral-600 mb-2">
            Or upload a sheet (.xlsx or .csv) — put the ASINs in a column headed <b>ASIN</b>, or in the first column.{' '}
            <button onClick={downloadTemplate} className="underline">Download template</button>
          </div>
          <div className="flex gap-2 items-center">
            <input ref={fileInput} type="file" accept=".xlsx,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="flex-1 text-sm" />
            <button onClick={handleUpload} disabled={uploading || !file} className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
              {uploading ? 'Uploading…' : 'Upload sheet'}
            </button>
          </div>
        </div>
      </div>

      {importStatus && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 mb-4 max-w-3xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-neutral-800">Your Amazon listings</h2>
              <p className="text-sm text-neutral-500">Add every listing on your seller account to this watchlist automatically, and keep its SKU, stock and price up to date.</p>
            </div>
            <button onClick={handleImport} disabled={importStarting || importStatus.state === 'running'} className="shrink-0 rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
              {importStatus.state === 'running' ? 'Importing…' : 'Import / sync now'}
            </button>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm text-neutral-600">
            <input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} />
            Also include inactive listings (out of stock, suppressed, and so on)
          </label>
          {importStatus.state === 'running' && <div className="mt-3 text-sm text-blue-800">{importStatus.stage || 'Working…'} You can leave this page.</div>}
          {importStatus.state === 'failed' && <div className="mt-3 text-sm text-red-700">The last import failed: {importStatus.error}</div>}
          {importStatus.state === 'done' && importStatus.summary && (
            <div className="mt-3 space-y-0.5 text-sm text-neutral-600">
              <div>
                Last import{importStatus.finishedAt ? ` ${ago(importStatus.finishedAt)}` : ''}: found <b>{n(importStatus.summary.listingsInReport)}</b> listings ({n(importStatus.summary.active)} active, {n(importStatus.summary.inactive)} inactive).
                Added <b>{n(importStatus.summary.added)}</b> new, updated {n(importStatus.summary.updated)}
                {importStatus.summary.markedRemoved > 0 && <>, {n(importStatus.summary.markedRemoved)} no longer on Amazon</>}.
              </div>
              {importStatus.summary.skippedInactive > 0 && <div className="text-neutral-500">{n(importStatus.summary.skippedInactive)} inactive listings were not added (tick the box above to include them).</div>}
              {importStatus.summary.skippedForLimit > 0 && <div className="text-amber-700">{n(importStatus.summary.skippedForLimit)} listings were not added because you have reached your tracking limit.</div>}
            </div>
          )}
        </div>
      )}

      {error && <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3 mb-3 max-w-3xl">{error}</div>}

      {data?.refreshing && progress && (
        <div className="rounded-md border border-blue-200 bg-blue-50 text-blue-900 text-sm p-3 mb-3 max-w-3xl">
          <div>Refreshing… {n(progress.done)} of {n(progress.total)} checked ({progressPct}%). You can leave this page — it carries on in the background.</div>
          <div className="mt-2 h-1.5 rounded bg-blue-100 overflow-hidden"><div className="h-full bg-blue-600 transition-all" style={{ width: `${progressPct}%` }} /></div>
        </div>
      )}

      {!data && !error && <div className="text-sm text-neutral-500">Loading…</div>}

      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search ASIN, SKU, title or label"
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm w-64"
            />
            <select value={view.status} onChange={(e) => go({ status: e.target.value as TrackedStatusFilter, page: 1 })} className={selectCls} aria-label="Filter by status">
              {STATUS_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
            {labels && labels.labels.length > 0 && (
              <select value={view.label} onChange={(e) => go({ label: e.target.value, page: 1 })} className={selectCls} aria-label="Filter by label">
                <option value="ALL">All labels</option>
                {labels.labels.map((l) => <option key={l.label} value={l.label}>{l.label} ({n(l.count)})</option>)}
                {labels.unlabelled > 0 && <option value={NO_LABEL}>No label ({n(labels.unlabelled)})</option>}
              </select>
            )}
            <select value={view.sort} onChange={(e) => go({ sort: e.target.value as TrackedSort, page: 1 })} className={selectCls} aria-label="Sort by">
              {SORTS.map((s) => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}
            </select>
            {filtersActive && <button onClick={clearFilters} className="text-sm underline text-neutral-500">Clear filters</button>}

            <div className="ml-auto flex gap-2">
              <button onClick={handleExport} disabled={busy === 'exporting' || total === 0} className={btn} title="Downloads every row matching your search and filters, not just this page">
                {busy === 'exporting' ? 'Exporting…' : `Export CSV (${n(total)})`}
              </button>
              <button onClick={handleRefresh} disabled={data.refreshing || busy === 'refreshing' || data.totalTracked === 0} className={btn}>
                {data.refreshing ? 'Refreshing…' : 'Refresh all now'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 mb-2 text-sm text-neutral-500">
            <span>
              {total === 0 ? 'No matches' : `Showing ${n(firstShown)}–${n(lastShown)} of ${n(total)}`}
              {filtersActive ? ` (${n(data.totalTracked)} tracked in all)` : ` · ${n(data.totalTracked)} of ${n(data.max)} tracked`}
            </span>
            {selected.size > 0 ? (
              <>
                <span className="text-neutral-800 font-medium">{n(selected.size)} selected</span>
                {selected.size < total && (
                  <button onClick={selectAllMatching} disabled={busy === 'selecting'} className="underline">
                    {busy === 'selecting' ? 'Selecting…' : `Select all ${n(total)} matching`}
                  </button>
                )}
                <button onClick={handleRemoveSelected} disabled={busy === 'removing'} className="rounded-md bg-red-600 text-white px-3 py-1 text-sm disabled:opacity-50">
                  {busy === 'removing' ? removeProgress ?? 'Removing…' : 'Remove selected'}
                </button>
                <button onClick={() => setSelected(new Set())} disabled={busy === 'removing'} className="underline">Clear selection</button>
              </>
            ) : (
              total > 0 && (
                <button onClick={selectAllMatching} disabled={busy === 'selecting'} className="underline">
                  {busy === 'selecting' ? 'Selecting…' : `Select all ${n(total)}${filtersActive ? ' matching' : ''}`}
                </button>
              )
            )}
          </div>

          {data.totalTracked === 0 ? (
            <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500 max-w-3xl">
              Nothing tracked yet — paste a few ASINs or upload a sheet above to start building history.
            </div>
          ) : total === 0 ? (
            <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500 max-w-3xl">
              No tracked ASINs match your search or filters. <button onClick={clearFilters} className="underline">Clear filters</button>
            </div>
          ) : (
            <>
              <div className={`overflow-x-auto rounded-lg border border-neutral-200 bg-white ${loading ? 'opacity-60' : ''}`}>
                <table className="text-sm min-w-full">
                  <thead className="bg-neutral-800 text-white">
                    <tr>
                      <th className="px-3 py-2 w-8">
                        <input
                          type="checkbox"
                          aria-label="Select all on this page"
                          checked={allOnPageSelected}
                          ref={(el) => { if (el) el.indeterminate = someOnPageSelected && !allOnPageSelected; }}
                          onChange={togglePage}
                        />
                      </th>
                      {['Product', 'Our price', 'Buy Box', 'Sales rank', 'Buy Box status', 'Last checked', ''].map((h) => (
                        <th key={h} className="text-left font-medium px-3 py-2 whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it) => {
                      const status = effectiveStatus(it);
                      const st = STATUS[status] ?? STATUS.UNKNOWN;
                      return (
                        <tr key={it.id} className={`border-t border-neutral-100 ${selected.has(it.id) ? 'bg-blue-50' : ''}`}>
                          <td className="px-3 py-2">
                            <input type="checkbox" aria-label={`Select ${it.asin}`} checked={selected.has(it.id)} onChange={() => toggleOne(it.id)} />
                          </td>
                          <td className="px-3 py-2 max-w-md">
                            <a href={`https://www.amazon.co.uk/dp/${it.asin}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{it.asin}</a>
                            {it.sku && <span className="ml-2 text-xs text-neutral-400" title="Your SKU">{it.sku}</span>}
                            {it.fulfillment && <span className="ml-1.5 rounded bg-neutral-100 px-1 text-[10px] font-medium text-neutral-500" title={it.fulfillment === 'FBA' ? 'Fulfilled by Amazon' : 'Fulfilled by you'}>{it.fulfillment}</span>}
                            {it.listingStatus && it.listingStatus !== 'ACTIVE' && <span className="ml-1.5 rounded bg-amber-50 px-1 text-[10px] font-medium text-amber-700">{LISTING_LABEL[it.listingStatus] ?? it.listingStatus}</span>}
                            {it.listingQuantity === 0 && <span className="ml-1.5 rounded bg-red-50 px-1 text-[10px] font-medium text-red-600">No stock</span>}
                            {it.label && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">{it.label}</span>}
                            <div className="text-xs text-neutral-500 truncate" title={it.title ?? ''}>{it.title ?? (it.lastCheckedAt ? '' : 'Waiting for first check…')}</div>
                            {it.lastError && <div className="text-xs text-red-600" title={it.lastError}>Last check failed: {it.lastError}</div>}
                          </td>
                          <td className="px-3 py-2"><OurPrice item={it} /></td>
                          <td className="px-3 py-2">{money(it.buyBoxPrice, it.currency)}</td>
                          <td className="px-3 py-2">{it.salesRank === null ? '—' : n(it.salesRank)}</td>
                          <td className="px-3 py-2">
                            {status === 'UNCHECKED' ? '—' : (
                              <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${st.className}`} title={st.hint}>{st.label}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-neutral-500 whitespace-nowrap">{ago(it.lastCheckedAt)}</td>
                          <td className="px-3 py-2">
                            <button onClick={() => handleRemove(it)} className="text-neutral-400 hover:text-red-600 text-xs">Remove</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
                <Pager page={view.page} pages={pages} onPage={(p) => go({ page: p })} />
                <label className="text-sm text-neutral-600">
                  Rows per page{' '}
                  <select value={view.pageSize} onChange={(e) => go({ pageSize: Number(e.target.value), page: 1 })} className={selectCls}>
                    {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
