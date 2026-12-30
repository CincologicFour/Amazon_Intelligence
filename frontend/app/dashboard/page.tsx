'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Competitor,
  DashboardSummary,
  DashboardTracked,
  InsightCounts,
  InsightItem,
  InsightKey,
  InsightList,
  TrendPoint,
  UsageSummary,
  getBuyBoxTrend,
  getCompetitors,
  getDashboard,
  getInsight,
} from '../../lib/api-client';
import { gapVsBuyBox } from '../../lib/tracked-view';

const n = (v: number) => v.toLocaleString('en-GB');
const symbol = (c: string | null) => (c === 'GBP' || !c ? '£' : `${c} `);
const money = (v: number | null, c: string | null) => (v === null ? '—' : `${symbol(c)}${v.toFixed(2)}`);
const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString('en-GB');
}

function Card({ title, sub, action, children, className = '' }: { title: string; sub?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-neutral-200 bg-white p-4 ${className}`}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-800">{title}</h2>
          {sub && <p className="text-xs text-neutral-500">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Problem({ what, message }: { what: string; message: string }) {
  return (
    <div className="text-sm text-red-700">
      Couldn&apos;t load {what}: {message}
      {/does not exist/i.test(message) && <div className="mt-1 text-neutral-500">This usually means a database update (migration) hasn&apos;t been run yet — see the README.</div>}
    </div>
  );
}

const linkCls = 'text-sm text-blue-600 hover:underline';
const sellerLabel = (id: string, isAmazon: boolean) => (isAmazon ? 'Amazon' : id);

// ---------------------------------------------------------------- live activity

function LiveActivity({ t, insights }: { t: DashboardTracked; insights: InsightCounts | null }) {
  const known = t.counts.won + t.counts.lost + t.counts.noBuyBox;
  const wonPct = known > 0 ? Math.round((t.counts.won / known) * 100) : null;
  const tiles: { label: string; value: string; sub?: string; href?: string; tone?: string }[] = [
    { label: 'Tracked listings', value: n(t.total), href: '/tracked-products' },
    { label: 'Buy Box won', value: n(t.counts.won), sub: wonPct === null ? undefined : `${wonPct}% of checked`, href: '/tracked-products?status=WON', tone: 'text-green-700' },
    { label: 'Buy Box lost', value: n(t.counts.lost), href: '/tracked-products?status=LOST', tone: 'text-red-700' },
    { label: 'Priced above Buy Box', value: insights ? n(insights.above) : '—', href: '/tracked-products?status=LOST&sort=gap', tone: 'text-red-700' },
    { label: 'Amazon holds the Buy Box', value: insights ? n(insights.amazon) : '—' },
    { label: 'Lowest priced', value: insights ? n(insights.lowest) : '—', sub: 'your price is the lowest offer' },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
      {tiles.map((tile) => {
        const body = (
          <>
            <div className="text-xs text-neutral-500">{tile.label}</div>
            <div className={`mt-1 text-2xl font-semibold ${tile.tone ?? 'text-neutral-900'}`}>{tile.value}</div>
            {tile.sub && <div className="text-xs text-neutral-400">{tile.sub}</div>}
          </>
        );
        const cls = 'rounded-lg border border-neutral-200 bg-white p-3';
        return tile.href ? (
          <Link key={tile.label} href={tile.href} className={`${cls} hover:border-neutral-400`}>{body}</Link>
        ) : (
          <div key={tile.label} className={cls}>{body}</div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Buy Box ownership over time

const RANGES = [7, 14, 30];

function OwnershipTrend({ t }: { t: DashboardTracked }) {
  const [days, setDays] = useState(14);
  const [points, setPoints] = useState<TrendPoint[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPoints(null);
    setError(null);
    getBuyBoxTrend(days)
      .then((p) => !cancelled && setPoints(p))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [days]);

  const known = t.counts.won + t.counts.lost + t.counts.noBuyBox;
  const pct = known > 0 ? Math.round((t.counts.won / known) * 100) : null;
  const data = (points ?? []).map((p) => ({ label: dayLabel(p.day), Won: p.won, Lost: p.lost }));

  return (
    <Card
      title="Buy Box ownership"
      sub={pct === null ? 'Which of your tracked listings hold the Buy Box, day by day' : `${pct}% of your tracked listings own the Buy Box now`}
      action={
        <div className="flex overflow-hidden rounded-md border border-neutral-300 text-xs">
          {RANGES.map((r) => (
            <button key={r} onClick={() => setDays(r)} className={`px-2.5 py-1 ${days === r ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-600'}`}>
              {r} days
            </button>
          ))}
        </div>
      }
    >
      {error ? (
        <Problem what="the Buy Box trend" message={error} />
      ) : !points ? (
        <div className="py-12 text-center text-sm text-neutral-400">Loading…</div>
      ) : data.length < 2 ? (
        <div className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">
          {data.length === 0 ? 'No history yet.' : 'Only one day of history so far.'} A point is added for every day your ASINs are checked — this fills in over the next few days.
        </div>
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="won" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#22c55e" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#22c55e" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#eee" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => v.toLocaleString('en-GB')} />
              <Tooltip formatter={(v: number) => n(v)} />
              <Area type="monotone" dataKey="Won" stroke="#16a34a" fill="url(#won)" strokeWidth={2} dot={{ r: 2 }} />
              <Area type="monotone" dataKey="Lost" stroke="#ef4444" fill="none" strokeWidth={1.5} dot={{ r: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      <div className="mt-2 flex gap-4 text-xs text-neutral-500">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-green-600" />Buy Box won</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-red-500" />Buy Box lost</span>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- status breakdown

const SLICES: { key: keyof DashboardTracked['counts']; label: string; status: string; color: string }[] = [
  { key: 'won', label: 'Won', status: 'WON', color: '#22c55e' },
  { key: 'lost', label: 'Lost', status: 'LOST', color: '#ef4444' },
  { key: 'noBuyBox', label: 'No Buy Box', status: 'NO_BUY_BOX', color: '#a3a3a3' },
  { key: 'unknown', label: 'Unknown', status: 'UNKNOWN', color: '#d4d4d4' },
  { key: 'unchecked', label: 'Not checked yet', status: 'UNCHECKED', color: '#fcd34d' },
];

function StatusDonut({ t }: { t: DashboardTracked }) {
  const data = SLICES.map((s) => ({ ...s, value: t.counts[s.key] })).filter((s) => s.value > 0);
  return (
    <Card title="Current Buy Box status" sub="Across all your tracked listings">
      <div className="relative mx-auto h-44 w-44">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="label" innerRadius={52} outerRadius={78} paddingAngle={data.length > 1 ? 2 : 0} stroke="none">
              {data.map((s) => <Cell key={s.key} fill={s.color} />)}
            </Pie>
            <Tooltip formatter={(v: number, name: string) => [n(v), name]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <div className="text-xl font-semibold">{n(t.total)}</div>
          <div className="text-[11px] text-neutral-500">listings</div>
        </div>
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {SLICES.map((s) => (
          <li key={s.key}>
            <Link href={`/tracked-products?status=${s.status}`} className="flex items-center justify-between rounded px-1 py-0.5 hover:bg-neutral-50">
              <span className="flex items-center gap-2 text-neutral-600"><span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}</span>
              <span className="font-medium">{n(t.counts[s.key])}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------- insights

const TABS: { key: InsightKey; label: string; blurb: string; href: string }[] = [
  { key: 'above', label: 'Priced above Buy Box', blurb: 'You have an offer, but it is dearer than the Buy Box — the biggest gaps first.', href: '/tracked-products?status=LOST&sort=gap' },
  { key: 'near', label: 'Buy Box near misses', blurb: 'Only £1 or less above the Buy Box — a small price change could win it.', href: '/tracked-products?status=LOST&sort=gap' },
  { key: 'amazon', label: 'Amazon holds the Buy Box', blurb: 'Amazon itself is the Buy Box seller — usually the hardest to beat.', href: '/tracked-products?status=LOST' },
  { key: 'nobb', label: 'No Buy Box', blurb: 'Amazon is not showing a Buy Box right now.', href: '/tracked-products?status=NO_BUY_BOX' },
  { key: 'failed', label: 'Checks failing', blurb: 'The last check on these ASINs errored.', href: '/tracked-products?status=FAILED' },
  { key: 'best', label: 'Best ranked, Buy Box won', blurb: 'Your strongest listings: you hold the Buy Box, best sales rank first.', href: '/tracked-products?status=WON&sort=rank' },
];
const NEEDS_LINNWORKS = ['Dead stock', 'Stock cover', 'Large sales drop'];

function Insights({ counts, error }: { counts: InsightCounts | null; error?: string }) {
  const [active, setActive] = useState<InsightKey>('above');
  const [lists, setLists] = useState<Partial<Record<InsightKey, InsightList>>>({});
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (lists[active]) return;
    let cancelled = false;
    setFailed(null);
    getInsight(active, 10)
      .then((l) => !cancelled && setLists((prev) => ({ ...prev, [active]: l })))
      .catch((e) => !cancelled && setFailed((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [active, lists]);

  const tab = TABS.find((x) => x.key === active)!;
  const list = lists[active];

  return (
    <Card title="Insights" sub="Where your attention is worth the most">
      {error && <Problem what="the insight counts" message={error} />}
      <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
        <div className="space-y-1">
          {TABS.map((x) => (
            <button
              key={x.key}
              onClick={() => setActive(x.key)}
              className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm ${active === x.key ? 'bg-neutral-900 text-white' : 'text-neutral-700 hover:bg-neutral-100'}`}
            >
              <span>{x.label}</span>
              <span className={`rounded px-1.5 text-xs ${active === x.key ? 'bg-white/20' : 'bg-neutral-100 text-neutral-600'}`}>{counts ? n(counts[x.key]) : '—'}</span>
            </button>
          ))}
          {NEEDS_LINNWORKS.map((label) => (
            <div key={label} className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm text-neutral-400" title="Needs your stock and sales data from Linnworks">
              <span>{label}</span>
              <span className="rounded bg-neutral-100 px-1.5 text-[10px] font-medium uppercase tracking-wide">Soon</span>
            </div>
          ))}
        </div>

        <div>
          <div className="mb-2 flex items-start justify-between gap-3">
            <p className="text-sm text-neutral-500">{tab.blurb}</p>
            <Link href={tab.href} className={`${linkCls} shrink-0`}>View all{list ? ` ${n(list.count)}` : ''} →</Link>
          </div>
          {failed ? (
            <Problem what="this list" message={failed} />
          ) : !list ? (
            <div className="py-8 text-center text-sm text-neutral-400">Loading…</div>
          ) : list.items.length === 0 ? (
            <div className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">Nothing here right now.</div>
          ) : (
            <InsightTable items={list.items} kind={active} />
          )}
        </div>
      </div>
    </Card>
  );
}

function InsightTable({ items, kind }: { items: InsightItem[]; kind: InsightKey }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-neutral-500">
            <th className="pb-1 font-normal">Product</th>
            <th className="pb-1 font-normal">Our price</th>
            <th className="pb-1 font-normal">Buy Box</th>
            <th className="pb-1 text-right font-normal">{kind === 'failed' ? 'Problem' : kind === 'above' || kind === 'near' ? 'Gap' : 'Sales rank'}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => {
            const gap = gapVsBuyBox(it);
            return (
              <tr key={it.id} className="border-t border-neutral-100">
                <td className="max-w-xs py-1.5 pr-2">
                  <Link href={`/tracked-products?search=${encodeURIComponent(it.asin)}`} className="text-blue-600 hover:underline">{it.asin}</Link>
                  <div className="truncate text-xs text-neutral-500" title={it.title ?? ''}>{it.title}</div>
                </td>
                <td className="py-1.5">{money(it.ourPrice, it.currency)}</td>
                <td className="py-1.5">{money(it.buyBoxPrice, it.currency)}</td>
                <td className="py-1.5 text-right">
                  {kind === 'failed' ? (
                    <span className="text-xs text-red-600" title={it.lastError ?? ''}>{(it.lastError ?? '').slice(0, 40)}</span>
                  ) : kind === 'above' || kind === 'near' ? (
                    <span className="font-medium text-red-600">{gap === null ? '—' : `+${symbol(it.currency)}${gap.toFixed(2)}`}</span>
                  ) : (
                    it.salesRank === null ? '—' : n(it.salesRank)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- top competitors

function TopCompetitors() {
  const [rows, setRows] = useState<Competitor[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getCompetitors().then(setRows).catch((e) => setError((e as Error).message));
  }, []);

  const max = Math.max(1, ...(rows ?? []).map((r) => r.asins));
  return (
    <Card title="Top competitors" sub="Sellers holding the Buy Box on listings you don't hold">
      {error ? (
        <Problem what="top competitors" message={error} />
      ) : !rows ? (
        <div className="py-6 text-center text-sm text-neutral-400">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="rounded-md border border-dashed border-neutral-300 p-4 text-sm text-neutral-500">
          Nothing to show yet. This fills in as your ASINs are re-checked (the Buy Box holder is saved on each check).
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.sellerId} className="text-sm">
              <div className="mb-0.5 flex justify-between gap-2">
                {r.isAmazon ? (
                  <span className="font-medium">Amazon</span>
                ) : (
                  <a href={`https://www.amazon.co.uk/sp?seller=${r.sellerId}`} target="_blank" rel="noreferrer" className="truncate text-blue-600 hover:underline" title="Open this seller's storefront">{sellerLabel(r.sellerId, r.isAmazon)}</a>
                )}
                <span className="font-medium">{n(r.asins)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded bg-neutral-100"><div className="h-full bg-teal-600" style={{ width: `${Math.round((r.asins / max) * 100)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-neutral-400">Amazon&apos;s API gives seller IDs, not names — click an ID to see who it is.</p>
    </Card>
  );
}

// ---------------------------------------------------------------- freshness, usage, and what's still to come

function Freshness({ t }: { t: DashboardTracked }) {
  const { refresh, freshness } = t;
  const pct = refresh.total > 0 ? Math.min(100, Math.round((refresh.done / refresh.total) * 100)) : 0;
  return (
    <Card title="Data freshness">
      {refresh.running ? (
        <div className="text-sm">
          <div className="text-blue-800">Refreshing… {n(refresh.done)} of {n(refresh.total)} checked ({pct}%)</div>
          <div className="mt-2 h-1.5 overflow-hidden rounded bg-blue-100"><div className="h-full bg-blue-600 transition-all" style={{ width: `${pct}%` }} /></div>
          <div className="mt-2 text-xs text-neutral-500">Running in the background — you can leave this page.</div>
        </div>
      ) : (
        <div className="space-y-1 text-sm">
          <div>Last check: <b>{ago(freshness.lastCheckedAt)}</b></div>
          {freshness.dueForCheck > 0 ? (
            <div className="text-neutral-600">
              {n(freshness.dueForCheck)} ASIN{freshness.dueForCheck === 1 ? ' is' : 's are'} due for a check (not checked in the last {freshness.staleHours} hours). The scheduled refresh picks them up automatically.
            </div>
          ) : (
            <div className="text-green-700">Everything was checked within the last {freshness.staleHours} hours.</div>
          )}
        </div>
      )}
    </Card>
  );
}

function Bar({ used, limit }: { used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const color = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-neutral-900';
  return <div className="h-2 overflow-hidden rounded bg-neutral-200"><div className={`h-full ${color}`} style={{ width: `${pct}%` }} /></div>;
}

function Usage({ u }: { u: UsageSummary }) {
  const rows = [
    { label: 'ASIN lookups', used: u.used.asinLookups, limit: u.limits.asinLookups },
    { label: 'AI analyses', used: u.used.aiAnalyses, limit: u.limits.aiAnalyses },
  ];
  return (
    <Card title={`Usage this month · ${u.plan} plan`} action={<Link href="/account/usage" className={linkCls}>Details →</Link>}>
      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.label}>
            <div className="mb-1 flex justify-between text-sm"><span className="text-neutral-600">{r.label}</span><span className="font-medium">{n(r.used)} / {n(r.limit)}</span></div>
            <Bar used={r.used} limit={r.limit} />
          </div>
        ))}
      </div>
    </Card>
  );
}

function SalesAndStock() {
  const items = ['Revenue and units sold, this week vs last', 'Revenue from Buy Box won vs not won', 'Profit per sale, using your real purchase costs', 'Dead stock, stock cover and large sales drops'];
  return (
    <Card title="Sales, profit and stock" sub="Needs your orders and stock from Linnworks" action={<Link href="/account/connections" className={linkCls}>Connect Linnworks →</Link>}>
      <ul className="grid gap-x-6 gap-y-1 text-sm text-neutral-500 md:grid-cols-2">
        {items.map((i) => <li key={i} className="flex items-start gap-2"><span className="mt-0.5 rounded bg-neutral-100 px-1.5 text-[10px] font-medium uppercase tracking-wide text-neutral-400">Soon</span>{i}</li>)}
      </ul>
    </Card>
  );
}

const ACTIONS = [
  { href: '/sourcing', label: 'Check a supplier sheet', hint: 'Barcode → BUY / SKIP' },
  { href: '/tracked-products', label: 'Add ASINs to track', hint: 'Paste or upload a sheet' },
  { href: '/bulk-lookup', label: 'Bulk ASIN lookup', hint: 'Excel in, Excel out' },
  { href: '/pricing-settings', label: 'Pricing settings', hint: 'Margins & postage' },
];

export default function DashboardPage() {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getDashboard());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // While a refresh is running, keep the numbers moving.
  const running = data?.tracked?.refresh.running ?? false;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [running, load]);

  const t = data?.tracked ?? null;

  return (
    <div className="max-w-6xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Dashboard</h1>
        <p className="text-sm text-neutral-500">Where your tracked products stand right now.</p>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {!data && !error && <div className="text-sm text-neutral-500">Loading…</div>}

      {data?.errors.tracked && <Card title="Tracked products"><Problem what="your watchlist summary" message={data.errors.tracked} /></Card>}

      {t && t.total === 0 && (
        <Card title="Get started">
          <p className="text-sm text-neutral-600">
            You&apos;re not tracking any ASINs yet. Add some and this page will show which Buy Boxes you&apos;re winning, who you&apos;re losing them to, where you&apos;re
            priced above the competition, and how fresh your data is.
          </p>
          <Link href="/tracked-products" className="mt-3 inline-block rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add ASINs to track</Link>
        </Card>
      )}

      {t && t.total > 0 && (
        <>
          <LiveActivity t={t} insights={data?.insights ?? null} />
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2"><OwnershipTrend t={t} /></div>
            <StatusDonut t={t} />
          </div>
          <Insights counts={data?.insights ?? null} error={data?.errors.insights} />
          <div className="grid gap-4 lg:grid-cols-2">
            <TopCompetitors />
            <div className="space-y-4">
              <Freshness t={t} />
              {data?.usage ? <Usage u={data.usage} /> : data?.errors.usage ? <Card title="Usage"><Problem what="your usage" message={data.errors.usage} /></Card> : null}
            </div>
          </div>
        </>
      )}

      {t && t.total === 0 && data?.usage && <Usage u={data.usage} />}

      <SalesAndStock />

      <Card title="Quick actions">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {ACTIONS.map((a) => (
            <Link key={a.href} href={a.href} className="rounded-md border border-neutral-200 p-3 hover:border-neutral-400 hover:bg-neutral-50">
              <div className="text-sm font-medium text-neutral-800">{a.label}</div>
              <div className="text-xs text-neutral-500">{a.hint}</div>
            </Link>
          ))}
        </div>
      </Card>
    </div>
  );
}
