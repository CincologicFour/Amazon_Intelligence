'use client';

import { useState } from 'react';
import { generateAplusContent, AplusContentResponse } from '../../../lib/api-client';

export default function AplusAssistantPage() {
  const [brand, setBrand] = useState('');
  const [title, setTitle] = useState('');
  const [bullets, setBullets] = useState('');
  const [description, setDescription] = useState('');
  const [brandInfo, setBrandInfo] = useState('');
  const [competitorNames, setCompetitorNames] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AplusContentResponse | null>(null);

  async function handleGenerate() {
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const response = await generateAplusContent({
        brand: brand || undefined,
        currentListing: {
          title,
          bullets: bullets.split('\n').filter((b) => b.trim()),
          description,
        },
        brandInfo: brandInfo || undefined,
        competitorProductNames: competitorNames
          .split('\n')
          .map((c) => c.trim())
          .filter(Boolean),
      });
      setResult(response);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const canSubmit = title.trim() || brandInfo.trim() || bullets.trim() || description.trim();

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">A+ Content Assistant</h1>
      <p className="text-sm text-neutral-500 mb-6">
        Plans A+ Content modules — headlines, body copy, and image recommendations (text
        descriptions only, no images are generated). It only uses the brand info and facts you
        provide here; it won&apos;t invent company history or certifications.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3">
          <div>
            <label className="text-xs text-neutral-500">Brand name (optional)</label>
            <input
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
            />
          </div>
          <div>
            <label className="text-xs text-neutral-500">Current title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
            />
          </div>
          <div>
            <label className="text-xs text-neutral-500">Bullets (one per line)</label>
            <textarea
              value={bullets}
              onChange={(e) => setBullets(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
            />
          </div>
          <div>
            <label className="text-xs text-neutral-500">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
            />
          </div>
          <div>
            <label className="text-xs text-neutral-500">
              Brand story facts (optional — founding year, mission, materials sourcing, etc. Only
              what you provide here will be used.)
            </label>
            <textarea
              value={brandInfo}
              onChange={(e) => setBrandInfo(e.target.value)}
              rows={3}
              placeholder="e.g. Founded in 2015 in Leeds. We make all our kettles from recycled stainless steel."
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
            />
          </div>
          <div>
            <label className="text-xs text-neutral-500">
              Competitor product names for comparison table (optional, one per line)
            </label>
            <textarea
              value={competitorNames}
              onChange={(e) => setCompetitorNames(e.target.value)}
              rows={2}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm mt-1"
            />
          </div>

          <button
            onClick={handleGenerate}
            disabled={loading || !canSubmit}
            className="w-full rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
          >
            {loading ? 'Planning A+ Content…' : 'Generate A+ Content Plan'}
          </button>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>
          )}
        </div>

        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">Content Plan</div>
          {!result && <div className="text-sm text-neutral-400">Results will appear here.</div>}

          {result && (
            <div className="space-y-4">
              <p className="text-sm">{result.overview}</p>

              {result.brand_story && (
                <div className="rounded-md border border-neutral-200 p-3">
                  <div className="text-xs font-medium text-neutral-500 mb-1">Brand Story</div>
                  <div className="text-sm font-medium">{result.brand_story.headline}</div>
                  <p className="text-sm mt-1">{result.brand_story.body}</p>
                </div>
              )}

              {result.modules.map((m, i) => (
                <div key={i} className="rounded-md border border-neutral-200 p-3">
                  <div className="text-xs text-neutral-400 mb-1">{m.module_type}</div>
                  <div className="text-sm font-medium">{m.headline}</div>
                  <p className="text-sm mt-1">{m.body}</p>
                  <div className="text-xs text-neutral-500 mt-2 italic">📷 {m.image_recommendation}</div>
                </div>
              ))}

              {result.comparison_table && (
                <div className="rounded-md border border-neutral-200 p-3 overflow-x-auto">
                  <div className="text-xs font-medium text-neutral-500 mb-2">Comparison Table</div>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-neutral-400 text-xs">
                        {result.comparison_table.headers.map((h, i) => (
                          <th key={i} className="pb-1 pr-3">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.comparison_table.rows.map((row, i) => (
                        <tr key={i} className="border-t border-neutral-100">
                          <td className="py-1 pr-3 font-medium">{row.label}</td>
                          {row.values.map((v, j) => (
                            <td key={j} className="py-1 pr-3">{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {result.compliance_warnings.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-amber-700 mb-1">Potential Compliance Issues</div>
                  <ul className="text-sm list-disc list-inside space-y-0.5 text-amber-700">
                    {result.compliance_warnings.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
