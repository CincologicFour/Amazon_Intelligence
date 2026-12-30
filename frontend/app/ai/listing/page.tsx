'use client';

import { useEffect, useState } from 'react';
import { AiHistoryEntry, getAiHistory } from '../../../lib/api-client';

const TYPE_LABELS: Record<string, string> = {
  PRODUCT_ANALYSIS: 'Product Analysis',
  LISTING_OPTIMIZATION: 'Listing Optimizer',
  IMAGE_ANALYSIS: 'Image Analyzer',
  APLUS_CONTENT: 'A+ Content',
};

export default function AiAnalysisHistoryPage() {
  const [entries, setEntries] = useState<AiHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAiHistory(50).then(setEntries).catch((e) => setError(e.message));
  }, []);

  return (
    <div className="max-w-3xl">
      <h1 className="text-xl font-semibold mb-1">AI Analysis History</h1>
      <p className="text-sm text-neutral-500 mb-4">
        Every AI call you've made — Product Analysis, Listing Optimizer, Image Analyzer, A+ Content — in one place, so you can review past results without spending another AI credit re-running them.
      </p>

      {error && <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>}
      {!entries && !error && <div className="text-sm text-neutral-500">Loading…</div>}
      {entries && entries.length === 0 && (
        <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500">
          Nothing here yet — run an AI Product Analysis, Listing Optimizer, Image Analyzer, or A+ Content request and it'll show up here.
        </div>
      )}

      {entries && entries.length > 0 && (
        <div className="rounded-lg border border-neutral-200 bg-white divide-y divide-neutral-100">
          {entries.map((e) => (
            <div key={e.id} className="px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-neutral-500">{TYPE_LABELS[e.analysisType] ?? e.analysisType}</span>
                <span className="text-xs text-neutral-400">{new Date(e.createdAt).toLocaleString('en-GB')}</span>
              </div>
              {e.asin && (
                <div className="text-sm text-neutral-700 mt-1">
                  <a href={`https://www.amazon.co.uk/dp/${e.asin}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{e.asin}</a>
                  {e.productTitle && <span className="text-neutral-500"> — {e.productTitle}</span>}
                </div>
              )}
              {e.summary && <div className="text-sm text-neutral-600 mt-1">{e.summary}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}