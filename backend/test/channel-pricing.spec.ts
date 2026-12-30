import { calculateChannelPrices } from '../src/modules/pricing/channel-pricing.calc';
import { defaultPricingSettings } from '../src/modules/pricing/channel-pricing.types';

// Ground truth captured by running the ORIGINAL calc_engine.py directly (see chat) —
// [cost, pack, weightGrams, isLL, category, isPrime, is4LPlus] -> per-channel {price, marginPct}
const CASES: [number, number, number, boolean, 'general' | 'diy', boolean, boolean, Record<string, [number, number]>][] = [
  [2.5, 1, 300, false, 'general', false, false, { amazon: [7.25, 28.0], ebay: [8.26, 30.02], bnq: [8.05, 30.03], tiktok: [4.37, 29.93], temu: [4.05, 38.0], onbuy: [8.05, 30.03] }],
  [0.8, 12, 2200, false, 'general', true, false, { amazon: [19.69, 15.06], ebay: [19.63, 15.99], bnq: [19.59, 16.01], tiktok: [15.11, 17.0], temu: [12.89, 28.02], onbuy: [20.01, 18.99] }],
  [5.0, 1, 5000, false, 'diy', false, false, { amazon: [11.63, 17.99], ebay: [12.32, 20.03], bnq: [12.15, 21.05], tiktok: [8.07, 19.97], temu: [7.25, 33.0], onbuy: [12.15, 21.05] }],
  [1.2, 6, 8500, true, 'general', false, false, { amazon: [15.45, 15.02], ebay: [15.64, 16.01], bnq: [15.49, 16.04], tiktok: [11.33, 16.97], temu: [9.82, 28.06], onbuy: [15.8, 18.98] }],
  [3.0, 1, 15000, false, 'general', false, true, { amazon: [16.09, 24.89], ebay: [16.25, 27.04], bnq: [16.11, 26.95], tiktok: [5.04, 24.88], temu: [4.65, 35.0], onbuy: [16.11, 26.95] }],
];

describe('calculateChannelPrices — matches the original PHP-ported calc_engine.py exactly', () => {
  it.each(CASES)('cost=%p pack=%p weight=%p isLL=%p cat=%p prime=%p is4L=%p', (cost, pack, weight, isLL, category, isPrime, is4LPlus, expected) => {
    const settings = defaultPricingSettings();
    settings.global.isLL = isLL;
    settings.global.isPrime = isPrime;
    settings.global.defaultCategory = category;
    const results = calculateChannelPrices(cost, pack, weight, is4LPlus, settings);
    const byChannel = Object.fromEntries(results.map((r) => [r.channel, r]));
    for (const [channel, [price, marginPct]] of Object.entries(expected)) {
      expect(byChannel[channel].price).toBeCloseTo(price, 2);
      expect(byChannel[channel].marginPct).toBeCloseTo(marginPct, 1);
    }
  });
});

describe('overrides', () => {
  it('marginOverridePct replaces the bracket lookup', () => {
    const settings = defaultPricingSettings();
    settings.channels.amazon.marginOverridePct = 40;
    for (const c of ['ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    const [r] = calculateChannelPrices(2.5, 1, 300, false, settings);
    expect(r.channel).toBe('amazon');
    expect(r.marginPct).toBeCloseTo(40, 0);
  });

  it('postageOverride is used verbatim instead of weight brackets', () => {
    const settings = defaultPricingSettings();
    settings.channels.amazon.postageOverride = 1.0;
    const results = calculateChannelPrices(2.5, 1, 300, false, settings);
    expect(results.find((r) => r.channel === 'amazon')!.breakdown.postage).toBe(1);
  });

  it('a disabled channel is left out entirely', () => {
    const settings = defaultPricingSettings();
    settings.channels.temu.enabled = false;
    const results = calculateChannelPrices(2.5, 1, 300, false, settings);
    expect(results.find((r) => r.channel === 'temu')).toBeUndefined();
  });

  it('feeRateOverridePct replaces the built-in fee formula', () => {
    const settings = defaultPricingSettings();
    settings.channels.ebay.feeRateOverridePct = 10;
    const results = calculateChannelPrices(2.5, 1, 300, false, settings);
    const ebay = results.find((r) => r.channel === 'ebay')!;
    expect(ebay.breakdown.channelFees).toBeCloseTo(ebay.price * 0.1, 2);
    expect(ebay.breakdown.adFees).toBe(0);
  });
});

describe('custom postage brackets (editable table, per channel)', () => {
  const table = [
    { minWeightG: 0, maxWeightG: 0, postage: 1.5, isPrime: false, isLL: true },
    { minWeightG: 0, maxWeightG: 1000, postage: 2.0, isPrime: false, isLL: false },
    { minWeightG: 1000, maxWeightG: 5000, postage: 3.0, isPrime: false, isLL: false },
    { minWeightG: 0, maxWeightG: 1000, postage: 2.5, isPrime: true, isLL: false },
  ];

  it('uses the matching weight band from the custom table instead of the built-in one', () => {
    const settings = defaultPricingSettings();
    for (const c of ['ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.channels.amazon.postageBrackets = table;
    const results = calculateChannelPrices(2.5, 1, 500, false, settings);
    expect(results.find((r) => r.channel === 'amazon')!.breakdown.postage).toBe(2.0);
  });

  it('Amazon filters by the global Prime toggle; other channels ignore the Prime column', () => {
    const settings = defaultPricingSettings();
    settings.channels.amazon.postageBrackets = table;
    settings.channels.ebay.postageBrackets = table;
    for (const c of ['bnq', 'tiktok', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.global.isPrime = true;
    const results = calculateChannelPrices(2.5, 1, 500, false, settings);
    expect(results.find((r) => r.channel === 'amazon')!.breakdown.postage).toBe(2.5); // Prime row
    expect(results.find((r) => r.channel === 'ebay')!.breakdown.postage).toBe(2.0); // eBay ignores Prime, first non-LL match
  });

  it('uses the LL row when isLL is set', () => {
    const settings = defaultPricingSettings();
    for (const c of ['ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.channels.amazon.postageBrackets = table;
    settings.global.isLL = true;
    const results = calculateChannelPrices(2.5, 1, 500, false, settings);
    expect(results.find((r) => r.channel === 'amazon')!.breakdown.postage).toBe(1.5);
  });

  it('repeats the top band rate per full multiple for weight beyond the table', () => {
    const settings = defaultPricingSettings();
    for (const c of ['ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.channels.amazon.postageBrackets = table;
    const results = calculateChannelPrices(2.5, 1, 11000, false, settings); // > 5000 top band, < 3 slabs of 5000
    expect(results.find((r) => r.channel === 'amazon')!.breakdown.postage).toBe(9.0); // ceil(11000/5000)=3 * 3.0
  });

  it('postageOverride still wins over postageBrackets', () => {
    const settings = defaultPricingSettings();
    for (const c of ['ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.channels.amazon.postageBrackets = table;
    settings.channels.amazon.postageOverride = 0.99;
    const results = calculateChannelPrices(2.5, 1, 500, false, settings);
    expect(results.find((r) => r.channel === 'amazon')!.breakdown.postage).toBe(0.99);
  });
});

describe('TikTok and Temu now respect their own channel settings (previously hardcoded)', () => {
  it('a postage override on TikTok is honoured instead of the hardcoded £0', () => {
    const settings = defaultPricingSettings();
    for (const c of ['amazon', 'ebay', 'bnq', 'temu', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.channels.tiktok.postageOverride = 1.5;
    const r = calculateChannelPrices(2.5, 1, 300, false, settings)[0];
    expect(r.breakdown.postage).toBe(1.5);
  });

  it('a packaging cost override on Temu is honoured instead of the hardcoded £0.20', () => {
    const settings = defaultPricingSettings();
    for (const c of ['amazon', 'ebay', 'bnq', 'tiktok', 'onbuy'] as const) settings.channels[c].enabled = false;
    settings.channels.temu.packagingCost = 0.75;
    const r = calculateChannelPrices(2.5, 1, 300, false, settings)[0];
    expect(r.breakdown.fixedCost).toBe(0.75);
  });

  it('with nothing customised, TikTok/Temu keep their original flat rates (£0 / £0.4 postage)', () => {
    const settings = defaultPricingSettings();
    for (const c of ['amazon', 'ebay', 'bnq', 'onbuy'] as const) settings.channels[c].enabled = false;
    const results = calculateChannelPrices(2.5, 1, 300, false, settings);
    expect(results.find((r) => r.channel === 'tiktok')!.breakdown.postage).toBe(0);
    expect(results.find((r) => r.channel === 'temu')!.breakdown.postage).toBe(0.4);
  });
});

describe('marginBrackets survives a JSON round-trip (Infinity -> null) intact', () => {
  it('still falls back to the last bracket\'s margin when its upTo comes back as null', () => {
    const roundTripped = JSON.parse(JSON.stringify(defaultPricingSettings()));
    const last = roundTripped.channels.amazon.marginBrackets.at(-1);
    expect(last.upTo).toBeNull(); // confirms Infinity really does vanish over JSON — the case being guarded against
    for (const c of ['ebay', 'bnq', 'tiktok', 'temu', 'onbuy'] as const) roundTripped.channels[c].enabled = false;
    const r = calculateChannelPrices(50, 1, 300, false, roundTripped)[0]; // a high packed cost that should hit the LAST bracket
    expect(r.marginPct).toBeCloseTo(15, 0); // amazon's lowest/last-bracket margin
  });
});