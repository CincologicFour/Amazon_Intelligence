import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from './supabase.provider';

export class QuotaExceededError extends HttpException {
  constructor(action: string, limit: number, bulk?: { used: number; requested: number }) {
    const message = bulk
      ? `This upload needs ${bulk.requested} ${action} credits but only ${Math.max(limit - bulk.used, 0)} of your monthly ${limit} remain.`
      : `Monthly limit of ${limit} for ${action} reached.`;
    super({ error: { code: 'QUOTA_EXCEEDED', message } }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export type MeteredAction =
  | 'ASIN_LOOKUP'
  | 'PRODUCT_ANALYSIS'
  | 'AI_ANALYSIS'
  | 'LISTING_OPTIMIZATION'
  | 'KEYWORD_ANALYSIS'
  | 'PRODUCT_FINDER';

/**
 * Enforces per-plan monthly limits (§40) before a metered action runs.
 * Reads plan_limits + counts usage_records for the current calendar month.
 *
 * Nest guards resolved via @UseGuards() are instantiated by the DI container,
 * so the metered action can't be a constructor arg passed at the call site.
 * Use `forAction('ASIN_LOOKUP')` below to get a per-action guard class instead:
 *
 *   @UseGuards(SupabaseAuthGuard, forAction('ASIN_LOOKUP'))
 */
@Injectable()
export class UsageQuotaGuard implements CanActivate {
  protected readonly action: MeteredAction = 'ASIN_LOOKUP';

  constructor(@Inject(SUPABASE_CLIENT) private readonly supabase: SupabaseClient) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const userId = req.user?.id;
    if (!userId) return true; // SupabaseAuthGuard must run first and reject unauthenticated requests
    await consumeUsage(this.supabase, userId, this.action, 1);
    return true;
  }
}

/**
 * Checks the user's monthly limit for `action` and records `units` usage rows.
 * Throws QuotaExceededError if that many units don't fit in what's left this month.
 * Used by the guard (1 unit per request) and by bulk upload (1 unit per ASIN).
 */
export async function consumeUsage(
  supabase: SupabaseClient,
  userId: string,
  action: MeteredAction,
  units: number,
): Promise<void> {
  const { data: profile } = await supabase.from('profiles').select('plan').eq('id', userId).single();
  const plan = profile?.plan ?? 'FREE';

  const { data: limits } = await supabase.from('plan_limits').select('*').eq('plan', plan).single();

  const limitField =
    action === 'AI_ANALYSIS' || action === 'LISTING_OPTIMIZATION' ? 'ai_analyses_per_month' : 'asin_lookups_per_month';
  const limit = limits?.[limitField] ?? 0;

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const { count } = await supabase
    .from('usage_records')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('action', action)
    .gte('created_at', monthStart.toISOString());

  const used = count ?? 0;
  if (used + units > limit) {
    throw new QuotaExceededError(action, limit, units > 1 ? { used, requested: units } : undefined);
  }

  // Record usage optimistically; a failed downstream call is an acceptable
  // trade-off vs. a race condition that lets usage slip past the limit.
  const rows = Array.from({ length: units }, () => ({ user_id: userId, action, credits: 1 }));
  await supabase.from('usage_records').insert(rows);
}

/** Returns a concrete guard class bound to a specific metered action. */
export function forAction(action: MeteredAction) {
  @Injectable()
  class ScopedUsageQuotaGuard extends UsageQuotaGuard {
    protected readonly action = action;
  }
  return ScopedUsageQuotaGuard;
}
