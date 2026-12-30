import { ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AmazonDataProvider, BarcodeMatch } from '../../provider/provider.interface';
import { AMAZON_DATA_PROVIDER } from '../../provider/provider.factory';
import { ProductsService } from '../products.service';
import { PricingSettingsService } from '../../pricing/pricing-settings.service';
import { Channel, PricingSettings } from '../../pricing/channel-pricing.types';
import { checkPack, descriptionSimilarity, LOW_SIMILARITY } from './match-checks';
import { parsePackQuantity, parseVolume } from './pack-volume-parser';
import { resolveWeight } from './weight-source';
import { recalcEconomics } from './sourcing-recalc';
import { buildSourcingWorkbook, ParsedSourcingFile, SourcingInputRow, SourcingResultLine } from './sourcing-sheet';

export type SourcingJobStatus = 'RUNNING' | 'DONE' | 'FAILED';

interface SourcingJob {
  id: string;
  userId: string;
  filename: string;
  status: SourcingJobStatus;
  stage: string;
  progress: number; // 0-100
  error: string | null;
  createdAt: number;
  result: Buffer | null;
  /** Kept once DONE so the results view can render/edit rows and downloads can be regenerated after an edit. */
  lines: SourcingResultLine[] | null;
  channels: Channel[];
  maxRank: number;
  marketplaceId: string;
  settings: PricingSettings | null;
}

interface Candidate {
  asin: string;
  matchType: 'ASIN' | 'Barcode' | 'Description';
}

const JOB_TTL_MS = 60 * 60 * 1000;
const MAX_DESCRIPTION_MATCHES = 3;

/** Tweaks for how a run behaves. A single-product search wants to SEE the alternatives, a sheet wants one answer per row. */
export interface ProcessOptions {
  /** Keep every candidate ASIN for a row instead of only the best-matching one. */
  keepAllCandidates?: boolean;
  /** How many description-search hits to consider per row (default 3). */
  maxDescriptionMatches?: number;
}

/**
 * The barcode -> Buy Box -> buy decision pipeline, same shape as the desktop tool you were
 * using: match the row to an ASIN, pull the live Buy Box price and sales rank, calculate
 * what price YOU would need on Amazon (your real margin/postage rules, editable on the
 * Pricing Settings page), and decide BUY / REVIEW / DON'T BUY. Runs in the background;
 * jobs live in memory for 1 hour. Once DONE, Pack/Weight/Cost can be edited in the results
 * view — updateRow() below reruns exactly the same pricing/decision code (via
 * sourcing-recalc.ts) that produced the original numbers, with no Amazon calls needed.
 */
@Injectable()
export class SourcingJobsService implements OnModuleDestroy {
  private readonly logger = new Logger(SourcingJobsService.name);
  private readonly jobs = new Map<string, SourcingJob>();
  private readonly sweeper = setInterval(() => this.sweep(), 10 * 60 * 1000);

  constructor(
    private readonly products: ProductsService,
    private readonly pricingSettings: PricingSettingsService,
    @Inject(AMAZON_DATA_PROVIDER) private readonly provider: AmazonDataProvider,
  ) {
    this.sweeper.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  start(userId: string, parsed: ParsedSourcingFile, marketplaceId: string, maxRankOverride: number | null, filename: string, options: ProcessOptions = {}) {
    const job: SourcingJob = {
      id: randomUUID(),
      userId,
      filename,
      status: 'RUNNING',
      stage: 'Starting',
      progress: 0,
      error: null,
      createdAt: Date.now(),
      result: null,
      lines: null,
      channels: [],
      maxRank: 90000,
      marketplaceId,
      settings: null,
    };
    this.jobs.set(job.id, job);
    void this.run(job, parsed.rows, marketplaceId, maxRankOverride, options);
    return job;
  }

  get(jobId: string, userId: string) {
    const job = this.jobs.get(jobId);
    return job && job.userId === userId ? job : undefined;
  }

  /** Rows for the editable results view. Row order matches the exported Excel exactly. */
  getRows(jobId: string, userId: string): SourcingResultLine[] {
    const job = this.get(jobId, userId);
    if (!job) throw new NotFoundException('Job not found or expired');
    if (job.status !== 'DONE' || !job.lines) throw new ForbiddenException('Results are not ready yet');
    return job.lines;
  }

  /**
   * Applies a Pack/Weight/Cost override to one row and recalculates its price and buy decision —
   * the exact same calculation that produced the original results, just with different inputs.
   * Also regenerates the downloadable Excel so a later download reflects the edit.
   */
  async updateRow(
    jobId: string,
    userId: string,
    rowIndex: number,
    overrides: { packQty?: number; weightG?: number; cost?: number },
  ): Promise<SourcingResultLine> {
    const job = this.get(jobId, userId);
    if (!job) throw new NotFoundException('Job not found or expired');
    if (job.status !== 'DONE' || !job.lines || !job.settings) throw new ForbiddenException('Results are not ready yet');
    const line = job.lines[rowIndex];
    if (!line) throw new NotFoundException('Row not found');
    if (!line.asin) throw new ForbiddenException('This row has no Amazon match to price');

    const packQty = overrides.packQty ?? line.packQty ?? 1;
    const weightG = overrides.weightG ?? line.weightG;
    const cost = overrides.cost ?? line.input.cost;

    const recalced = recalcEconomics({
      cost, packQty, weightG, is4LPlus: line.is4LPlus, buyBoxPrice: line.buyBoxPrice, salesRank: line.salesRank,
      alreadyListed: line.alreadyListed, maxSalesRank: job.maxRank, persistentCautions: line.persistentCautions, settings: job.settings,
    });

    const updated: SourcingResultLine = {
      ...line,
      packQty,
      weightG,
      isDefaultWeight: overrides.weightG !== undefined ? false : line.isDefaultWeight,
      input: { ...line.input, cost },
      edited: {
        pack: line.edited.pack || overrides.packQty !== undefined,
        weight: line.edited.weight || overrides.weightG !== undefined,
        cost: line.edited.cost || overrides.cost !== undefined,
      },
      ...recalced,
    };
    job.lines[rowIndex] = updated;
    job.result = await buildSourcingWorkbook(job.lines, job.marketplaceId, job.maxRank, job.channels);
    return updated;
  }

  /** Exposed for tests — runs the whole pipeline and returns the result lines + which channels were priced. */
  async process(
    rows: SourcingInputRow[],
    marketplaceId: string,
    settings: PricingSettings,
    report: (stage: string, pct: number) => void = () => undefined,
    options: ProcessOptions = {},
  ): Promise<{ lines: SourcingResultLine[]; channels: Channel[] }> {
    const notes = new Map<SourcingInputRow, string[]>();
    const addNote = (r: SourcingInputRow, n: string) => notes.set(r, [...(notes.get(r) ?? []), n]);

    // ---------- 1. match rows to ASINs
    report('Matching products on Amazon', 2);
    const candidates = new Map<SourcingInputRow, Candidate[]>();

    const barcodeRows = rows.filter((r) => !r.asin && r.barcode);
    let barcodeMatches = new Map<string, BarcodeMatch>();
    if (barcodeRows.length > 0) {
      if (!this.provider.findAsinsByBarcodes) {
        barcodeRows.forEach((r) => addNote(r, 'Barcode search needs AMAZON_DATA_PROVIDER=SPAPI'));
      } else {
        const unique = new Map(barcodeRows.map((r) => [r.barcode!.code, r.barcode!]));
        barcodeMatches = await this.provider.findAsinsByBarcodes([...unique.values()], marketplaceId);
      }
    }
    report('Matching products on Amazon', 12);

    let done = 0;
    for (const r of rows) {
      const found: Candidate[] = [];
      if (r.asin) {
        found.push({ asin: r.asin, matchType: 'ASIN' });
      } else {
        if (r.barcodeRaw && !r.barcode) addNote(r, `Barcode "${r.barcodeRaw}" is not a valid EAN/UPC (check digit fails)`);
        const m = r.barcode ? barcodeMatches.get(r.barcode.code) : undefined;
        if (m?.error) addNote(r, `Barcode search failed: ${m.error}`);
        m?.asins.forEach((asin) => found.push({ asin, matchType: 'Barcode' }));
        if (m && m.asins.length > 1) addNote(r, `Barcode matches ${m.asins.length} ASINs — check which one you're buying`);

        if (found.length === 0 && r.description) {
          try {
            const hits = await this.provider.searchProducts(r.description.slice(0, 100), marketplaceId);
            hits.slice(0, options.maxDescriptionMatches ?? MAX_DESCRIPTION_MATCHES).forEach((h) => found.push({ asin: h.asin, matchType: 'Description' }));
          } catch (e) {
            addNote(r, `Description search failed: ${(e as Error).message}`);
          }
        }
      }
      candidates.set(r, found);
      report('Matching products on Amazon', 12 + Math.round((++done / rows.length) * 18));
    }

    // Duplicate-ASIN detection: if two rows land on the same ASIN, at least one probably matched
    // wrong — both get a caution rather than either being trusted blindly.
    const asinRowCount = new Map<string, number>();
    for (const cands of candidates.values()) for (const c of cands) asinRowCount.set(c.asin, (asinRowCount.get(c.asin) ?? 0) + 1);

    // ---------- 2. live prices + rank
    const uniqueAsins = [...new Set([...candidates.values()].flat().map((c) => c.asin))];
    report('Fetching Buy Box prices and sales ranks', 30);
    const lookups = uniqueAsins.length
      ? await this.products.lookupMany(
          uniqueAsins,
          marketplaceId,
          (n) => report('Fetching Buy Box prices and sales ranks', 30 + Math.round((n / uniqueAsins.length) * 50)),
          { useCache: false },
        )
      : [];
    const byAsin = new Map(lookups.map((l) => [l.asin, l]));

    // ---------- 3. price it at YOUR margin rules + decide
    report('Calculating your Amazon price', 85);
    const lines: SourcingResultLine[] = [];
    const enabledChannels = (Object.keys(settings.channels) as Channel[]).filter((c) => settings.channels[c].enabled);
    const noEdit = { pack: false, weight: false, cost: false };

    for (const r of rows) {
      const cands = candidates.get(r) ?? [];
      const baseNotes = notes.get(r) ?? [];

      if (cands.length === 0) {
        lines.push(unmatchedLine(r, baseNotes.length ? baseNotes : ['No Amazon match found — check manually']));
        continue;
      }

      // Lines for every candidate ASIN this row matched — if there's more than one (ambiguous
      // barcode, or up to 3 description-search guesses), only the best is kept below.
      const candidateLines: SourcingResultLine[] = [];

      for (const c of cands) {
        const look = byAsin.get(c.asin);
        const product = look?.row ?? null;
        const cautions = [...baseNotes];

        if (!product) {
          candidateLines.push({
            input: r, matchType: c.matchType, asin: c.asin, title: null, matchSimilarityPct: null, packQty: null, weightG: null,
            isDefaultWeight: false, postageCost: null, salesRank: null, buyBoxPrice: null, ourPrice: null, gapVsBuyBox: null, alreadyListed: 'Unknown',
            is4LPlus: false, persistentCautions: cautions, edited: noEdit,
            win: 'UNKNOWN', winReason: look?.error ?? 'Could not load product data', buyDecision: 'REVIEW',
            buyReason: look?.error ?? 'Could not load product data', checkBeforeBuying: cautions, weightSource: null, channelPrices: {},
          });
          continue;
        }

        const title: string | null = product.title ?? null;
        const brand: string | null = product.brand ?? null;
        const attributes = product.raw_provider_data?.attributes;
        const ourPackParse = parsePackQuantity(r.description);
        const packCheck = checkPack(ourPackParse.quantity, !!ourPackParse.matchedPattern, title);
        const packQty = packCheck.resolvedPack;
        const volume = parseVolume(r.description, packQty);
        const is4LPlus = volume.is4LPlus ?? false;
        const weight = resolveWeight(attributes, r.description, title, packQty);

        let matchSimilarityPct: number | null = null;
        if (r.description && title) {
          matchSimilarityPct = Math.round(descriptionSimilarity(r.description, title, brand) * 100);
          if (matchSimilarityPct < LOW_SIMILARITY * 100) {
            cautions.push(`Match looks uncertain (only ${matchSimilarityPct}% of your description matches the Amazon listing) — verify it`);
          }
        }
        if (packCheck.note) cautions.push(packCheck.note);
        if ((asinRowCount.get(c.asin) ?? 0) > 1) cautions.push('Another row in this file also matched this ASIN — check both');
        if (weight.uncertain) cautions.push(`Weight estimate (${weight.grams}g) is close to a postage-rate boundary — worth confirming`);
        if (weight.source) cautions.push(...(weight.source.startsWith('Estimated') ? [`Weight source: ${weight.source}`] : []));

        const digest = product.raw_provider_data?.competitive_summary_digest;
        const buyBoxPrice: number | null = product.current_buy_box ?? digest?.lowestNewPrice ?? null;
        const salesRank: number | null = product.current_sales_rank ?? null;
        // Whether YOU currently have an active offer on this ASIN — needs SPAPI_SELLER_ID set.
        const alreadyListed: 'Yes' | 'No' | 'Unknown' = !digest || digest.buyBoxStatus === 'UNKNOWN' ? 'Unknown' : digest.ourPrice !== null ? 'Yes' : 'No';

        // Cost price is per SINGLE unit; the calculator multiplies it by pack size to get the packed
        // cost (same as your existing calc_engine.py), never the other way round and never applied to
        // the selling price itself — pack size only scales cost and weight going IN to the calculation.
        const recalced = recalcEconomics({
          cost: r.cost, packQty, weightG: weight.grams, is4LPlus, buyBoxPrice, salesRank, alreadyListed,
          maxSalesRank: settings.global.maxSalesRank, persistentCautions: cautions, settings,
        });

        candidateLines.push({
          input: r, matchType: c.matchType, asin: c.asin, title, matchSimilarityPct, packQty, weightG: weight.grams,
          isDefaultWeight: weight.isDefault, salesRank, buyBoxPrice, alreadyListed, is4LPlus, persistentCautions: cautions, edited: noEdit,
          weightSource: weight.source, ...recalced,
        });
      }

      lines.push(...(options.keepAllCandidates ? candidateLines : pickBestCandidate(candidateLines)));
    }
    return { lines, channels: enabledChannels };
  }

  private async run(job: SourcingJob, rows: SourcingInputRow[], marketplaceId: string, maxRankOverride: number | null, options: ProcessOptions) {
    try {
      const settings = await this.pricingSettings.get(job.userId);
      if (maxRankOverride !== null) settings.global.maxSalesRank = maxRankOverride;

      const { lines, channels } = await this.process(
        rows,
        marketplaceId,
        settings,
        (stage, pct) => {
          job.stage = stage;
          job.progress = Math.min(99, pct);
        },
        options,
      );
      job.stage = 'Building spreadsheet';
      job.lines = lines;
      job.channels = channels;
      job.maxRank = settings.global.maxSalesRank;
      job.settings = settings;
      job.result = await buildSourcingWorkbook(lines, marketplaceId, settings.global.maxSalesRank, channels);
      job.progress = 100;
      job.stage = 'Done';
      job.status = 'DONE';
    } catch (e) {
      this.logger.error(`Sourcing job ${job.id} failed: ${(e as Error).message}`, (e as Error).stack);
      job.status = 'FAILED';
      job.error = 'The sourcing check failed. Please try again.';
    }
  }

  private sweep() {
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const [id, job] of this.jobs) if (job.createdAt < cutoff) this.jobs.delete(id);
  }
}

/**
 * When one input row matched more than one ASIN (an ambiguous barcode, or up to 3 description-
 * search guesses), keep only the single best one — the highest "Match %" against your
 * description — instead of outputting a row per candidate. If none of them have a Match %
 * (no description was given to compare against, so there's no way to rank them), all candidates
 * are kept as before, since picking one would just be a coin flip.
 */
function pickBestCandidate(candidateLines: SourcingResultLine[]): SourcingResultLine[] {
  if (candidateLines.length <= 1) return candidateLines;
  if (!candidateLines.some((l) => l.matchSimilarityPct !== null)) return candidateLines;

  let best = candidateLines[0];
  for (const l of candidateLines) if ((l.matchSimilarityPct ?? -1) > (best.matchSimilarityPct ?? -1)) best = l;

  const dropped = candidateLines.filter((l) => l !== best && l.asin);
  if (dropped.length === 0) return [best];

  const note = `${dropped.length} other possible match${dropped.length > 1 ? 'es' : ''} found and dropped for a lower match % (${dropped
    .map((l) => `${l.asin} ${l.matchSimilarityPct ?? '?'}%`)
    .join(', ')})`;
  return [{ ...best, persistentCautions: [...best.persistentCautions, note], checkBeforeBuying: [...best.checkBeforeBuying, note] }];
}

function unmatchedLine(r: SourcingInputRow, reasons: string[]): SourcingResultLine {
  return {
    input: r, matchType: null, asin: null, title: null, matchSimilarityPct: null, packQty: null, weightG: null,
    isDefaultWeight: false, postageCost: null, salesRank: null, buyBoxPrice: null, ourPrice: null, gapVsBuyBox: null, alreadyListed: 'Unknown',
    is4LPlus: false, persistentCautions: [], edited: { pack: false, weight: false, cost: false },
    win: 'UNKNOWN', winReason: reasons.join('; '), buyDecision: 'REVIEW', buyReason: reasons.join('; '),
    checkBeforeBuying: [], weightSource: null, channelPrices: {},
  };
}