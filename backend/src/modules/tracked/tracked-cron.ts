
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Injectable,
  Logger,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { timingSafeEqual } from 'crypto';
import { ListingsImportService } from './listings-import.service';
import { TrackedService } from './tracked.service';

/**
 * In-process daily refresh.
 * Set TRACKING_CRON_ENABLED=false to disable it.
 */
@Injectable()
export class TrackedScheduler {
  private readonly logger = new Logger(TrackedScheduler.name);

  constructor(
    private readonly tracked: TrackedService,
    private readonly config: ConfigService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_6AM, {
    timeZone: 'Europe/London',
  })
  async daily(): Promise<void> {
    if (
      this.config.get<string>('TRACKING_CRON_ENABLED') === 'false'
    ) {
      this.logger.log('Daily tracking refresh is disabled.');
      return;
    }

    if (this.tracked.isRefreshing()) {
      this.logger.log(
        'Daily tracking refresh skipped: refresh already running.',
      );
      return;
    }

    this.logger.log('Starting daily tracking refresh.');

    try {
      await this.tracked.refreshAll();
      this.logger.log('Daily tracking refresh completed.');
    } catch (error: unknown) {
      this.logger.error(
        'Daily tracking refresh failed.',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

/**
 * External cron endpoint for cron-job.org.
 *
 * Request:
 * POST /api/cron/tracked-refresh
 *
 * Required header:
 * x-cron-secret: <your CRON_SECRET environment variable>
 *
 * The refresh runs in the background so the HTTP response stays small.
 */
@Controller('api/cron')
export class TrackedCronController {
  private readonly logger = new Logger(TrackedCronController.name);

  constructor(
    private readonly tracked: TrackedService,
    private readonly config: ConfigService,
    private readonly imports: ListingsImportService,
  ) {}

  private checkSecret(provided?: string): void {
    const expected = this.config.get<string>('CRON_SECRET');
    if (!expected || !provided || !safeEqual(provided, expected)) {
      throw new ForbiddenException('Invalid cron secret');
    }
  }

  @Post('tracked-refresh')
  @HttpCode(202)
  async run(
    @Headers('x-cron-secret') provided?: string,
  ): Promise<{ success: boolean; started: boolean; queued: number; message: string }> {
    this.checkSecret(provided);

    this.logger.log('External cron requested tracking refresh.');

    // Reports what really happened (how many were queued, or why nothing was) and throws if the
    // watchlist can't even be read, so a broken setup shows as a failed cron run, not a fake success.
    const result = await this.tracked.startRefreshAll();

    const message = result.alreadyRunning
      ? 'Refresh already running'
      : result.started
        ? `Tracking refresh started for ${result.queued} ASIN(s)`
        : (result.reason ?? 'Nothing to refresh');

    this.logger.log(`External cron result: ${message}`);

    return { success: true, started: result.started, queued: result.queued, message };
  }

  /**
   * Daily sync of your Amazon listings into Tracked Products (new listings added, stock/price/status refreshed).
   * Needs LISTINGS_IMPORT_USER_ID: your user id from Supabase → Authentication → Users, i.e. whose watchlist to fill.
   * Only active listings are imported this way; use the button on the Tracked Products page to include inactive ones.
   */
  @Post('listings-import')
  @HttpCode(202)
  importListings(@Headers('x-cron-secret') provided?: string): { success: boolean; started: boolean; message: string } {
    this.checkSecret(provided);
    const userId = this.config.get<string>('LISTINGS_IMPORT_USER_ID')?.trim();
    if (!userId) {
      throw new BadRequestException('LISTINGS_IMPORT_USER_ID is not set, so there is no watchlist to import into. Set it to your user id (Supabase → Authentication → Users).');
    }
    const result = this.imports.start(userId, { includeInactive: false });
    const message = result.started ? 'Listings import started' : (result.reason ?? 'Not started');
    this.logger.log(`External cron listings import: ${message}`);
    return { success: true, started: result.started, message };
  }
}

/**
 * Constant-time comparison for the cron secret.
 */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');

  return (
    ab.length === bb.length &&
    timingSafeEqual(ab, bb)
  );
}