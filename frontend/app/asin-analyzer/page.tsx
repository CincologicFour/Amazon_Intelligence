'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getProduct, getOffers, getOpportunityScore, Product, Offer, OpportunityScore } from '../../lib/api-client';

const MARKETPLACES = [{ id: 'UK', label: 'Amazon UK', active: true }];

const SELLER_NAME_MAP: Record<string, string> = {
  'AM6QF58KGUUM9': 'VitaPoint',
  'AH0LDZZNL3D5S': 'Cossey',
  'A2Q22AGWSK9CE7': 'Susan and Co',
  'ATWA7YC9FNZG': 'Day-to-day Essentialz',
  'A1EK17EH40QFZ1': 'Beauty Logistics Limited',
  'A2GERHX1PDHOQF':'KrystalDirect',
  'A24VQX7LPBJ2BC': 'London Food Hall',
  'A2IMI2K30S1OO3': 'Kualitas',
  'APZZ8ILV9ITLU':'Shopporium-UK',
  'ANI0VY4RM0F7W':'Sunrise_Superstore',
  'A2IKX4HK75WNTS': 'Thrink',
  'A2MXD1COMNZ6KM':'SmashingDealsDirect',
  'AWXIATFV9V9EB':'Imperial Solutions Store',
};

function competitionStats(offers: Offer[]) {
  if (offers.length === 0) return null;
  const prices = offers.map((o) => o.totalPrice).sort((a, b) => a - b);
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 === 0 ? (prices[mid - 1] + prices[mid]) / 2 : prices[mid];
  const avg = prices.reduce((sum, p) => sum + p, 0) / prices.length;

  return {
    totalSellers: offers.length,
    fbaSellers: offers.filter((o) => o.isFba).length,
    fbmSellers: offers.filter((o) => !o.isFba && !o.isAmazon).length,
    amazonSelling: offers.some((o) => o.isAmazon),
    lowestPrice: prices[0],
    medianPrice: Math.round(median * 100) / 100,
    averagePrice: Math.round(avg * 100) / 100,
    buyBoxSeller: offers.find((o) => o.buyBox)?.sellerId ?? null,
  };
}

/** Amazon doesn't return a seller's display name from any pricing/offers API — only this ID (confirmed
 * by Amazon staff: https://github.com/amzn/selling-partner-api-models/discussions/3222). This links to
 * the seller's public storefront page, where the real name is shown, instead of a dead "Unknown seller". */
function sellerStorefrontUrl(sellerId: string) {
  return `https://www.amazon.co.uk/sp?seller=${sellerId}`;
}

export default function AsinAnalyzerPage() {
  return (
    <Suspense fallback={<div className="text-sm text-neutral-400">Loading…</div>}>
      <AsinAnalyzerContent />
    </Suspense>
  );
}

function AsinAnalyzerContent() {
  const searchParams = useSearchParams();
  const [asin, setAsin] = useState('');
  const [marketplace, setMarketplace] = useState('UK');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [offersError, setOffersError] = useState<string | null>(null);
  const [score, setScore] = useState<OpportunityScore | null>(null);

  async function handleSearch(overrideAsin?: string) {
    const targetAsin = (overrideAsin ?? asin).trim().toUpperCase();
    if (!targetAsin) return;
    setError(null);
    setProduct(null);
    setOffers(null);
    setOffersError(null);
    setScore(null);
    setLoading(true);
    try {
      const result = await getProduct(targetAsin, marketplace);
      setProduct(result);
      getOffers(targetAsin, marketplace)
        .then(setOffers)
        .catch((e) => setOffersError((e as Error).message));
      getOpportunityScore(targetAsin, marketplace)
        .then(setScore)
        .catch(() => {}); // score is a nice-to-have; a failure here shouldn't surface as a page error
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const fromUrl = searchParams.get('asin');
    if (fromUrl) {
      setAsin(fromUrl);
      handleSearch(fromUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return (
    <div>
      <h1 className="text-xl font-semibold mb-4">ASIN Analyzer</h1>

      <div className="flex gap-2 mb-6">
        <input
          value={asin}
          onChange={(e) => setAsin(e.target.value)}
          placeholder="e.g. B0GGT5PBKK or a full Amazon product URL"
          className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <select
          value={marketplace}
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
          onClick={() => handleSearch()}
          disabled={loading || !asin.trim()}
          className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
        >
          {loading ? 'Analyzing…' : 'Analyze'}
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3 mb-4">
          {error}
        </div>
      )}

      {product && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 flex gap-4">
          {product.image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={product.image_url} alt={product.title ?? ''} className="w-24 h-24 object-contain" />
          )}
          <div>
            <div className="font-medium">{product.title ?? 'Data unavailable'}</div>
            <div className="text-sm text-neutral-500">{product.brand ?? 'Data unavailable'} · {product.asin}</div>
            <div className="text-sm mt-2 flex gap-4">
              <span>Price: {product.current_price != null ? `${product.currency} ${product.current_price}` : 'Data unavailable'}</span>
              <span>BSR: {product.current_sales_rank ?? 'Data unavailable'}</span>
              <span>Rating: {product.rating != null ? `${product.rating} (${product.review_count ?? 0})` : 'Data unavailable'}</span>
            </div>
          </div>
        </div>
      )}

      {score && (
        <div className="mt-4 rounded-lg border border-neutral-200 bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="font-medium text-sm">Opportunity Score</div>
            {score.overallScore != null ? (
              <div className="text-2xl font-semibold">{score.overallScore}<span className="text-sm text-neutral-400">/100</span></div>
            ) : (
              <div className="text-sm text-neutral-400">Not enough data</div>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {score.components.map((c) => (
              <div key={c.label} className="rounded-md bg-neutral-50 p-3">
                <div className="text-xs text-neutral-400">{c.label}</div>
                <div className="text-lg font-semibold">
                  {c.available ? c.score : <span className="text-sm text-neutral-400 font-normal">Data unavailable</span>}
                </div>
                {!c.available && c.reason && <div className="text-xs text-neutral-400 mt-1">{c.reason}</div>}
              </div>
            ))}
          </div>
          <div className="text-xs text-neutral-400 mt-3">
            Not yet computed (needs price/BSR history from a paid provider): {score.unavailableComponents.join(', ')}
          </div>
        </div>
      )}

      {offers && (
        <div className="mt-4 rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-3">
            Sellers {offers.length > 0 ? `(${offers.length})` : ''}
          </div>
          {offers.length === 0 ? (
            <div className="text-sm text-neutral-400">No offer data available for this ASIN.</div>
          ) : (
            <>
              {(() => {
                const stats = competitionStats(offers);
                if (!stats) return null;
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                    <div className="rounded-md bg-neutral-50 p-3">
                      <div className="text-xs text-neutral-400">Total sellers</div>
                      <div className="text-lg font-semibold">{stats.totalSellers}</div>
                    </div>
                    <div className="rounded-md bg-neutral-50 p-3">
                      <div className="text-xs text-neutral-400">FBA / FBM</div>
                      <div className="text-lg font-semibold">{stats.fbaSellers} / {stats.fbmSellers}</div>
                    </div>
                    <div className="rounded-md bg-neutral-50 p-3">
                      <div className="text-xs text-neutral-400">Lowest / Median</div>
                      <div className="text-lg font-semibold">
                        {offers[0]?.currency} {stats.lowestPrice} / {offers[0]?.currency} {stats.medianPrice}
                      </div>
                    </div>
                    <div className="rounded-md bg-neutral-50 p-3">
                      <div className="text-xs text-neutral-400">Amazon selling?</div>
                      <div className="text-lg font-semibold">{stats.amazonSelling ? 'Yes' : 'No'}</div>
                    </div>
                  </div>
                );
              })()}
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-neutral-400 text-xs">
                    <th className="pb-2 pr-4">Seller ID</th>
                    <th className="pb-2 pr-4">Price</th>
                    <th className="pb-2 pr-4">FBA</th>
                    <th className="pb-2 pr-4">Prime</th>
                    <th className="pb-2 pr-4">Buy Box</th>
                  </tr>
                </thead>
                <tbody>
                  {offers.map((o, i) => (
                    <tr key={i} className="border-t border-neutral-100">
                      <td className="py-2 pr-4">
                        {o.isAmazon ? (
                          'Amazon'
                        ) : o.sellerId.startsWith('unknown-') ? (
                          'Unknown seller'
                        ) : (
                          <a href={sellerStorefrontUrl(o.sellerId)} target="_blank" rel="noreferrer" 
                          className={
                          SELLER_NAME_MAP[o.sellerId]
                            ? 'text-red-600 hover:underline font-medium'
                            : 'text-blue-600 hover:underline'
                        } 
                          title="Amazon's API doesn't return a seller name — open their storefront to see it">
                            {SELLER_NAME_MAP[o.sellerId] ?? o.sellerId}
                          </a>
                        )}
                      </td>
                      <td className="py-2 pr-4">{o.currency} {o.totalPrice}</td>
                      <td className="py-2 pr-4">{o.isFba ? 'Yes' : 'No'}</td>
                      <td className="py-2 pr-4">{o.isPrime ? 'Yes' : 'No'}</td>
                      <td className="py-2 pr-4">{o.buyBox ? 'Yes' : 'No'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>
      )}
      {offersError && (
        <div className="mt-4 text-sm text-neutral-400">Seller data unavailable: {offersError}</div>
      )}
    </div>
  );
}