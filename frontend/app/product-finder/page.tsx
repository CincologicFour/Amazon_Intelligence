'use client';

import { useState } from 'react';
import Link from 'next/link';
import { searchProducts, Product } from '../../lib/api-client';

export default function ProductFinderPage() {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Product[] | null>(null);

  async function handleSearch() {
    if (!query.trim()) return;
    setError(null);
    setResults(null);
    setLoading(true);
    try {
      const data = await searchProducts(query.trim());
      setResults(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">Product Finder</h1>
      <p className="text-sm text-neutral-500 mb-4">
        Free-form search — advanced filters (BSR range, review count, seller count) come once
        historical data is connected. For now this returns current-snapshot matches only.
      </p>

      <div className="flex gap-2 mb-6">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
          placeholder="e.g. curly hair shampoo"
          className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          onClick={handleSearch}
          disabled={loading || !query.trim()}
          className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
        >
          {loading ? 'Searching…' : 'Search'}
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3 mb-4">
          {error}
        </div>
      )}

      {results && results.length === 0 && (
        <div className="text-sm text-neutral-400">No results for &ldquo;{query}&rdquo;.</div>
      )}

      {results && results.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {results.map((p) => (
            <Link
              key={p.asin}
              href={`/asin-analyzer?asin=${p.asin}`}
              className="rounded-lg border border-neutral-200 bg-white p-4 flex gap-3 hover:border-neutral-300"
            >
              {p.image_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image_url} alt={p.title ?? ''} className="w-16 h-16 object-contain shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-sm font-medium line-clamp-2">{p.title ?? 'Untitled'}</div>
                <div className="text-xs text-neutral-500 mt-1">{p.asin}</div>
                <div className="text-xs mt-1 flex gap-3">
                  <span>{p.current_price != null ? `${p.currency} ${p.current_price}` : 'Data unavailable'}</span>
                  {p.rating != null && <span>★ {p.rating}</span>}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
