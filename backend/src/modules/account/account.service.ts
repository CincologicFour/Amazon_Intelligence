import { Inject, Injectable } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../../common/supabase.provider';
import { MeteredAction } from '../../common/usage-quota.guard';

const AI_ACTIONS: MeteredAction[] = ['AI_ANALYSIS', 'LISTING_OPTIMIZATION'];
const ALL_ACTIONS: MeteredAction[] = [
  'ASIN_LOOKUP', 'PRODUCT_ANALYSIS', 'AI_ANALYSIS', 'LISTING_OPTIMIZATION', 'KEYWORD_ANALYSIS', 'PRODUCT_FINDER',
];

export interface UsageSummary {
  plan: string;
  periodStart: string;
  periodEnd: string;
  limits: { asinLookups: number; aiAnalyses: number };
  used: { asinLookups: number; aiAnalyses: number };
  byAction: Record<MeteredAction, number>;
}

export interface AiHistoryEntry {
  id: string;
  analysisType: string;
  model: string;
  createdAt: string;
  expiresAt: string;
  asin: string | null;
  productTitle: string | null;
  summary: string | null;
}

/** Powers the Usage and AI Analysis History pages — reads tables that every lookup/AI call
 * already writes to (usage_records, ai_analyses), so nothing new needs to be tracked. */
@Injectable()
export class AccountService {
  constructor(@Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient) {}

  async getUsage(userId: string): Promise<UsageSummary> {
    const { data: profile } = await this.supabase.from('profiles').select('plan').eq('id', userId).single();
    const plan = profile?.plan ?? 'FREE';
    const { data: limits } = await this.supabase.from('plan_limits').select('*').eq('plan', plan).single();

    const periodStart = new Date();
    periodStart.setDate(1);
    periodStart.setHours(0, 0, 0, 0);
    const periodEnd = new Date(periodStart);
    periodEnd.setMonth(periodEnd.getMonth() + 1);

    const { data: rows } = await this.supabase
      .from('usage_records')
      .select('action')
      .eq('user_id', userId)
      .gte('created_at', periodStart.toISOString());

    const byAction = Object.fromEntries(ALL_ACTIONS.map((a) => [a, 0])) as Record<MeteredAction, number>;
    for (const row of rows ?? []) {
      const action = row.action as MeteredAction;
      if (action in byAction) byAction[action]++;
    }

    const usedAsinLookups = ALL_ACTIONS.filter((a) => !AI_ACTIONS.includes(a)).reduce((sum, a) => sum + byAction[a], 0);
    const usedAiAnalyses = AI_ACTIONS.reduce((sum, a) => sum + byAction[a], 0);

    return {
      plan,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      limits: { asinLookups: limits?.asin_lookups_per_month ?? 0, aiAnalyses: limits?.ai_analyses_per_month ?? 0 },
      used: { asinLookups: usedAsinLookups, aiAnalyses: usedAiAnalyses },
      byAction,
    };
  }

  async getAiHistory(userId: string, limit = 50): Promise<AiHistoryEntry[]> {
    const { data, error } = await this.supabase
      .from('ai_analyses')
      .select('id, analysis_type, model, created_at, expires_at, response, products(asin, title)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(`Could not load AI history: ${error.message}`);

    return (data ?? []).map((row: any) => ({
      id: row.id,
      analysisType: row.analysis_type,
      model: row.model,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      asin: row.products?.asin ?? null,
      productTitle: row.products?.title ?? null,
      summary: extractSummary(row.analysis_type, row.response),
    }));
  }
}

/** Every analysis type has a different JSON shape — pull whatever's most useful to show in a list row. */
function extractSummary(type: string, response: any): string | null {
  if (!response) return null;
  if ((type === 'PRODUCT_ANALYSIS' || type === 'LISTING_OPTIMIZATION') && typeof response.summary === 'string') return response.summary;
  if (type === 'IMAGE_ANALYSIS' && Array.isArray(response.images)) {
    return `${response.images.length} image(s) reviewed — score ${response.overall_score ?? '?'}`;
  }
  if (type === 'APLUS_CONTENT' && typeof response?.optimized_content?.title === 'string') return response.optimized_content.title;
  return null;
}