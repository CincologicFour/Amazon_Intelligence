'use client';

import { useState } from 'react';
import { analyzeListing, getProduct, ListingAnalysis } from '../../../lib/api-client';

const PRIORITY_STYLES: Record<string, string> = {
  HIGH: 'bg-red-50 text-red-700 border-red-200',
  MEDIUM: 'bg-amber-50 text-amber-700 border-amber-200',
  LOW: 'bg-neutral-50 text-neutral-600 border-neutral-200',
};

export default function ListingOptimizerPage() {
  const [asin, setAsin] = useState('');
  const [title, setTitle] = useState('');
  const [bullets, setBullets] = useState<string[]>(['', '', '']);
  const [description, setDescription] = useState('');
  const [prefilling, setPrefilling] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ListingAnalysis | null>(null);

  async function handlePrefill() {
    if (!asin.trim()) return;
    setPrefilling(true);
    setError(null);
    try {
      const product = await getProduct(asin.trim().toUpperCase(), 'UK');
      setTitle(product.title ?? '');

      const aboutProduct = product.raw_provider_data?.about_product;
      if (Array.isArray(aboutProduct) && aboutProduct.length > 0) {
        setBullets(aboutProduct.length >= 3 ? aboutProduct : [...aboutProduct, '', '', ''].slice(0, 3));
      }

      const productDescription = product.raw_provider_data?.product_description;
      if (typeof productDescription === 'string' && productDescription.trim()) {
        setDescription(productDescription);
      }

      if ((!aboutProduct || aboutProduct.length === 0) && !productDescription) {
        setError(
          'This ASIN has a title but no bullets/description in the provider data — paste them in manually below.',
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPrefilling(false);
    }
  }

  function updateBullet(i: number, value: string) {
    setBullets((prev) => prev.map((b, idx) => (idx === i ? value : b)));
  }

  async function handleAnalyze() {
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const response = await analyzeListing({
        asin: asin.trim() || undefined,
        title,
        bullets: bullets.filter((b) => b.trim()),
        description,
      });
      setResult(response);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const hasContent = title.trim() || bullets.some((b) => b.trim()) || description.trim();

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Listing Optimizer</h1>
      <p className="text-sm text-neutral-500 mb-6">
        Paste your current listing below. The AI only works from what you provide here — it
        won&apos;t invent product facts, certifications, or claims.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* LEFT: current listing input */}
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">Current Listing</div>

          <div className="flex gap-2 mb-4">
            <input
              value={asin}
              onChange={(e) => setAsin(e.target.value)}
              placeholder="ASIN (optional — pre-fills title, bullets, description)"
              className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            <button
              onClick={handlePrefill}
              disabled={prefilling || !asin.trim()}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50"
            >
              {prefilling ? 'Loading…' : 'Pre-fill'}
            </button>
          </div>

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
          <button
            onClick={() => setBullets((prev) => [...prev, ''])}
            className="text-xs text-neutral-500 underline mb-3"
          >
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
            {loading ? 'Analyzing…' : 'Analyze & Optimize'}
          </button>

          {error && (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">
              {error}
            </div>
          )}
        </div>

        {/* RIGHT: AI results */}
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">AI Analysis</div>

          {!result && (
            <div className="text-sm text-neutral-400">
              Results will appear here after you analyze a listing.
            </div>
          )}

          {result && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-sm text-neutral-500">Listing Score</div>
                <div className="text-2xl font-semibold">
                  {result.score}
                  <span className="text-sm text-neutral-400">/100</span>
                </div>
              </div>
              <p className="text-sm">{result.summary}</p>

              {result.strengths.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-1">Strengths</div>
                  <ul className="text-sm list-disc list-inside space-y-0.5">
                    {result.strengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.weaknesses.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-1">Weaknesses</div>
                  <ul className="text-sm list-disc list-inside space-y-0.5">
                    {result.weaknesses.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.recommendations.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-2">Recommendations</div>
                  <div className="space-y-2">
                    {result.recommendations.map((r, i) => (
                      <div key={i} className={`rounded-md border p-2 text-sm ${PRIORITY_STYLES[r.priority]}`}>
                        <div className="font-medium">
                          [{r.priority}] {r.issue}
                        </div>
                        <div className="text-xs mt-1">{r.suggested_action}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.optimized_content?.title && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-1">Optimized Title</div>
                  <div className="text-sm bg-green-50 border border-green-200 rounded-md p-2">
                    {result.optimized_content.title}
                  </div>
                </div>
              )}

              {result.optimized_content?.bullets && result.optimized_content.bullets.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-1">Optimized Bullets</div>
                  <ul className="text-sm bg-green-50 border border-green-200 rounded-md p-2 list-disc list-inside space-y-1">
                    {result.optimized_content.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.optimized_content?.description && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-1">Optimized Description</div>
                  <div className="text-sm bg-green-50 border border-green-200 rounded-md p-2 whitespace-pre-wrap">
                    {result.optimized_content.description}
                  </div>
                </div>
              )}

              {result.optimized_content?.backend_keywords && result.optimized_content.backend_keywords.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-neutral-500 mb-1">Backend Search Terms</div>
                  <div className="text-sm bg-green-50 border border-green-200 rounded-md p-2">
                    {result.optimized_content.backend_keywords.join(', ')}
                  </div>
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

              {result.unsupported_claims.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-red-700 mb-1">Unsupported Claims Found</div>
                  <ul className="text-sm list-disc list-inside space-y-0.5 text-red-700">
                    {result.unsupported_claims.map((c, i) => (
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
