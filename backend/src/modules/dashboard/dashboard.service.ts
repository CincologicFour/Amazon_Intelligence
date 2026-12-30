import { Injectable, Logger } from '@nestjs/common';
import { AccountService, UsageSummary } from '../account/account.service';
import { DashboardTracked, TrackedService } from '../tracked/tracked.service';
import { DashboardInsightsService, InsightCounts } from './dashboard-insights.service';

export interface DashboardSummary {
  tracked: DashboardTracked | null;
  usage: UsageSummary | null;
  insights: InsightCounts | null;
  /** Sections that couldn't be loaded, so the page can say so for that card instead of failing as a whole. */
  errors: { tracked?: string; usage?: string; insights?: string };
}

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly tracked: TrackedService,
    private readonly account: AccountService,
    private readonly insights: DashboardInsightsService,
  ) {}

  /** Each section is loaded independently — a problem in one never blanks the whole dashboard. */
  async summary(userId: string): Promise<DashboardSummary> {
    const [tracked, usage, insights] = await Promise.allSettled([
      this.tracked.dashboardSummary(userId),
      this.account.getUsage(userId),
      this.insights.counts(userId),
    ]);
    const errors: DashboardSummary['errors'] = {};
    const take = <T>(r: PromiseSettledResult<T>, key: 'tracked' | 'usage' | 'insights'): T | null => {
      if (r.status === 'fulfilled') return r.value;
      errors[key] = (r.reason as Error)?.message ?? 'Could not load';
      this.logger.error(`Dashboard ${key} failed: ${errors[key]}`);
      return null;
    };
    return { tracked: take(tracked, 'tracked'), usage: take(usage, 'usage'), insights: take(insights, 'insights'), errors };
  }
}
