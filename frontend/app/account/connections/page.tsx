'use client';

import { useState } from 'react';
import { LinnworksConnectionTest, LinnworksStockTest, testLinnworksConnection, testLinnworksStock } from '../../../lib/api-client';

type Steps = { name: string; ok: boolean; error?: string }[];
type Probe = { configured: boolean; missing: string[]; steps: Steps };

/** A "Test" button, its step-by-step result, and the raw sample (copyable) so field names can be shared. */
function ProbeCard<T extends Probe>({
  title,
  blurb,
  button,
  run,
  sampleOf,
  footer,
}: {
  title: string;
  blurb: string;
  button: string;
  run: () => Promise<T>;
  sampleOf: (r: T) => unknown;
  footer?: (r: T) => React.ReactNode;
}) {
  const [result, setResult] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleTest() {
    setTesting(true);
    setError(null);
    setResult(null);
    setCopied(false);
    try {
      setResult(await run());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  const sample = result ? JSON.stringify(sampleOf(result), null, 2) : '';
  async function handleCopy() {
    await navigator.clipboard.writeText(sample);
    setCopied(true);
  }

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-neutral-800 mb-1">{title}</h2>
      <p className="text-sm text-neutral-500 mb-3">{blurb}</p>
      <button onClick={handleTest} disabled={testing} className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
        {testing ? 'Testing…' : button}
      </button>

      {error && <div className="mt-3 rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3">{error}</div>}

      {result && !result.configured && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 text-amber-800 text-sm p-3">
          Not set up yet. Add these to the <b>backend</b> service&apos;s environment variables, let it redeploy, then test again:
          <ul className="list-disc ml-5 mt-1">
            {result.missing.map((m) => <li key={m}><code>{m}</code></li>)}
          </ul>
        </div>
      )}

      {result && result.configured && (
        <div className="mt-3 space-y-3">
          <ul className="text-sm space-y-1">
            {result.steps.map((s) => (
              <li key={s.name}>
                <span className={s.ok ? 'text-green-700' : 'text-red-600'}>{s.ok ? '✓' : '✗'}</span> {s.name}
                {s.error && <div className="ml-5 text-xs text-red-600 break-words">{s.error}</div>}
              </li>
            ))}
          </ul>
          {footer?.(result)}
          <details className="text-sm">
            <summary className="cursor-pointer text-neutral-600">What Linnworks returned (field names, a few rows)</summary>
            <pre className="mt-2 max-h-96 overflow-auto rounded bg-neutral-50 border border-neutral-200 p-3 text-xs">{sample}</pre>
            <button onClick={handleCopy} className="mt-2 text-xs underline text-neutral-500">{copied ? 'Copied' : 'Copy'}</button>
          </details>
        </div>
      )}
    </section>
  );
}

export default function ConnectionsPage() {
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-xl font-semibold">Connections</h1>

      <ProbeCard<LinnworksConnectionTest>
        title="Linnworks — connection"
        blurb="A read-only link to your stock. The test signs in, lists your stock locations and fetches a few stock items — it changes nothing in Linnworks. Owner only."
        button="Test connection"
        run={testLinnworksConnection}
        sampleOf={(r) => ({ server: r.server, locations: r.locations, sampleItems: r.sampleItems })}
        footer={(r) => (r.server ? <div className="text-xs text-neutral-500">Linnworks server: {r.server}</div> : null)}
      />

      <ProbeCard<LinnworksStockTest>
        title="Linnworks — stock details"
        blurb="A closer look at the data the stock features will use: single-unit items (barcode, stock in each location, supplier prices) and one bundle with what it is made of. Also read-only."
        button="Test stock details"
        run={testLinnworksStock}
        sampleOf={(r) => ({ accepted: r.accepted, singles: r.singles, bundle: r.bundle, composition: r.composition })}
        footer={(r) =>
          r.accepted && (r.accepted.items || r.accepted.composition) ? (
            <div className="text-xs text-neutral-500">
              {r.accepted.items && <div>Items request that worked: {r.accepted.items}</div>}
              {r.accepted.composition && <div>Bundle request that worked: {r.accepted.composition}</div>}
            </div>
          ) : null
        }
      />
    </div>
  );
}
