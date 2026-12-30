/** One breakpoint in a "required margin" table: at packed cost <= upTo, use marginPct. */
export interface MarginBracket {
  upTo: number; // use Infinity for the last row
  marginPct: number;
}

/** One row of an editable postage table, same shape as a courier rate card: a weight band -> a price. */
export interface PostageBracket {
  minWeightG: number;
  maxWeightG: number;
  postage: number;
  /** Amazon Prime/FBA rate vs standard. Only Amazon uses this filter — other channels ignore it. */
  isPrime: boolean;
  /** A flat Large Letter rate — when true, minWeightG/maxWeightG are ignored. */
  isLL: boolean;
}

export const CHANNELS = ['amazon', 'ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ChannelSettings {
  enabled: boolean;
  /** Target-margin lookup by packed cost. Ignored if marginOverridePct is set. */
  marginBrackets: MarginBracket[];
  /** If set, use this flat margin % for every price instead of marginBrackets. */
  marginOverridePct: number | null;
  /** If set, use this flat postage cost for every order instead of postageBrackets/the built-in weight brackets. */
  postageOverride: number | null;
  /**
   * Your own editable weight -> postage table (Min/Max Weight, Postage, Is Prime, Large Letter — the
   * same columns as a courier rate card). null means "use the built-in default table for this channel".
   * Ignored if postageOverride is set.
   */
  postageBrackets: PostageBracket[] | null;
  /** Per-unit packaging/consumables cost added to every sale on this channel. */
  packagingCost: number;
  /** Channel's own commission, if the channel charges a simple % of price (null = use the built-in formula for fees/promo). */
  feeRateOverridePct: number | null;
}

export interface GlobalPricingSettings {
  /** VAT rate baked into the selling price (used to get net revenue). */
  vatRatePct: number;
  /** Amazon Prime/FBA postage brackets instead of standard. */
  isPrime: boolean;
  /** Royal Mail Large Letter rate instead of parcel rates. */
  isLL: boolean;
  /** 'general' or 'diy' — only these two change the Amazon referral rate. */
  defaultCategory: 'general' | 'diy';
  /** Skip a channel's price/decision entirely below this row's max sales rank; also drives the Buy Decision. */
  maxSalesRank: number;
}

export interface PricingSettings {
  global: GlobalPricingSettings;
  channels: Record<Channel, ChannelSettings>;
}

const bracket = (rows: [number, number][]): MarginBracket[] =>
  rows.map(([upTo, marginPct]) => ({ upTo: upTo === Infinity ? Infinity : upTo, marginPct }));

/** Defaults ported from the desktop tool's REQUIRED_MARGIN_BRACKETS — your existing business rules. */
export const DEFAULT_MARGIN_BRACKETS: Record<Channel, MarginBracket[]> = {
  tiktok: bracket([
    [0.75, 55], [1, 50], [1.25, 45], [1.5, 40], [2, 35], [2.5, 30], [2.75, 27], [3, 25],
    [3.5, 24], [4, 22], [4.5, 21], [5, 20], [6, 19], [6.5, 18], [Infinity, 17],
  ]),
  amazon: bracket([
    [0.6, 100], [0.75, 85], [0.85, 70], [1, 62], [1.25, 52], [1.5, 46], [1.75, 39], [2, 37],
    [2.25, 29], [2.5, 28], [3, 25], [3.5, 22], [4, 21], [4.5, 18], [5, 18], [6, 16], [Infinity, 15],
  ]),
  ebay: bracket([
    [0.6, 100], [0.75, 85], [0.85, 70], [1, 62], [1.25, 53], [1.5, 47], [2, 40], [2.5, 30],
    [3, 27], [3.5, 24], [4, 23], [4.25, 21], [4.5, 21], [4.75, 20], [5, 20], [5.5, 19], [6, 18],
    [6.5, 17], [Infinity, 16],
  ]),
  bnq: bracket([
    [0.6, 100], [0.75, 85], [0.85, 70], [1, 62], [1.25, 53], [1.5, 47], [2, 40], [2.5, 30],
    [3, 27], [3.5, 24], [4, 23], [4.5, 22], [5, 21], [6, 19], [6.5, 17], [Infinity, 16],
  ]),
  temu: bracket([
    [0.6, 100], [0.75, 85], [0.85, 70], [1, 62], [1.25, 55], [1.5, 50], [2, 42], [2.5, 38],
    [3, 35], [3.5, 35], [4, 35], [4.5, 34], [5, 33], [6, 32], [6.5, 30], [Infinity, 28],
  ]),
  onbuy: bracket([
    // OnBuy has no dedicated table in the original calculator — it reuses "default", same as B&Q.
    [0.75, 78], [0.85, 68], [1, 60], [1.25, 52], [1.5, 45], [2, 40], [2.5, 30], [3, 27],
    [3.5, 24], [4, 23], [4.5, 22], [5, 21], [6, 20], [Infinity, 19],
  ]),
};

const defaultChannel = (channel: Channel): ChannelSettings => ({
  enabled: true,
  marginBrackets: DEFAULT_MARGIN_BRACKETS[channel],
  marginOverridePct: null,
  postageOverride: null,
  postageBrackets: channel === 'tiktok' || channel === 'temu' ? null : defaultPostageBrackets(channel),
  packagingCost: channel === 'tiktok' ? 0 : 0.2,
  feeRateOverridePct: null,
});

/** Seeds the editable postage table from the original calculator's brackets (the ≤£40-item rate), so the
 * table opens pre-filled with your existing numbers — edit rows to match your real current rates. */
function defaultPostageBrackets(channel: Channel): PostageBracket[] {
  const row = (minWeightG: number, maxWeightG: number, postage: number, isPrime: boolean, isLL = false): PostageBracket => ({
    minWeightG, maxWeightG, postage, isPrime, isLL,
  });
  const standard: PostageBracket[] = [
    row(0, 0, 2.03, false, true),
    row(0, 2000, 2.05, false),
    row(2000, 3000, 2.05, false),
    row(3000, 5000, 2.05, false),
    row(5000, 8000, 2.08, false),
    row(8000, 13000, 3.5, false),
    row(13000, 22000, 5.95, false),
  ];
  if (channel !== 'amazon') return standard;
  return [
    ...standard,
    row(0, 0, 2.15, true, true),
    row(0, 2000, 2.15, true),
    row(2000, 3000, 2.15, true),
    row(3000, 5000, 2.15, true),
    row(5000, 7000, 2.2, true),
    row(7000, 13000, 3.7, true),
    row(13000, 18000, 5.3, true),
    row(18000, 22000, 5.95, true),
  ];
}

export function defaultPricingSettings(): PricingSettings {
  return {
    global: { vatRatePct: 20, isPrime: false, isLL: false, defaultCategory: 'general', maxSalesRank: 90000 },
    channels: Object.fromEntries(CHANNELS.map((c) => [c, defaultChannel(c)])) as Record<Channel, ChannelSettings>,
  };
}

/** Fills in any channel/field missing from a partial/older saved settings object with current defaults. */
export function mergeWithDefaults(saved: Partial<PricingSettings> | null | undefined): PricingSettings {
  const d = defaultPricingSettings();
  if (!saved) return d;
  return {
    global: { ...d.global, ...saved.global },
    channels: Object.fromEntries(CHANNELS.map((c) => [c, { ...d.channels[c], ...saved.channels?.[c] }])) as Record<Channel, ChannelSettings>,
  };
}
