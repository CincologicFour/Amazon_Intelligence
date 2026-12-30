'use client';

import { useEffect, useRef, useState } from 'react';
import { BulkJobStatus, BulkUploadResponse, downloadBulkResults, getBulkStatus, startBulkLookup } from '../../lib/api-client';

const MARKETPLACES = [{ id: 'UK', label: 'Amazon UK' }];
const MAX_ASINS = 1000; // keep in sync with BULK_MAX_ASINS in the backend

function downloadTemplate() {
  const blob = new Blob(['ASIN\nB0GGT5PBKK\nB07XJ8C8F5\n'], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'asin-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export default function BulkLookupPage() {
  const [file, setFile] = useState<File | null>(null);
  const [marketplace, setMarketplace] = useState('UK');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<BulkUploadResponse | null>(null);
  const [status, setStatus] = useState<BulkJobStatus | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Poll the job every 2s until it finishes.
  useEffect(() => {
    if (!job || status?.status === 'DONE' || status?.status === 'FAILED') return;
    const timer = setInterval(async () => {
      try {
        setStatus(await getBulkStatus(job.jobId));
      } catch (e) {
        setError((e as Error).message);
        clearInterval(timer);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [job, status?.status]);

  // Auto-download once when the job completes.
  useEffect(() => {
    if (job && status?.status === 'DONE' && !downloaded) {
      setDownloaded(true);
      downloadBulkResults(job.jobId, resultsName(file)).catch((e) => setError((e as Error).message));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.status]);

  function resultsName(f: File | null) {
    const base = (f?.name ?? 'asins').replace(/\.[^.]+$/, '');
    return `${base}-results.xlsx`;
  }

  function reset() {
    setFile(null);
    setJob(null);
    setStatus(null);
    setError(null);
    setDownloaded(false);
    if (inputRef.current) inputRef.current.value = '';
  }

  async function handleStart() {
    if (!file) return;
    setError(null);
    setStarting(true);
    try {
      const started = await startBulkLookup(file, marketplace);
      setJob(started);
      setStatus({ status: 'RUNNING', processed: started.total - started.valid, total: started.total, error: null });
      setDownloaded(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  const running = !!job && status?.status === 'RUNNING';
  const pct = status && status.total > 0 ? Math.min(100, Math.round((status.processed / status.total) * 100)) : 0;

  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold mb-1">Bulk ASIN Lookup</h1>
      <p className="text-sm text-neutral-500 mb-4">
        Upload an Excel (.xlsx) or CSV file of ASINs — put them in a column headed <b>ASIN</b> (or the first column). Up to{' '}
        {MAX_ASINS} per upload. You&apos;ll get the results back as an Excel file.{' '}
        <button onClick={downloadTemplate} className="underline">
          Download template
        </button>
      </p>

      <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3">
        <div className="flex gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.csv"
            disabled={running}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="flex-1 text-sm"
          />
          <select
            value={marketplace}
            disabled={running}
            onChange={(e) => setMarketplace(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
          >
            {MARKETPLACES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <button
            onClick={handleStart}
            disabled={!file || starting || running}
            className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
          >
            {starting ? 'Uploading…' : 'Run lookup'}
          </button>
        </div>

        {error && <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>}

        {job && status && (
          <div className="text-sm space-y-2">
            <div className="text-neutral-600">
              {job.valid} valid ASIN{job.valid === 1 ? '' : 's'}
              {job.invalid > 0 && <> · {job.invalid} invalid (will be marked in the results)</>}
              {job.duplicatesSkipped > 0 && <> · {job.duplicatesSkipped} duplicate{job.duplicatesSkipped === 1 ? '' : 's'} skipped</>}
            </div>

            {status.status === 'RUNNING' && (
              <>
                <div className="h-2 rounded bg-neutral-200 overflow-hidden">
                  <div className="h-full bg-neutral-900 transition-all" style={{ width: `${pct}%` }} />
                </div>
                <div className="text-neutral-500">
                  Processing {status.processed} of {status.total}… Amazon rate-limits pricing calls, so large files can take a few
                  minutes. Keep this page open.
                </div>
              </>
            )}

            {status.status === 'DONE' && (
              <div className="flex items-center gap-3">
                <span className="text-green-700">Done — your results file should have downloaded.</span>
                <button
                  onClick={() => downloadBulkResults(job.jobId, resultsName(file)).catch((e) => setError((e as Error).message))}
                  className="underline"
                >
                  Download again
                </button>
                <button onClick={reset} className="underline">
                  New upload
                </button>
              </div>
            )}

            {status.status === 'FAILED' && (
              <div className="flex items-center gap-3">
                <span className="text-red-700">{status.error ?? 'The lookup failed.'}</span>
                <button onClick={reset} className="underline">
                  Try again
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
