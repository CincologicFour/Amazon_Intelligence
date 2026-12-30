/**
 * Amazon marketplace ID + SP-API region mapping. These IDs are stable,
 * published constants from Amazon's own SP-API docs — safe to hardcode,
 * unlike response shapes which need verification against live calls.
 */
export interface SpApiMarketplaceConfig {
  marketplaceId: string;
  region: 'eu' | 'na' | 'fe';
  endpoint: string;
}

export const SPAPI_MARKETPLACES: Record<string, SpApiMarketplaceConfig> = {
  UK: { marketplaceId: 'A1F83G8C2ARO7P', region: 'eu', endpoint: 'https://sellingpartnerapi-eu.amazon.com' },
  DE: { marketplaceId: 'A1PA6795UKMFR9', region: 'eu', endpoint: 'https://sellingpartnerapi-eu.amazon.com' },
  FR: { marketplaceId: 'A13V1IB3VIYZZH', region: 'eu', endpoint: 'https://sellingpartnerapi-eu.amazon.com' },
  IT: { marketplaceId: 'APJ6JRA9NG5V4', region: 'eu', endpoint: 'https://sellingpartnerapi-eu.amazon.com' },
  ES: { marketplaceId: 'A1RKKUPIHCS9HS', region: 'eu', endpoint: 'https://sellingpartnerapi-eu.amazon.com' },
  US: { marketplaceId: 'ATVPDKIKX0DER', region: 'na', endpoint: 'https://sellingpartnerapi-na.amazon.com' },
  CA: { marketplaceId: 'A2EUQ1WTGCTBG2', region: 'na', endpoint: 'https://sellingpartnerapi-na.amazon.com' },
  IN: { marketplaceId: 'A21TJRUUN4KGV', region: 'eu', endpoint: 'https://sellingpartnerapi-eu.amazon.com' },
  AU: { marketplaceId: 'A39IBJ37TRP1C6', region: 'fe', endpoint: 'https://sellingpartnerapi-fe.amazon.com' },
};

export function getSpApiMarketplace(marketplaceId: string): SpApiMarketplaceConfig {
  const config = SPAPI_MARKETPLACES[marketplaceId.toUpperCase()];
  if (!config) throw new Error(`No SP-API marketplace config for "${marketplaceId}"`);
  return config;
}

/**
 * Amazon's own retail seller ID per marketplace — used only to flag "Amazon is on the listing".
 * Only the UK is filled in (that's the one we're sure of); other marketplaces just skip the flag.
 */
export const AMAZON_RETAIL_SELLER_ID: Record<string, string> = { UK: 'A3P5ROKL5A1OLE' };
