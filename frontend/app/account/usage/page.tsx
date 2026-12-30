'use client';

import { useEffect, useState } from 'react';
import { MeteredAction, UsageSummary, getUsageSummary } from '../../../lib/api-client';

const ACTION_LABELS: Record<MeteredAction, string> = {
  ASIN_LOOKUP: 'ASIN Lookups',
  PRODUCT_ANALYSIS: 'AI Product Analysis',
  AI_ANALYSIS: 'AI Analysis',
  LISTING_OPTIMIZATION: 'Listing Optimizer',
  KEYWORD_ANALYSIS: 'Keyword Analysis',
  PRODUCT_FINDER: 'Product Finder',
};

function Bar({ used, limit }: { used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const color = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-neutral-900';
  return (
    <div className="h-2 rounded bg-neutral-200 overflow-hidden">
      <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function UsagePage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getUsageSummary().then(setUsage).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="text-sm text-red-600">{error}</div>;
  if (!usage) return <div className="text-sm text-neutral-500">Loading…</div>;

  const periodLabel = `${new Date(usage.periodStart).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${new Date(usage.periodEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;

  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold mb-1">Usage</h1>
      <p className="text-sm text-neutral-500 mb-4">
        {usage.plan} plan · this period: {periodLabel}
      </p>

      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="text-sm text-neutral-500 mb-1">ASIN lookups</div>
          <div className="text-lg font-semibold mb-2">{usage.used.asinLookups} / {usage.limits.asinLookups}</div>
          <Bar used={usage.used.asinLookups} limit={usage.limits.asinLookups} />
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="text-sm text-neutral-500 mb-1">AI analyses</div>
          <div className="text-lg font-semibold mb-2">{usage.used.aiAnalyses} / {usage.limits.aiAnalyses}</div>
          <Bar used={usage.used.aiAnalyses} limit={usage.limits.aiAnalyses} />
        </div>
      </div>

      <h2 className="text-sm font-semibold text-neutral-700 mb-2">By feature</h2>
      <div className="rounded-lg border border-neutral-200 bg-white divide-y divide-neutral-100">
        {(Object.keys(ACTION_LABELS) as MeteredAction[]).map((action) => (
          <div key={action} className="flex items-center justify-between px-4 py-2 text-sm">
            <span className="text-neutral-700">{ACTION_LABELS[action]}</span>
            <span className="font-medium">{usage.byAction[action]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}