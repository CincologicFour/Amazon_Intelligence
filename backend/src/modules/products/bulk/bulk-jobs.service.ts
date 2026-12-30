import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ProductsService } from '../products.service';
import { buildResultsWorkbook, ParsedAsinFile, ResultRow } from './asin-sheet';

export type BulkJobStatus = 'RUNNING' | 'DONE' | 'FAILED';

interface BulkJob {
  id: string;
  userId: string;
  marketplaceId: string;
  filename: string;
  total: number;
  processed: number;
  status: BulkJobStatus;
  error: string | null;
  createdAt: number;
  result: Buffer | null;
}

const JOB_TTL_MS = 60 * 60 * 1000; // results are kept for 1 hour

/**
 * Runs bulk lookups in the background so a large sheet doesn't hold one HTTP request
 * open for minutes (SP-API pricing is rate-limited to a few requests per minute-ish).
 * Jobs live in memory: fine for a single backend instance; if you later run several
 * instances or restart mid-job, move this to Redis/DB (REDIS_URL is already in .env).
 */
@Injectable()
export class BulkJobsService implements OnModuleDestroy {
  private readonly logger = new Logger(BulkJobsService.name);
  private readonly jobs = new Map<string, BulkJob>();
  private readonly sweeper = setInterval(() => this.sweep(), 10 * 60 * 1000);

  constructor(private readonly products: ProductsService) {
    this.sweeper.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  start(userId: string, parsed: ParsedAsinFile, marketplaceId: string, filename: string) {
    const job: BulkJob = {
      id: randomUUID(),
      userId,
      marketplaceId,
      filename,
      total: parsed.entries.length,
      processed: 0,
      status: 'RUNNING',
      error: null,
      createdAt: Date.now(),
      result: null,
    };
    this.jobs.set(job.id, job);
    void this.run(job, parsed);
    return job;
  }

  /** Returns the job only if it belongs to this user. */
  get(jobId: string, userId: string): BulkJob | undefined {
    const job = this.jobs.get(jobId);
    return job && job.userId === userId ? job : undefined;
  }

  private async run(job: BulkJob, parsed: ParsedAsinFile) {
    try {
      const valid = parsed.entries.filter((e) => e.valid);
      const invalidCount = parsed.entries.length - valid.length;
      job.processed = invalidCount; // invalid rows need no API work

      const lookups = await this.products.lookupMany(
        valid.map((e) => e.asin),
        job.marketplaceId,
        (done) => {
          job.processed = invalidCount + done;
        },
        { useCache: false }, // Buy Box changes minute to minute — always fetch live for bulk runs
      );
      const byAsin = new Map(lookups.map((l) => [l.asin, l]));

      // Keep the user's original row order, invalid entries included.
      const rows: ResultRow[] = parsed.entries.map((e) => {
        if (!e.valid) {
          return { asin: e.asin, input: e.input, status: 'INVALID_ASIN', source: null, row: null, error: 'Not a valid 10-character ASIN' };
        }
        const l = byAsin.get(e.asin)!;
        return { asin: e.asin, input: e.input, status: l.status, source: l.source, row: l.row, error: l.error };
      });

      job.result = await buildResultsWorkbook(rows, job.marketplaceId);
      job.processed = job.total;
      job.status = 'DONE';
    } catch (e) {
      this.logger.error(`Bulk job ${job.id} failed: ${(e as Error).message}`, (e as Error).stack);
      job.status = 'FAILED';
      job.error = 'The bulk lookup failed. Please try again.';
    }
  }

  private sweep() {
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const [id, job] of this.jobs) if (job.createdAt < cutoff) this.jobs.delete(id);
  }
}
