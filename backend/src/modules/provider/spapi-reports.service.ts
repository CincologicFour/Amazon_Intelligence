import { Injectable, Logger } from '@nestjs/common';
import { gunzipSync } from 'zlib';
import { SpApiAuthService } from './spapi-auth.service';
import { getSpApiMarketplace } from './spapi-marketplaces';

const REPORTS_PATH = '/reports/2021-06-30';

export interface FetchReportOptions {
  /** Called with a short human-readable description of what's happening, for a progress display. */
  onStage?: (stage: string) => void;
  /** How often to ask Amazon whether the report is ready (default 15s). */
  pollMs?: number;
  /** Give up waiting after this long (default 30 min). */
  timeoutMs?: number;
  /** Base delay before retrying a throttled request (default 2s, doubling each time). */
  retryBaseMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Asks Amazon's Reports API for a report and returns its text: request it, wait for Amazon to build it
 * (minutes for a big account), then download and decompress it. Used to import your listings.
 */
@Injectable()
export class SpApiReportsService {
  private readonly logger = new Logger(SpApiReportsService.name);

  constructor(private readonly auth: SpApiAuthService) {}

  isConfigured(): boolean {
    return this.auth.isConfigured();
  }

  async fetchReport(reportType: string, marketplaceCode: string, opts: FetchReportOptions = {}): Promise<string> {
    const mp = getSpApiMarketplace(marketplaceCode);
    const pollMs = opts.pollMs ?? 15_000;
    const deadline = Date.now() + (opts.timeoutMs ?? 30 * 60_000);

    opts.onStage?.('Asking Amazon to build your listings report…');
    const created = await this.call<{ reportId: string }>(mp.endpoint, 'POST', `${REPORTS_PATH}/reports`, { reportType, marketplaceIds: [mp.marketplaceId] }, opts);

    let documentId: string | undefined;
    for (;;) {
      const report = await this.call<{ processingStatus: string; reportDocumentId?: string }>(mp.endpoint, 'GET', `${REPORTS_PATH}/reports/${created.reportId}`, undefined, opts);
      if (report.processingStatus === 'DONE') {
        documentId = report.reportDocumentId;
        break;
      }
      if (report.processingStatus === 'CANCELLED' || report.processingStatus === 'FATAL') {
        throw new Error(
          report.processingStatus === 'CANCELLED'
            ? 'Amazon cancelled the report (it usually does that when there is nothing to report for this marketplace).'
            : 'Amazon could not build the report (status FATAL). Try again in a few minutes.',
        );
      }
      if (Date.now() > deadline) throw new Error('Amazon took too long to build the report. Try again later.');
      opts.onStage?.(`Amazon is building the report (${report.processingStatus.toLowerCase().replace(/_/g, ' ')})…`);
      await sleep(pollMs);
    }
    if (!documentId) throw new Error('Amazon finished the report but did not return a document to download.');

    opts.onStage?.('Downloading the report…');
    const doc = await this.call<{ url: string; compressionAlgorithm?: string }>(mp.endpoint, 'GET', `${REPORTS_PATH}/documents/${documentId}`, undefined, opts);
    return this.download(doc.url, doc.compressionAlgorithm);
  }

  private async call<T>(endpoint: string, method: 'GET' | 'POST', path: string, body: unknown, opts: FetchReportOptions): Promise<T> {
    const base = opts.retryBaseMs ?? 2000;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${endpoint}${path}`, {
        method,
        headers: { 'x-amz-access-token': await this.auth.getAccessToken(), 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) return (await res.json()) as T;

      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const wait = base * 2 ** attempt;
        this.logger.warn(`Amazon reports ${method} ${path} returned ${res.status}; retry ${attempt + 1}/4 in ${wait}ms`);
        await sleep(wait);
        continue;
      }
      let detail = '';
      try {
        const json: any = await res.json();
        detail = json?.errors?.[0]?.message ?? json?.errors?.[0]?.code ?? '';
      } catch {
        /* no body */
      }
      if (res.status === 403) {
        throw new Error(
          "Amazon refused the request (403). Your SP-API app needs the 'Product Listing' or 'Inventory and Order Tracking' role, and the refresh token must be re-authorised after the role is added." +
            (detail ? ` Amazon said: ${detail}` : ''),
        );
      }
      throw new Error(`Amazon reports ${method} ${path} failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
    }
  }

  private async download(url: string, compression?: string): Promise<string> {
    const res = await fetch(url, { signal: AbortSignal.timeout(5 * 60_000) });
    if (!res.ok) throw new Error(`Could not download the report from Amazon (HTTP ${res.status}).`);
    let buf: Buffer = Buffer.from(await res.arrayBuffer());
    if (compression?.toUpperCase() === 'GZIP') buf = gunzipSync(buf);
    // Amazon's flat files are usually UTF-8, but some are Windows-1252 — the download says which.
    const charset = /charset=([^;\s]+)/i.exec(res.headers.get('content-type') ?? '')?.[1]?.replace(/"/g, '') ?? 'utf-8';
    try {
      return new TextDecoder(charset).decode(buf);
    } catch {
      return new TextDecoder('utf-8').decode(buf);
    }
  }
}
