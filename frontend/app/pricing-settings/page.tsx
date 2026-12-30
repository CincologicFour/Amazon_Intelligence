'use client';

import { useEffect, useState } from 'react';
import { useConfirm } from '../../components/feedback';
import {
  CHANNEL_LABELS,
  Channel,
  MarginBracket,
  PostageBracket,
  PricingSettings,
  getPricingSettings,
  resetPricingSettings,
  savePricingSettings,
} from '../../lib/api-client';

const CHANNELS: Channel[] = ['amazon', 'ebay', 'bnq', 'tiktok', 'temu', 'onbuy'];
const inputCls = 'rounded-md border border-neutral-300 px-2 py-1 text-sm';
const wideInputCls = `w-full ${inputCls}`;

// A starting point when a channel switches from "use default table" to "customise" — not a full
// copy of the built-in defaults (those live server-side), just enough rows to edit from.
function seedPostageRows(): PostageBracket[] {
  return [
    { minWeightG: 0, maxWeightG: 0, postage: 2.05, isPrime: false, isLL: true },
    { minWeightG: 0, maxWeightG: 2000, postage: 2.1, isPrime: false, isLL: false },
    { minWeightG: 2000, maxWeightG: 5000, postage: 2.2, isPrime: false, isLL: false },
    { minWeightG: 5000, maxWeightG: 13000, postage: 3.5, isPrime: false, isLL: false },
    { minWeightG: 13000, maxWeightG: 22000, postage: 5.95, isPrime: false, isLL: false },
  ];
}
function seedMarginRows(): MarginBracket[] {
  return [
    { upTo: 1, marginPct: 60 },
    { upTo: 2, marginPct: 40 },
    { upTo: 4, marginPct: 25 },
    { upTo: Infinity, marginPct: 18 },
  ];
}

function NumOrBlank({ value, onChange, placeholder, step = '0.01' }: { value: number | null; onChange: (v: number | null) => void; placeholder: string; step?: string }) {
  return (
    <input
      type="number"
      step={step}
      className={wideInputCls}
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    />
  );
}

function MarginBracketTable({ rows, onChange }: { rows: MarginBracket[]; onChange: (rows: MarginBracket[]) => void }) {
  const update = (i: number, patch: Partial<MarginBracket>) => onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onChange(rows.filter((_, idx) => idx !== i));
  const addRow = () => onChange([...rows.slice(0, -1), { upTo: (rows[rows.length - 2]?.upTo ?? 0) + 1, marginPct: 20 }, rows[rows.length - 1]]);

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-neutral-500">
          <th className="font-normal pb-1">Up to price (£)</th>
          <th className="font-normal pb-1">Margin %</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const isLast = i === rows.length - 1;
          return (
            <tr key={i}>
              <td className="pr-2 py-0.5">
                {isLast ? (
                  <span className="text-neutral-400 text-xs">and above</span>
                ) : (
                  <input type="number" step="0.01" min={0} className={wideInputCls} value={r.upTo} onChange={(e) => update(i, { upTo: Number(e.target.value) || 0 })} />
                )}
              </td>
              <td className="pr-2 py-0.5">
                <input type="number" step="1" min={0} className={wideInputCls} value={r.marginPct} onChange={(e) => update(i, { marginPct: Number(e.target.value) || 0 })} />
              </td>
              <td className="py-0.5">
                {!isLast && rows.length > 1 && (
                  <button onClick={() => remove(i)} className="text-neutral-400 hover:text-red-600 text-xs">✕</button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={3} className="pt-1">
            <button onClick={addRow} className="text-xs underline text-neutral-500">+ Add price band</button>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

function PostageBracketTable({ rows, onChange, showPrime }: { rows: PostageBracket[]; onChange: (rows: PostageBracket[]) => void; showPrime: boolean }) {
  const update = (i: number, patch: Partial<PostageBracket>) => onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onChange(rows.filter((_, idx) => idx !== i));
  const addRow = () => onChange([...rows, { minWeightG: 0, maxWeightG: 1000, postage: 0, isPrime: false, isLL: false }]);

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-neutral-500">
          <th className="font-normal pb-1">Min weight (g)</th>
          <th className="font-normal pb-1">Max weight (g)</th>
          <th className="font-normal pb-1">Postage (£)</th>
          {showPrime && <th className="font-normal pb-1">Prime</th>}
          <th className="font-normal pb-1">Large Letter</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td className="pr-2 py-0.5">
              <input type="number" min={0} disabled={r.isLL} className={`${wideInputCls} disabled:bg-neutral-100`} value={r.minWeightG} onChange={(e) => update(i, { minWeightG: Number(e.target.value) || 0 })} />
            </td>
            <td className="pr-2 py-0.5">
              <input type="number" min={0} disabled={r.isLL} className={`${wideInputCls} disabled:bg-neutral-100`} value={r.maxWeightG} onChange={(e) => update(i, { maxWeightG: Number(e.target.value) || 0 })} />
            </td>
            <td className="pr-2 py-0.5">
              <input type="number" step="0.01" min={0} className={wideInputCls} value={r.postage} onChange={(e) => update(i, { postage: Number(e.target.value) || 0 })} />
            </td>
            {showPrime && (
              <td className="pr-2 py-0.5 text-center">
                <input type="checkbox" checked={r.isPrime} onChange={(e) => update(i, { isPrime: e.target.checked })} />
              </td>
            )}
            <td className="pr-2 py-0.5 text-center">
              <input type="checkbox" checked={r.isLL} onChange={(e) => update(i, { isLL: e.target.checked })} />
            </td>
            <td className="py-0.5">
              <button onClick={() => remove(i)} className="text-neutral-400 hover:text-red-600 text-xs">✕</button>
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={showPrime ? 6 : 5} className="pt-1">
            <button onClick={addRow} className="text-xs underline text-neutral-500">+ Add weight band</button>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

export default function PricingSettingsPage() {
  const confirmDialog = useConfirm();
  const [settings, setSettings] = useState<PricingSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Channel | null>(null);

  useEffect(() => {
    getPricingSettings()
      .then(setSettings)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-sm text-neutral-500">Loading your settings…</div>;
  if (!settings) return <div className="text-sm text-red-600">{error ?? 'Could not load settings.'}</div>;

  const setGlobal = <K extends keyof PricingSettings['global']>(k: K, v: PricingSettings['global'][K]) =>
    setSettings({ ...settings, global: { ...settings.global, [k]: v } });

  const setChannel = <K extends keyof PricingSettings['channels'][Channel]>(c: Channel, k: K, v: PricingSettings['channels'][Channel][K]) =>
    setSettings({ ...settings, channels: { ...settings.channels, [c]: { ...settings.channels[c], [k]: v } } });

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const saved = await savePricingSettings(settings!);
      setSettings(saved);
      setSavedAt(Date.now());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    const ok = await confirmDialog({
      title: 'Reset all pricing settings?',
      message: 'Every channel goes back to the original defaults. This overwrites your current margins, postage tables and fee settings.',
      confirmLabel: 'Reset to defaults',
      destructive: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      setSettings(await resetPricingSettings());
      setSavedAt(Date.now());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-4xl">
      <h1 className="text-xl font-semibold mb-1">Pricing Settings</h1>
      <p className="text-sm text-neutral-500 mb-4">
        These rules feed every price the app calculates for you — the Sourcing Check&apos;s &quot;Our price&quot;, postage,
        and Buy Box decision, plus the per-channel prices on its results sheet. Each channel has its own margin table
        (price → required margin %) and postage table (weight → cost) that you can edit directly, or replace with a
        single flat number using the override boxes.
      </p>

      <div className="rounded-lg border border-neutral-200 bg-white p-4 mb-4">
        <h2 className="text-sm font-semibold mb-3">Global</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
          <label className="block">
            <span className="block text-neutral-700 mb-1">Max sales rank</span>
            <input type="number" min={1} className={wideInputCls} value={settings.global.maxSalesRank} onChange={(e) => setGlobal('maxSalesRank', Number(e.target.value) || 0)} />
          </label>
          <label className="block">
            <span className="block text-neutral-700 mb-1">VAT rate (%)</span>
            <input type="number" min={0} max={50} className={wideInputCls} value={settings.global.vatRatePct} onChange={(e) => setGlobal('vatRatePct', Number(e.target.value) || 0)} />
          </label>
          <label className="block">
            <span className="block text-neutral-700 mb-1">Category</span>
            <select className={wideInputCls} value={settings.global.defaultCategory} onChange={(e) => setGlobal('defaultCategory', e.target.value as 'general' | 'diy')}>
              <option value="general">General</option>
              <option value="diy">DIY</option>
            </select>
          </label>
          <label className="flex items-center gap-2 mt-1">
            <input type="checkbox" checked={settings.global.isPrime} onChange={(e) => setGlobal('isPrime', e.target.checked)} />
            <span>Fulfilled by Amazon (Prime postage rates)</span>
          </label>
          <label className="flex items-center gap-2 mt-1">
            <input type="checkbox" checked={settings.global.isLL} onChange={(e) => setGlobal('isLL', e.target.checked)} />
            <span>Royal Mail Large Letter</span>
          </label>
        </div>
      </div>

      <div className="space-y-2">
        {CHANNELS.map((c) => {
          const cfg = settings.channels[c];
          const open = expanded === c;
          return (
            <div key={c} className="rounded-lg border border-neutral-200 bg-white">
              <button onClick={() => setExpanded(open ? null : c)} className="w-full flex items-center justify-between px-4 py-3 text-left">
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={cfg.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => setChannel(c, 'enabled', e.target.checked)} />
                  <span className="font-medium text-sm">{CHANNEL_LABELS[c]}</span>
                  {!cfg.enabled && <span className="text-xs text-neutral-400">(disabled)</span>}
                </span>
                <span className="text-xs text-neutral-400">{open ? 'Hide' : 'Edit'}</span>
              </button>
              {open && (
                <div className="border-t border-neutral-100 px-4 py-3 space-y-4 text-sm">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block text-neutral-700 mb-1">Flat margin override (%)</span>
                      <NumOrBlank value={cfg.marginOverridePct} onChange={(v) => setChannel(c, 'marginOverridePct', v)} placeholder="use table below" step="1" />
                    </label>
                    <label className="block">
                      <span className="block text-neutral-700 mb-1">Flat postage override (£)</span>
                      <NumOrBlank value={cfg.postageOverride} onChange={(v) => setChannel(c, 'postageOverride', v)} placeholder="use table below" />
                    </label>
                    <label className="block">
                      <span className="block text-neutral-700 mb-1">Packaging cost per unit (£)</span>
                      <input type="number" step="0.01" min={0} className={wideInputCls} value={cfg.packagingCost} onChange={(e) => setChannel(c, 'packagingCost', Number(e.target.value) || 0)} />
                    </label>
                    <label className="block">
                      <span className="block text-neutral-700 mb-1">Channel fee override (%)</span>
                      <NumOrBlank value={cfg.feeRateOverridePct} onChange={(v) => setChannel(c, 'feeRateOverridePct', v)} placeholder="use built-in fee formula" step="0.1" />
                    </label>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-xs text-neutral-600">Margin table (used when the override above is blank)</span>
                    </div>
                    <MarginBracketTable rows={cfg.marginBrackets} onChange={(rows) => setChannel(c, 'marginBrackets', rows)} />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-xs text-neutral-600">Postage table (used when the override above is blank)</span>
                      {cfg.postageBrackets === null ? (
                        <button onClick={() => setChannel(c, 'postageBrackets', seedPostageRows())} className="text-xs underline text-neutral-500">
                          Customise (currently using the built-in default table)
                        </button>
                      ) : (
                        <button onClick={() => setChannel(c, 'postageBrackets', null)} className="text-xs underline text-neutral-500">
                          Revert to built-in default table
                        </button>
                      )}
                    </div>
                    {cfg.postageBrackets ? (
                      <PostageBracketTable rows={cfg.postageBrackets} onChange={(rows) => setChannel(c, 'postageBrackets', rows)} showPrime={c === 'amazon'} />
                    ) : (
                      <p className="text-xs text-neutral-400">Using the built-in default weight brackets for {CHANNEL_LABELS[c]}.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <div className="mt-4 rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>}

      <div className="mt-4 flex items-center gap-3">
        <button onClick={handleSave} disabled={saving} className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        <button onClick={handleReset} disabled={saving} className="text-sm underline text-neutral-500">Reset to defaults</button>
        {savedAt && Date.now() - savedAt < 4000 && <span className="text-sm text-green-700">Saved.</span>}
      </div>
    </div>
  );
}
