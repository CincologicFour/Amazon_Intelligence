'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  SourcingJobStatus,
  SourcingRow,
  SourcingUploadResponse,
  downloadSourcingResults,
  getSourcingResults,
  getSourcingStatus,
  startSourcing,
  startSourcingSearch,
  SearchKind,
  updateSourcingRow,
} from '../../lib/api-client';

function downloadTemplate() {
  const blob = new Blob(['Barcode,Description,Cost Price\n5012345678900,Example Shampoo 250ml,3.50\n,Example Loo Roll 9 Pack,2.10\n'], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'supplier-sheet-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

const BUY_CLASS: Record<SourcingRow['buyDecision'], string> = {
  BUY: 'bg-green-100 text-green-800',
  REVIEW: 'bg-amber-100 text-amber-800',
  "DON'T BUY": 'bg-red-100 text-red-800',
};
const WIN_CLASS: Record<string, string> = {
  WIN: 'bg-green-100 text-green-700',
  CHECK: 'bg-orange-100 text-orange-700',
  NO: 'bg-red-100 text-red-700',
  UNKNOWN: 'bg-neutral-100 text-neutral-500',
};

function Badge({ text, className }: { text: string; className: string }) {
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${className}`}>{text}</span>;
}

/** An editable number cell — shows the value, turns into an input on click, commits on blur/Enter. */
function EditableCell({
  value,
  edited,
  flagged,
  onCommit,
  step = '1',
  suffix = '',
}: {
  value: number | null;
  edited?: boolean;
  /** A non-edit highlight (e.g. a default value that's worth checking) — amber instead of the edited blue. */
  flagged?: boolean;
  onCommit: (v: number) => void;
  step?: string;
  suffix?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value === null ? '' : String(value));

  if (!editing) {
    return (
      <button
        onClick={() => {
          setDraft(value === null ? '' : String(value));
          setEditing(true);
        }}
        className={`w-full text-left px-1 py-0.5 rounded hover:bg-blue-50 ${
          edited ? 'italic text-blue-700 font-medium' : flagged ? 'bg-amber-50 text-amber-800' : ''
        }`}
        title={edited ? 'Manually adjusted' : flagged ? 'Not found — click to enter the real value' : 'Click to edit'}
      >
        {value === null ? '—' : `${value}${suffix}`}
      </button>
    );
  }

  function commit() {
    setEditing(false);
    const n = Number(draft);
    if (draft !== '' && Number.isFinite(n) && n > 0) onCommit(n);
  }

  return (
    <input
      autoFocus
      type="number"
      step={step}
      min={0}
      className="w-20 rounded border border-blue-400 px-1 py-0.5 text-sm"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setEditing(false);
      }}
    />
  );
}

export default function SourcingPage() {
  const [file, setFile] = useState<File | null>(null);
  const [maxRank, setMaxRank] = useState('');
  // single-product search
  const [searchText, setSearchText] = useState('');
  const [searchCost, setSearchCost] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchInfo, setSearchInfo] = useState<{ query: string; kind: SearchKind } | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<SourcingUploadResponse | null>(null);
  const [status, setStatus] = useState<SourcingJobStatus | null>(null);
  const [rows, setRows] = useState<SourcingRow[] | null>(null);
  const [savingRow, setSavingRow] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!job || status?.status === 'DONE' || status?.status === 'FAILED') return;
    const timer = setInterval(async () => {
      try {
        setStatus(await getSourcingStatus(job.jobId));
      } catch (e) {
        setError((e as Error).message);
        clearInterval(timer);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [job, status?.status]);

  useEffect(() => {
    if (job && status?.status === 'DONE' && !rows) {
      getSourcingResults(job.jobId)
        .then((r) => setRows(r.rows))
        .catch((e) => setError((e as Error).message));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.status]);

  function reset() {
    setFile(null);
    setJob(null);
    setStatus(null);
    setRows(null);
    setError(null);
    setSearchInfo(null);
    setSearchText('');
    setSearchCost('');
    if (inputRef.current) inputRef.current.value = '';
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const query = searchText.trim();
    if (!query) return;
    setError(null);
    setSearching(true);
    try {
      const started = await startSourcingSearch(query, searchCost === '' ? undefined : Number(searchCost), maxRank === '' ? undefined : Number(maxRank));
      // A search replaces whatever sheet was loaded: same results table, same editing, same Excel download.
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      setSearchInfo({ query, kind: started.kind });
      setJob(started);
      setStatus({ status: 'RUNNING', stage: 'Starting', progress: 0, error: null });
      setRows(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  async function handleStart() {
    if (!file) return;
    setError(null);
    setStarting(true);
    try {
      const started = await startSourcing(file, 'UK', maxRank === '' ? undefined : Number(maxRank));
      setSearchInfo(null);
      setJob(started);
      setStatus({ status: 'RUNNING', stage: 'Starting', progress: 0, error: null });
      setRows(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  async function handleEdit(index: number, overrides: { packQty?: number; weightKg?: number; cost?: number }) {
    if (!job) return;
    setSavingRow(index);
    try {
      const updated = await updateSourcingRow(job.jobId, index, overrides);
      setRows((prev) => (prev ? prev.map((r, i) => (i === index ? updated : r)) : prev));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingRow(null);
    }
  }

  const running = !!job && status?.status === 'RUNNING';
  const resultsName = () =>
    searchInfo
      ? `search-${searchInfo.query.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'product'}-sourcing-check.xlsx`
      : `${(file?.name ?? 'supplier-sheet').replace(/\.[^.]+$/, '')}-sourcing-check.xlsx`;
  const kindLabel: Record<SearchKind, string> = { ASIN: 'ASIN', BARCODE: 'barcode', DESCRIPTION: 'description' };

  return (
    <div className="max-w-full">
      <h1 className="text-xl font-semibold mb-1">Sourcing Check</h1>
      <p className="text-sm text-neutral-500 mb-1">
        Upload a supplier price list (.xlsx or .csv) with a <b>barcode</b> and/or <b>description</b> column plus a <b>cost
        price</b> column. You get a BUY / REVIEW / DON&apos;T BUY verdict per line, based on Amazon&apos;s live Buy Box
        price, sales rank, and your own margin rules — and if a Pack, Weight or Cost looks wrong, you can fix it right
        here and everything recalculates.{' '}
        <button onClick={downloadTemplate} className="underline">Download template</button>
      </p>
      <p className="text-sm text-neutral-500 mb-4">
        Margins, postage and other channel rules come from{' '}
        <Link href="/pricing-settings" className="underline">Pricing Settings</Link> — edit them there, not here.
      </p>

      <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3 max-w-2xl">
        <form onSubmit={handleSearch} className="space-y-2">
          <div className="text-sm font-medium text-neutral-700">Look up one product</div>
          <div className="flex gap-2">
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              disabled={running}
              placeholder="Barcode, ASIN, Amazon link or description"
              className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              value={searchCost}
              disabled={running}
              onChange={(e) => setSearchCost(e.target.value)}
              placeholder="Cost £ (optional)"
              className="w-36 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            <button type="submit" disabled={!searchText.trim() || searching || running} className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
              {searching ? 'Searching…' : 'Search'}
            </button>
          </div>
          <p className="text-xs text-neutral-500">
            Add a cost to get your price and a BUY / REVIEW / DON&apos;T BUY verdict. Without one you still see the match, Buy Box, sales rank and
            whether you already sell it. A description search shows up to 5 possible matches so you can pick the right one.
          </p>
        </form>

        <div className="border-t border-neutral-100 pt-3 text-sm text-neutral-600">Or check a whole supplier sheet:</div>
        <div className="flex gap-2 items-center">
          <input ref={inputRef} type="file" accept=".xlsx,.csv" disabled={running} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="flex-1 text-sm" />
          <input
            type="number"
            min={1}
            placeholder="Max rank (optional)"
            value={maxRank}
            disabled={running}
            onChange={(e) => setMaxRank(e.target.value)}
            className="w-40 rounded-md border border-neutral-300 px-3 py-2 text-sm"
          />
          <button onClick={handleStart} disabled={!file || starting || running} className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
            {starting ? 'Uploading…' : 'Run check'}
          </button>
        </div>

        {error && <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>}

        {job && status && (
          <div className="text-sm space-y-2">
            <div className="text-neutral-600">
              {searchInfo ? (
                <>Searching for “{searchInfo.query}” as a {kindLabel[searchInfo.kind]}</>
              ) : (
                <>
                  {job.rows} row{job.rows === 1 ? '' : 's'} · columns used:{' '}
                  {Object.entries(job.detected).map(([k, v]) => `${k} = "${v}"`).join(', ')}
                </>
              )}
              {job.withoutCost > 0 && <> · {searchInfo ? 'no cost given, so market data only (no price or decision)' : `${job.withoutCost} without a usable cost`}</>}
              {job.invalidBarcodes > 0 && <> · {job.invalidBarcodes} invalid barcode(s)</>}
            </div>

            {status.status === 'RUNNING' && (
              <>
                <div className="h-2 rounded bg-neutral-200 overflow-hidden">
                  <div className="h-full bg-neutral-900 transition-all" style={{ width: `${status.progress}%` }} />
                </div>
                <div className="text-neutral-500">{status.stage}… Amazon rate-limits these calls, so bigger lists take a few minutes. Keep this page open.</div>
              </>
            )}

            {status.status === 'DONE' && (
              <div className="flex items-center gap-3">
                <button onClick={() => downloadSourcingResults(job.jobId, resultsName()).catch((e) => setError((e as Error).message))} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">
                  Download Excel
                </button>
                <button onClick={reset} className="underline">New check</button>
              </div>
            )}

            {status.status === 'FAILED' && (
              <div className="flex items-center gap-3">
                <span className="text-red-700">{status.error ?? 'The check failed.'}</span>
                <button onClick={reset} className="underline">Try again</button>
              </div>
            )}
          </div>
        )}
      </div>

      {rows && (
        <div className="mt-6">
          <p className="text-sm text-neutral-500 mb-2">
            Click <b>Pack</b>, <b>Weight</b> or <b>Cost</b> to fix a value — the price, gap, and decision update immediately.
            Edited cells are shown in <span className="italic text-blue-700">blue italics</span>.
          </p>
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="text-sm min-w-full">
              <thead className="bg-neutral-800 text-white">
                <tr>
                  {['Match', 'Buy?', 'Description / Barcode', 'ASIN / Title', 'Listed?', 'Rank', 'Cost', 'Weight (kg)', 'Pack', 'Postage', 'Buy Box', 'Our Price', 'Gap', 'Win?'].map((h) => (
                    <th key={h} className="text-left font-medium px-2 py-2 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={`border-t border-neutral-100 ${savingRow === i ? 'opacity-50' : ''}`}>
                    <td className="px-2 py-1.5">{r.matchSimilarityPct === null ? '—' : `${r.matchSimilarityPct}%`}</td>
                    <td className="px-2 py-1.5"><Badge text={r.buyDecision} className={BUY_CLASS[r.buyDecision]} /></td>
                    <td className="px-2 py-1.5 max-w-xs">
                      <div className="truncate" title={r.input.description}>{r.input.description || '—'}</div>
                      {r.input.barcodeRaw && <div className="text-xs text-neutral-400">{r.input.barcodeRaw}</div>}
                    </td>
                    <td className="px-2 py-1.5 max-w-xs">
                      {r.asin ? (
                        <>
                          <a href={`https://www.amazon.co.uk/dp/${r.asin}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{r.asin}</a>
                          <div className="text-xs text-neutral-500 truncate" title={r.title ?? ''}>{r.title}</div>
                        </>
                      ) : '—'}
                    </td>
                    <td className="px-2 py-1.5">
                      {r.alreadyListed === 'Yes' ? <Badge text="Yes" className="bg-red-100 text-red-800" /> : r.alreadyListed}
                    </td>
                    <td className="px-2 py-1.5">{r.salesRank === null ? '—' : r.salesRank.toLocaleString('en-GB')}</td>
                    <td className="px-2 py-1.5">
                      <EditableCell value={r.input.cost} edited={r.edited.cost} step="0.01" onCommit={(v) => handleEdit(i, { cost: v })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <EditableCell
                        value={r.weightG === null ? null : Math.round(r.weightG) / 1000}
                        edited={r.edited.weight}
                        flagged={r.isDefaultWeight}
                        step="0.001"
                        suffix={r.isDefaultWeight && !r.edited.weight ? ' (default)' : ''}
                        onCommit={(v) => handleEdit(i, { weightKg: v })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <EditableCell value={r.packQty} edited={r.edited.pack} onCommit={(v) => handleEdit(i, { packQty: v })} />
                    </td>
                    <td className="px-2 py-1.5">{r.postageCost === null ? '—' : r.postageCost.toFixed(2)}</td>
                    <td className="px-2 py-1.5">{r.buyBoxPrice === null ? '—' : r.buyBoxPrice.toFixed(2)}</td>
                    <td className="px-2 py-1.5 font-medium">{r.ourPrice === null ? '—' : r.ourPrice.toFixed(2)}</td>
                    <td className="px-2 py-1.5">{r.gapVsBuyBox === null ? '—' : r.gapVsBuyBox.toFixed(2)}</td>
                    <td className="px-2 py-1.5">{r.win && <Badge text={r.win} className={WIN_CLASS[r.win]} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.some((r) => r.checkBeforeBuying.length > 0) && (
            <details className="mt-2 text-sm text-neutral-500">
              <summary className="cursor-pointer">Notes (click to expand)</summary>
              <ul className="mt-1 space-y-1">
                {rows.map((r, i) => r.checkBeforeBuying.length > 0 && (
                  <li key={i}><b>Row {r.input.description || r.input.barcodeRaw || i + 1}:</b> {r.checkBeforeBuying.join(' · ')}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}