'use client';

import { useState } from 'react';
import { getAiProductAnalysis, ListingAnalysis, OpportunityScore } from '../../../lib/api-client';

const PRIORITY_STYLES: Record<string, string> = {
  HIGH: 'bg-red-50 text-red-700 border-red-200',
  MEDIUM: 'bg-amber-50 text-amber-700 border-amber-200',
  LOW: 'bg-neutral-50 text-neutral-600 border-neutral-200',
};

export default function AiProductAnalysisPage() {
  const [asin, setAsin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [score, setScore] = useState<OpportunityScore | null>(null);
  const [analysis, setAnalysis] = useState<ListingAnalysis | null>(null);

  async function handleAnalyze() {
    if (!asin.trim()) return;
    setError(null);
    setScore(null);
    setAnalysis(null);
    setLoading(true);
    try {
      const targetAsin = asin.trim().toUpperCase();
      const result = await getAiProductAnalysis(targetAsin, 'UK');
      setScore(result.opportunityScore);
      setAnalysis(result.analysis);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold mb-1">AI Product Analysis</h1>
      <p className="text-sm text-neutral-500 mb-6">
        The Opportunity Score below is computed deterministically — the AI never recalculates it,
        only explains what&apos;s driving it and what to watch for.
      </p>

      <div className="flex gap-2 mb-6">
        <input
          value={asin}
          onChange={(e) => setAsin(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAnalyze()}
          placeholder="e.g. B0GGT5PBKK"
          className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          onClick={handleAnalyze}
          disabled={loading || !asin.trim()}
          className="rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50"
        >
          {loading ? 'Analyzing…' : 'Analyze'}
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 text-red-700 text-sm p-3 mb-4">{error}</div>
      )}

      {score && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <div className="font-medium text-sm">Opportunity Score (deterministic)</div>
            {score.overallScore != null ? (
              <div className="text-2xl font-semibold">
                {score.overallScore}
                <span className="text-sm text-neutral-400">/100</span>
              </div>
            ) : (
              <div className="text-sm text-neutral-400">Not enough data</div>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {score.components.map((c) => (
              <div key={c.label} className="rounded-md bg-neutral-50 p-3">
                <div className="text-xs text-neutral-400">{c.label}</div>
                <div className="text-lg font-semibold">
                  {c.available ? c.score : <span className="text-sm text-neutral-400 font-normal">N/A</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {analysis && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="font-medium text-sm mb-2">AI Interpretation</div>
          <p className="text-sm mb-4">{analysis.summary}</p>

          {analysis.strengths.length > 0 && (
            <div className="mb-4">
              <div className="text-xs font-medium text-neutral-500 mb-1">Strengths</div>
              <ul className="text-sm list-disc list-inside space-y-0.5">
                {analysis.strengths.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}

          {analysis.weaknesses.length > 0 && (
            <div className="mb-4">
              <div className="text-xs font-medium text-neutral-500 mb-1">Weaknesses / Risks</div>
              <ul className="text-sm list-disc list-inside space-y-0.5">
                {analysis.weaknesses.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {analysis.recommendations.length > 0 && (
            <div>
              <div className="text-xs font-medium text-neutral-500 mb-2">Recommendations</div>
              <div className="space-y-2">
                {analysis.recommendations.map((r, i) => (
                  <div key={i} className={`rounded-md border p-2 text-sm ${PRIORITY_STYLES[r.priority]}`}>
                    <div className="font-medium">
                      [{r.priority}] {r.issue}
                    </div>
                    <div className="text-xs mt-1">{r.suggested_action}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
