'use client';

import { useState } from 'react';
import { keywordResearch, ExtractedKeyword } from '../../../lib/api-client';

const RELEVANCE_STYLES: Record<string, string> = {
  High: 'bg-green-50 text-green-700 border-green-200',
  Medium: 'bg-amber-50 text-amber-700 border-amber-200',
  Low: 'bg-neutral-50 text-neutral-500 border-neutral-200',
};

export default function KeywordResearchPage() {
  const [title, setTitle] = useState('');
  const [bullets, setBullets] = useState<string[]>(['', '', '']);
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keywords, setKeywords] = useState<ExtractedKeyword[] | null>(null);

  function updateBullet(i: number, value: string) {
    setBullets((prev) => prev.map((b, idx) => (idx === i ? value : b)));
  }

  async function handleAnalyze() {
    setError(null);
    setKeywords(null);
    setLoading(true);
    try {
      const result = await keywordResearch({ title, bullets: bullets.filter((b) => b.trim()), description });
      setKeywords(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const hasContent = title.trim() || bullets.some((b) => b.trim()) || description.trim();

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Keyword Research</h1>
      <p className="text-sm text-neutral-500 mb-6">
        Extracts candidate keywords from your listing text by frequency and placement. This is
        deterministic — no AI call, and no real Amazon search volume data (that requires a paid
        provider). Relevance shown here is an estimate based on repetition and position, not real
        search demand.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <label className="text-xs text-neutral-500">Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mb-3 mt-1"
          />

          <label className="text-xs text-neutral-500">Bullet points</label>
          {bullets.map((b, i) => (
            <input
              key={i}
              value={b}
              onChange={(e) => updateBullet(i, e.target.value)}
              placeholder={`Bullet ${i + 1}`}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mb-2 mt-1"
            />
          ))}
          <button onClick={() => setBullets((prev) => [...prev, ''])} className="text-xs text-neutral-500 underline mb-3">
            + Add bullet
          </button>

          <label className="text-xs text-neutral-500 block">Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={5}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
          />

          <button
            onClick={handleAnalyze}
            disabled={loading || !hasContent}
            className="mt-4 w-full rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
          >
            {loading ? 'Extracting…' : 'Extract Keywords'}
          </button>

          {error && (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>
          )}
        </div>

        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">Extracted Keywords</div>
          {!keywords && <div className="text-sm text-neutral-400">Results will appear here.</div>}
          {keywords && keywords.length === 0 && (
            <div className="text-sm text-neutral-400">No keywords extracted — try adding more text.</div>
          )}
          {keywords && keywords.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-neutral-400 text-xs">
                    <th className="pb-2 pr-4">Keyword</th>
                    <th className="pb-2 pr-4">Frequency</th>
                    <th className="pb-2 pr-4">Locations</th>
                    <th className="pb-2 pr-4">Est. Relevance</th>
                  </tr>
                </thead>
                <tbody>
                  {keywords.map((k) => (
                    <tr key={k.keyword} className="border-t border-neutral-100">
                      <td className="py-2 pr-4 font-medium">{k.keyword}</td>
                      <td className="py-2 pr-4">{k.frequency}</td>
                      <td className="py-2 pr-4">{k.locations.join(', ')}</td>
                      <td className="py-2 pr-4">
                        <span className={`rounded-full border px-2 py-0.5 text-xs ${RELEVANCE_STYLES[k.estimatedRelevance]}`}>
                          {k.estimatedRelevance}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
