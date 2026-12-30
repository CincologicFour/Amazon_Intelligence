'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase-client';

/** Navigation structure per spec §4. Later phases light up the remaining links. */
type NavEntry =
  | { kind: 'link'; label: string; href: string }
  | { kind: 'section'; section: string; items: { label: string; href: string; soon?: boolean }[] };

const NAV: NavEntry[] = [
  { kind: 'link', label: 'Dashboard', href: '/dashboard' },
  {
    kind: 'section',
    section: 'Research',
    items: [
      { label: 'ASIN Analyzer', href: '/asin-analyzer' },
      { label: 'Bulk ASIN Lookup', href: '/bulk-lookup' },
      { label: 'Sourcing Check', href: '/sourcing' },
      { label: 'Pricing Settings', href: '/pricing-settings' },
      { label: 'Product Finder', href: '/product-finder' },
      { label: 'Competitor Research', href: '/competitor-research', soon: true },
      { label: 'Tracked Products', href: '/tracked-products' },
    ],
  },
  {
    kind: 'section',
    section: 'Analytics',
    items: [
      { label: 'Price History', href: '/analytics/price', soon: true },
      { label: 'Sales Rank', href: '/analytics/sales-rank', soon: true },
      { label: 'Buy Box', href: '/analytics/buy-box', soon: true },
      { label: 'Sellers', href: '/analytics/sellers' },
      { label: 'Offers', href: '/analytics/offers' },
    ],
  },
  {
    kind: 'section',
    section: 'Listing',
    items: [
      { label: 'Listing Optimizer', href: '/listing/optimizer' },
      { label: 'Keyword Research', href: '/listing/keywords' },
      { label: 'Keyword Gap', href: '/listing/keyword-gap' },
      { label: 'Image Analyzer', href: '/listing/images' },
      { label: 'A+ Assistant', href: '/listing/aplus' },
    ],
  },
  {
    kind: 'section',
    section: 'AI',
    items: [
      { label: 'AI Product Analysis', href: '/ai/product' },
      { label: 'AI Analysis History', href: '/ai/listing' },
      { label: 'AI Recommendations', href: '/ai/recommendations', soon: true },
    ],
  },
  {
    kind: 'section',
    section: 'Account',
    items: [
      { label: 'Usage', href: '/account/usage' },
      { label: 'Settings', href: '/account/settings' },
      { label: 'API Connections', href: '/account/connections' },
    ],
  },
];

export function Sidebar() {
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setEmail(session?.user.email ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <aside className="w-64 shrink-0 border-r border-neutral-200 bg-white h-screen sticky top-0 overflow-y-auto flex flex-col">
      <div className="px-5 py-4 font-semibold text-neutral-900">Amazon Intelligence</div>
      <nav className="px-3 pb-6 text-sm flex-1">
        {NAV.map((entry, i) =>
          entry.kind === 'section' ? (
            <div key={i} className="mt-4">
              <div className="px-2 mb-1 text-xs font-medium uppercase tracking-wide text-neutral-400">
                {entry.section}
              </div>
              {entry.items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-neutral-100 ${item.soon ? 'text-neutral-400' : 'text-neutral-700'}`}
                >
                  {item.label}
                  {item.soon && (
                    <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-400" title="Not built yet — open it to see what's planned">
                      Soon
                    </span>
                  )}
                </Link>
              ))}
            </div>
          ) : (
            <Link
              key={entry.href}
              href={entry.href}
              className="block rounded-md px-2 py-1.5 font-medium text-neutral-900 hover:bg-neutral-100"
            >
              {entry.label}
            </Link>
          ),
        )}
      </nav>
      <div className="px-4 py-3 border-t border-neutral-100 text-xs">
        {email ? (
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-neutral-600">{email}</span>
            <button
              onClick={() => supabase.auth.signOut()}
              className="text-neutral-400 hover:text-neutral-700 shrink-0"
            >
              Log out
            </button>
          </div>
        ) : (
          <Link href="/login" className="text-neutral-500 hover:text-neutral-800">
            Log in
          </Link>
        )}
      </div>
    </aside>
  );
}