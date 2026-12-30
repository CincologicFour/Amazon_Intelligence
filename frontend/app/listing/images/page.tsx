'use client';

import { useState } from 'react';
import { analyzeImages, getProduct, ImageAnalysisResponse } from '../../../lib/api-client';

export default function ImageAnalyzerPage() {
  const [asin, setAsin] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>(['']);
  const [productTitle, setProductTitle] = useState('');
  const [prefilling, setPrefilling] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImageAnalysisResponse | null>(null);

  async function handlePrefill() {
    if (!asin.trim()) return;
    setPrefilling(true);
    setError(null);
    try {
      const product = await getProduct(asin.trim().toUpperCase(), 'UK');
      setProductTitle(product.title ?? '');
      const photos = product.raw_provider_data?.product_photos as string[] | undefined;
      const urls = Array.isArray(photos) && photos.length > 0 ? photos.slice(0, 8) : [product.image_url].filter(Boolean) as string[];
      if (urls.length > 0) {
        setImageUrls(urls);
      } else {
        setError('No image URLs found for this ASIN.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPrefilling(false);
    }
  }

  function updateUrl(i: number, value: string) {
    setImageUrls((prev) => prev.map((u, idx) => (idx === i ? value : u)));
  }

  async function handleAnalyze() {
    const urls = imageUrls.map((u) => u.trim()).filter(Boolean);
    if (urls.length === 0) return;
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const response = await analyzeImages(urls, { productTitle: productTitle || undefined });
      setResult(response);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const validUrls = imageUrls.map((u) => u.trim()).filter(Boolean);

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Image Analyzer</h1>
      <p className="text-sm text-neutral-500 mb-6">
        Uses Mistral&apos;s vision model to review your main and secondary images against Amazon
        best practices. Image 1 is treated as the main image. This doesn&apos;t guarantee Amazon
        policy approval — it&apos;s quality feedback only.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="flex gap-2 mb-4">
            <input
              value={asin}
              onChange={(e) => setAsin(e.target.value)}
              placeholder="ASIN (optional — pulls existing photos)"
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

          <label className="text-xs text-neutral-500">Image URLs (image 1 = main)</label>
          {imageUrls.map((url, i) => (
            <div key={i} className="flex gap-2 mb-2 mt-1">
              <input
                value={url}
                onChange={(e) => updateUrl(i, e.target.value)}
                placeholder={i === 0 ? 'Main image URL' : `Secondary image ${i} URL`}
                className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
              {url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt="" className="w-10 h-10 object-contain border border-neutral-200 rounded" />
              )}
            </div>
          ))}
          <button
            onClick={() => setImageUrls((prev) => [...prev, ''])}
            disabled={imageUrls.length >= 8}
            className="text-xs text-neutral-500 underline mb-4 disabled:opacity-50"
          >
            + Add image URL (max 8)
          </button>

          <button
            onClick={handleAnalyze}
            disabled={loading || validUrls.length === 0}
            className="w-full rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
          >
            {loading ? 'Analyzing images…' : 'Analyze Images'}
          </button>

          {error && (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>
          )}
        </div>

        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="font-medium text-sm">Analysis</div>
            {result && (
              <div className="text-2xl font-semibold">
                {result.overall_score}
                <span className="text-sm text-neutral-400">/100</span>
              </div>
            )}
          </div>

          {!result && <div className="text-sm text-neutral-400">Results will appear here.</div>}

          {result && (
            <div className="space-y-4">
              {result.images.map((img, i) => (
                <div key={i} className="rounded-md border border-neutral-200 p-3">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm font-medium">
                      {i === 0 ? 'Main Image' : `Secondary Image ${i}`}
                    </div>
                    <div className="text-sm font-semibold">{img.image_score}/100</div>
                  </div>
                  {img.problems.length > 0 && (
                    <div className="mb-2">
                      <div className="text-xs font-medium text-red-700 mb-1">Problems</div>
                      <ul className="text-sm list-disc list-inside space-y-0.5 text-red-700">
                        {img.problems.map((p, j) => (
                          <li key={j}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {img.recommendations.length > 0 && (
                    <div>
                      <div className="text-xs font-medium text-neutral-500 mb-1">Recommendations</div>
                      <ul className="text-sm list-disc list-inside space-y-0.5">
                        {img.recommendations.map((r, j) => (
                          <li key={j}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
