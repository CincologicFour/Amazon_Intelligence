'use client';

import { useEffect, useState } from 'react';
import { OfferRow, getOffersAnalytics } from '../../../lib/api-client';

export default function OffersAnalyticsPage() {
  const [offers, setOffers] = useState<OfferRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getOffersAnalytics(100).then(setOffers).catch((e) => setError(e.message));
  }, []);

  return (
    <div className="max-w-full">
      <h1 className="text-xl font-semibold mb-1">Offers</h1>
      <p className="text-sm text-neutral-500 mb-4">
        Every offer seen across ASINs you've checked (via ASIN Analyzer's Offers tab), newest first. Check an ASIN's offers there to add more to this list.
      </p>

      {error && <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>}
      {!offers && !error && <div className="text-sm text-neutral-500">Loading…</div>}
      {offers && offers.length === 0 && (
        <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500">
          No offers recorded yet — check an ASIN's offers in ASIN Analyzer and they'll show up here.
        </div>
      )}

      {offers && offers.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="text-sm min-w-full">
            <thead className="bg-neutral-800 text-white">
              <tr>
                {['ASIN / Title', 'Seller', 'Price', 'Total', 'Condition', 'FBA', 'Buy Box', 'Last seen'].map((h) => (
                  <th key={h} className="text-left font-medium px-3 py-2 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {offers.map((o) => (
                <tr key={o.id} className="border-t border-neutral-100">
                  <td className="px-3 py-2 max-w-xs">
                    {o.asin ? (
                      <a href={`https://www.amazon.co.uk/dp/${o.asin}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{o.asin}</a>
                    ) : '—'}
                    {o.productTitle && <div className="text-xs text-neutral-500 truncate">{o.productTitle}</div>}
                  </td>
                  <td className="px-3 py-2">{o.isAmazon ? 'Amazon' : o.sellerName ?? 'Unknown'}</td>
                  <td className="px-3 py-2">{o.price === null ? '—' : o.price.toFixed(2)}</td>
                  <td className="px-3 py-2">{o.totalPrice === null ? '—' : o.totalPrice.toFixed(2)}</td>
                  <td className="px-3 py-2">{o.condition ?? '—'}</td>
                  <td className="px-3 py-2">{o.isFba ? 'Yes' : 'No'}</td>
                  <td className="px-3 py-2">{o.buyBox ? <span className="text-green-700 font-medium">Yes</span> : 'No'}</td>
                  <td className="px-3 py-2 text-neutral-500">{o.lastSeen ? new Date(o.lastSeen).toLocaleDateString('en-GB') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}