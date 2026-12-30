import { Injectable, Logger } from '@nestjs/common';
import { SpApiReportsService } from '../provider/spapi-reports.service';
import { parseMerchantListings } from './listings-report';
import { ApplyListingsResult, TrackedService } from './tracked.service';

export const LISTINGS_REPORT_TYPE = 'GET_MERCHANT_LISTINGS_ALL_DATA';
export const IMPORT_LABEL = 'Amazon listings';
/** A run "in progress" for longer than this is assumed dead (e.g. the server restarted) so a new one may start. */
const STALE_MS = 45 * 60 * 1000;

export interface ImportSummary extends ApplyListingsResult {
  listingsInReport: number;
  active: number;
  inactive: number;
  invalidRows: number;
  duplicateSkus: number;
}

export interface ImportStatus {
  state: 'idle' | 'running' | 'done' | 'failed';
  stage: string;
  startedAt: string | null;
  finishedAt: string | null;
  includeInactive: boolean;
  error: string | null;
  summary: ImportSummary | null;
}

const IDLE: ImportStatus = { state: 'idle', stage: '', startedAt: null, finishedAt: null, includeInactive: false, error: null, summary: null };

/**
 * Imports every listing on your Amazon seller account into Tracked Products, in the background:
 * Amazon builds a report (minutes for a big account), we read it, then bring the watchlist in line with it.
 */
@Injectable()
export class ListingsImportService {
  private readonly logger = new Logger(ListingsImportService.name);
  private status: ImportStatus = { ...IDLE };

  constructor(private readonly reports: SpApiReportsService, private readonly tracked: TrackedService) {}

  getStatus(): ImportStatus {
    return { ...this.status };
  }

  private isRunning(): boolean {
    return this.status.state === 'running' && !!this.status.startedAt && Date.now() - Date.parse(this.status.startedAt) < STALE_MS;
  }

  start(userId: string, opts: { includeInactive: boolean; marketplace?: string }): { started: boolean; reason?: string } {
    if (!this.reports.isConfigured()) {
      return { started: false, reason: 'Importing listings needs the Amazon SP-API connection (AMAZON_DATA_PROVIDER=SPAPI plus the SPAPI_* values).' };
    }
    if (this.isRunning()) return { started: false, reason: 'An import is already running.' };
    this.status = { state: 'running', stage: 'Starting…', startedAt: new Date().toISOString(), finishedAt: null, includeInactive: opts.includeInactive, error: null, summary: null };
    void this.run(userId, opts.includeInactive, opts.marketplace ?? 'UK');
    return { started: true };
  }

  private async run(userId: string, includeInactive: boolean, marketplace: string) {
    const stage = (s: string) => {
      this.status = { ...this.status, stage: s };
    };
    try {
      const text = await this.reports.fetchReport(LISTINGS_REPORT_TYPE, marketplace, { onStage: stage });
      stage('Reading your listings…');
      const parsed = parseMerchantListings(text);
      if (parsed.listings.length === 0) throw new Error('The report came back with no listings.');

      stage(`Updating your watchlist with ${parsed.listings.length.toLocaleString('en-GB')} listings…`);
      const applied = await this.tracked.applyListings(userId, marketplace, parsed.listings, { includeInactive, label: IMPORT_LABEL });
      const active = parsed.listings.filter((l) => l.status === 'ACTIVE' || l.status === null).length;
      const summary: ImportSummary = {
        ...applied,
        listingsInReport: parsed.listings.length,
        active,
        inactive: parsed.listings.length - active,
        invalidRows: parsed.invalidRows,
        duplicateSkus: parsed.duplicateSkus,
      };
      this.status = { ...this.status, state: 'done', stage: 'Done', finishedAt: new Date().toISOString(), summary };
      this.logger.log(`Listings import done: ${JSON.stringify(summary)}`);
    } catch (e) {
      const message = (e as Error).message;
      this.logger.error(`Listings import failed: ${message}`);
      this.status = { ...this.status, state: 'failed', stage: 'Failed', finishedAt: new Date().toISOString(), error: message };
    }
  }
}
