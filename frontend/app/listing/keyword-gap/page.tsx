'use client';

import { useState } from 'react';
import { keywordGap, KeywordGapRow } from '../../../lib/api-client';

const PRIORITY_STYLES: Record<string, string> = {
  HIGH: 'bg-red-50 text-red-700 border-red-200',
  MEDIUM: 'bg-amber-50 text-amber-700 border-amber-200',
  LOW: 'bg-neutral-50 text-neutral-500 border-neutral-200',
};

export default function KeywordGapPage() {
  const [yourTitle, setYourTitle] = useState('');
  const [yourBullets, setYourBullets] = useState('');
  const [yourDescription, setYourDescription] = useState('');
  const [competitorAsin, setCompetitorAsin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<KeywordGapRow[] | null>(null);

  async function handleCompare() {
    setError(null);
    setRows(null);
    setLoading(true);
    try {
      const result = await keywordGap(
        {
          title: yourTitle,
          bullets: yourBullets.split('\n').filter((b) => b.trim()),
          description: yourDescription,
        },
        { competitorAsin: competitorAsin.trim().toUpperCase() },
      );
      setRows(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const gapCount = rows?.filter((r) => !r.inYourListing && r.inCompetitorListing).length ?? 0;
  const canSubmit = yourTitle.trim() && competitorAsin.trim();

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Keyword Gap Analysis</h1>
      <p className="text-sm text-neutral-500 mb-6">
        Compares keywords in your listing against a competitor ASIN. Deterministic text
        comparison — no AI call. The competitor&apos;s bullets/description come from whatever the
        data provider returns for that ASIN, which isn&apos;t always complete.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">Your Listing</div>
          <label className="text-xs text-neutral-500">Title</label>
          <input
            value={yourTitle}
            onChange={(e) => setYourTitle(e.target.value)}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mb-3 mt-1"
          />
          <label className="text-xs text-neutral-500">Bullets (one per line)</label>
          <textarea
            value={yourBullets}
            onChange={(e) => setYourBullets(e.target.value)}
            rows={4}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mb-3 mt-1"
          />
          <label className="text-xs text-neutral-500">Description</label>
          <textarea
            value={yourDescription}
            onChange={(e) => setYourDescription(e.target.value)}
            rows={3}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
          />
        </div>

        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">Competitor</div>
          <label className="text-xs text-neutral-500">Competitor ASIN</label>
          <input
            value={competitorAsin}
            onChange={(e) => setCompetitorAsin(e.target.value)}
            placeholder="e.g. B0GGT5PBKK"
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
          />
          <p className="text-xs text-neutral-400 mt-2">
            We&apos;ll pull their title, bullets, and description directly — you don&apos;t need to paste
            their listing text yourself.
          </p>
        </div>
      </div>

      <button
        onClick={handleCompare}
        disabled={loading || !canSubmit}
        className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50 mb-6"
      >
        {loading ? 'Comparing…' : 'Compare Keywords'}
      </button>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3 mb-4">{error}</div>
      )}

      {rows && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">
            Keyword Gap Matrix {gapCount > 0 && <span className="text-neutral-400 font-normal">({gapCount} gaps found)</span>}
          </div>
          {rows.length === 0 ? (
            <div className="text-sm text-neutral-400">No keywords extracted from either listing.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-neutral-400 text-xs">
                    <th className="pb-2 pr-4">Keyword</th>
                    <th className="pb-2 pr-4">You</th>
                    <th className="pb-2 pr-4">Competitor</th>
                    <th className="pb-2 pr-4">Priority</th>
                    <th className="pb-2 pr-4">Recommended Location</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.keyword} className="border-t border-neutral-100">
                      <td className="py-2 pr-4 font-medium">{r.keyword}</td>
                      <td className="py-2 pr-4">{r.inYourListing ? '✓' : '—'}</td>
                      <td className="py-2 pr-4">{r.inCompetitorListing ? '✓' : '—'}</td>
                      <td className="py-2 pr-4">
                        <span className={`rounded-full border px-2 py-0.5 text-xs ${PRIORITY_STYLES[r.priority]}`}>
                          {r.priority}
                        </span>
                      </td>
                      <td className="py-2 pr-4 text-neutral-500">{r.recommendedLocation ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
