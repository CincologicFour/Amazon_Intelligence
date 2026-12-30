
'use client';

import { useEffect, useState } from 'react';
import { SellerRow, getSellersAnalytics } from '../../../lib/api-client';

// Manual Seller ID to Seller Name Mapping
const SELLER_NAME_MAP: Record<string, string> = {
  'AM6QF58KGUUM9': 'VitaPoint',
  'AH0LDZZNL3D5S': 'Cossey',
  'A2Q22AGWSK9CE7': 'Susan and Co',
  'ATWA7YC9FNZG': 'Day-to-day Essentialz',
  'A1EK17EH40QFZ1': 'Beauty Logistics Limited',
  'A2GERHX1PDHOQF': 'KrystalDirect',
  'A24VQX7LPBJ2BC': 'London Food Hall',
};

export default function SellersAnalyticsPage() {
  const [sellers, setSellers] = useState<SellerRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSellersAnalytics(100)
      .then(setSellers)
      .catch((e) => setError(e.message));
  }, []);

  return (
    <div className="max-w-full">
      <h1 className="text-xl font-semibold mb-1">Sellers</h1>

      <p className="text-sm text-neutral-500 mb-4">
        Every seller seen across the offers you've checked, with how many of
        their offers you've encountered.
      </p>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">
          {error}
        </div>
      )}

      {!sellers && !error && (
        <div className="text-sm text-neutral-500">Loading…</div>
      )}

      {sellers && sellers.length === 0 && (
        <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-500">
          No sellers recorded yet — check an ASIN's offers in ASIN Analyzer
          and they'll show up here.
        </div>
      )}

      {sellers && sellers.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="text-sm min-w-full">
            <thead className="bg-neutral-800 text-white">
              <tr>
                {[
                  'Seller',
                  'Seller ID',
                  'Country',
                  'Rating',
                  'Offers seen',
                  'Last seen',
                ].map((h) => (
                  <th
                    key={h}
                    className="text-left font-medium px-3 py-2 whitespace-nowrap"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {sellers.map((s) => {
                const sellerName = s.isAmazon
                  ? 'Amazon'
                  : SELLER_NAME_MAP[s.sellerId] ??
                    s.sellerName ??
                    'Unknown';

                return (
                  <tr key={s.id} className="border-t border-neutral-100">
                    {/* Seller Name */}
                    <td className="px-3 py-2">
                      <span
                        className={
                          s.sellerId === 'AM6QF58KGUUM9'
                            ? 'text-red-600 font-semibold'
                            : ''
                        }
                      >
                        {sellerName}
                      </span>
                    </td>

                    {/* Seller ID */}
                    <td className="px-3 py-2">
                      {s.isAmazon ? (
                        '—'
                      ) : (
                        <a
                          href={`https://www.amazon.co.uk/sp?seller=${s.sellerId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-blue-600 hover:underline"
                        >
                          {s.sellerId}
                        </a>
                      )}
                    </td>

                    {/* Country */}
                    <td className="px-3 py-2">
                      {s.country ?? '—'}
                    </td>

                    {/* Rating */}
                    <td className="px-3 py-2">
                      {s.rating === null
                        ? '—'
                        : `${s.rating} (${s.ratingCount ?? 0})`}
                    </td>

                    {/* Offers Seen */}
                    <td className="px-3 py-2">
                      {s.offerCount}
                    </td>

                    {/* Last Seen */}
                    <td className="px-3 py-2 text-neutral-500">
                      {s.lastSeen
                        ? new Date(s.lastSeen).toLocaleDateString('en-GB')
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
