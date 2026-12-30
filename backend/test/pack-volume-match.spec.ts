import { parsePackQuantity, parseVolume } from '../src/modules/products/sourcing/pack-volume-parser';
import { checkPack, descriptionSimilarity, estimateIsSafe, estimateWeightG } from '../src/modules/products/sourcing/match-checks';
import { resolveWeight } from '../src/modules/products/sourcing/weight-source';

describe('parsePackQuantity — matches the Python tool sample cases', () => {
  it.each([
    ['Nupur Henna Powder 12 x 120g', 12, 'high'],
    ['Nupur Henna Powder 4 x 400g', 4, 'high'],
    ['Cinthol Original Soap 100g', 1, 'high'],
    ['Pack of 6 Braid Gel Extreme Hold', 6, 'high'],
    ['Braid Oil 8oz (Twin Pack)', 2, 'high'],
  ] as const)('%s -> qty %d (%s)', (desc, qty, conf) => {
    const r = parsePackQuantity(desc);
    expect(r.quantity).toBe(qty);
    expect(r.confidence).toBe(conf);
  });
});

describe('parseVolume', () => {
  it('reads ml/L directly and flags 4L+ on a per-unit basis', () => {
    expect(parseVolume('BSSET Sea Salt Spray 250ml/8.45oz').unitVolumeL).toBe(0.25);
    expect(parseVolume('Paint 5L Drum').is4LPlus).toBe(true);
    expect(parseVolume('Shampoo 500ml (Pack of 6)', 6).is4LPlus).toBe(false); // per-unit, not pack total
    expect(parseVolume('Paint 4.5L Tin (Pack of 2)', 2).is4LPlus).toBe(true);
  });
  it('returns none (not a guessed false) when there is no volume at all', () => {
    expect(parseVolume('Cinthol Original Soap 100g').confidence).toBe('none');
  });
  it('oz is flagged low-confidence (ambiguous fluid vs weight)', () => {
    expect(parseVolume('Loc N Braidn Gel 16oz').confidence).toBe('low');
  });
});

describe('descriptionSimilarity', () => {
  it('matches compacted brand names (Airwick vs Air Wick)', () => {
    expect(descriptionSimilarity('Airwick Freshmatic Refill', 'Air Wick Freshmatic Automatic Spray Refill')).toBeGreaterThan(0.5);
  });
  it('is 0 for unrelated text', () => {
    expect(descriptionSimilarity('Garden Hose 15m', 'Chocolate Digestive Biscuits')).toBe(0);
  });
});

describe('checkPack', () => {
  it('trusts Amazon\'s title pack size, flags a note when it differs from ours', () => {
    const r = checkPack(2, true, 'Air Wick Freshmatic Refill 3 x 250ml');
    expect(r.resolvedPack).toBe(3);
    expect(r.note).toMatch(/Pack mismatch/);
  });
  it('agrees silently when they match', () => {
    const r = checkPack(3, true, 'Air Wick Freshmatic Refill 3 x 250ml');
    expect(r).toMatchObject({ resolvedPack: 3, note: null });
  });
  it('adopts the title\'s pack size when our sheet said nothing, with an informational note', () => {
    const r = checkPack(1, false, 'Air Wick Freshmatic Refill 3 x 250ml');
    expect(r.resolvedPack).toBe(3);
    expect(r.note).toMatch(/wasn.t in your sheet/);
  });
  it('falls back to our own value when the title states no pack at all', () => {
    const r = checkPack(2, true, 'Cinthol Original Soap 100g');
    expect(r).toMatchObject({ resolvedPack: 2, note: null });
  });
});

describe('weight estimation', () => {
  it('estimates from description with the packaging allowance', () => {
    expect(estimateWeightG('Shampoo 250ml')).toBe(275); // 250 * 1.1
  });
  it('flags an estimate near a postage band edge as unsafe', () => {
    expect(estimateIsSafe(1950)).toBe(false); // within 15% of the 2000g edge
    expect(estimateIsSafe(1000)).toBe(true);
  });
});

describe('resolveWeight defaults to 0.5kg as a last resort', () => {
  it('falls back to 0.5kg, flagged as a default, when Amazon has no weight and nothing can be estimated', () => {
    const r = resolveWeight({}, 'Mystery Item', 'Mystery Item', 1);
    expect(r).toMatchObject({ grams: 500, source: 'Default (weight not found)', isDefault: true, uncertain: true });
  });
  it('does not use the default when a real or estimated weight is available', () => {
    const r = resolveWeight({ item_weight: [{ value: 0.3, unit: 'kilograms' }] }, null, null, 1);
    expect(r.isDefault).toBe(false);
  });
});