/**
 * The part of the sourcing pipeline that turns (cost, pack, weight) into a price and a buy
 * decision — pulled out on its own so the SAME code runs both when a sheet is first processed
 * and when you edit Pack/Weight/Cost in the results view afterwards. Editing never runs a
 * different calculation than the one that produced the Excel file in the first place.
 */
import { Channel, PricingSettings } from '../../pricing/channel-pricing.types';
import { calculateChannelPrices } from '../../pricing/channel-pricing.calc';
import { decideBuy, decideWin } from './buybox-decision';
import { SourcingResultLine } from './sourcing-sheet';

export interface RecalcInputs {
  cost: number | null;
  packQty: number;
  weightG: number | null;
  is4LPlus: boolean;
  buyBoxPrice: number | null;
  salesRank: number | null;
  alreadyListed: 'Yes' | 'No' | 'Unknown';
  maxSalesRank: number;
  /** Cautions that still apply regardless of the edit (match confidence, duplicate ASIN, etc.) — an
   * edit doesn't erase those, it just adds/removes the ones about price/weight availability. */
  persistentCautions: string[];
  settings: PricingSettings;
}

export type RecalcOutputs = Pick<
  SourcingResultLine,
  'ourPrice' | 'postageCost' | 'gapVsBuyBox' | 'win' | 'winReason' | 'buyDecision' | 'buyReason' | 'checkBeforeBuying' | 'channelPrices'
>;

export function recalcEconomics(inputs: RecalcInputs): RecalcOutputs {
  const { cost, packQty, weightG, is4LPlus, buyBoxPrice, salesRank, alreadyListed, maxSalesRank, settings } = inputs;
  const cautions = [...inputs.persistentCautions];
  const enabledChannels = (Object.keys(settings.channels) as Channel[]).filter((c) => settings.channels[c].enabled);

  let ourPrice: number | null = null;
  let postageCost: number | null = null;
  let channelPrices: Partial<Record<Channel, number>> = {};

  if (cost !== null && weightG !== null && enabledChannels.length > 0) {
    try {
      const results = calculateChannelPrices(cost, packQty, weightG, is4LPlus, settings);
      channelPrices = Object.fromEntries(results.map((x) => [x.channel, x.price]));
      ourPrice = channelPrices.amazon ?? null;
      postageCost = results.find((x) => x.channel === 'amazon')?.breakdown.postage ?? null;
    } catch (e) {
      cautions.push(`Price calculation failed: ${(e as Error).message}`);
    }
  } else if (cost === null) {
    cautions.push('No usable cost price for this row — cannot calculate a price');
  } else if (weightG === null) {
    cautions.push('No weight available — cannot calculate postage/price. Enter one in the Weight column.');
  }

  const gapVsBuyBox = ourPrice !== null && buyBoxPrice !== null ? Math.round((ourPrice - buyBoxPrice) * 100) / 100 : null;
  const win = decideWin(ourPrice, buyBoxPrice);
  const buy = decideBuy(win.status, salesRank, maxSalesRank, cautions.length > 0 ? cautions : undefined, alreadyListed === 'Yes');

  return {
    ourPrice, postageCost, gapVsBuyBox, win: win.status, winReason: win.reason,
    buyDecision: buy.status, buyReason: buy.reason, checkBeforeBuying: cautions, channelPrices,
  };
}