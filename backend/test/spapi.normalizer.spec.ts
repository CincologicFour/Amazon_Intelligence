import { normalizeSpApiCatalogItem, normalizeSpApiPricing } from '../src/modules/provider/spapi.normalizer';

// NOTE: this shape is built from Amazon's PUBLISHED Catalog Items API docs,
// not a verified live response — unlike the RapidAPI tests, which use real
// captured payloads. Treat these as "does our mapping logic do what we
// intend" tests, not "this matches Amazon's actual response" tests.
const sampleCatalogResponse = {
  asin: 'B0GGT5PBKK',
  summaries: [
    {
      marketplaceId: 'A1F83G8C2ARO7P',
      itemName: 'Test Kettle 1.7L',
      brand: 'Acme',
      manufacturer: 'Acme Ltd',
      productGroup: 'Kitchen',
      websiteDisplayGroupName: 'Home & Kitchen',
    },
  ],
  images: [
    {
      marketplaceId: 'A1F83G8C2ARO7P',
      images: [{ variant: 'MAIN', link: 'https://example.com/main.jpg' }],
    },
  ],
  salesRanks: [
    {
      marketplaceId: 'A1F83G8C2ARO7P',
      ranks: [{ rank: 4521, title: 'Kitchen & Home' }],
    },
  ],
  productTypes: [{ marketplaceId: 'A1F83G8C2ARO7P', productType: 'KITCHEN_APPLIANCE' }],
};

describe('normalizeSpApiCatalogItem', () => {
  it('extracts title, brand, and manufacturer from summaries', () => {
    const product = normalizeSpApiCatalogItem(sampleCatalogResponse, 'B0GGT5PBKK', 'UK');
    expect(product.title).toBe('Test Kettle 1.7L');
    expect(product.brand).toBe('Acme');
    expect(product.manufacturer).toBe('Acme Ltd');
  });

  it('extracts the main image URL', () => {
    const product = normalizeSpApiCatalogItem(sampleCatalogResponse, 'B0GGT5PBKK', 'UK');
    expect(product.imageUrl).toBe('https://example.com/main.jpg');
  });

  it('extracts sales rank from the ranks array', () => {
    const product = normalizeSpApiCatalogItem(sampleCatalogResponse, 'B0GGT5PBKK', 'UK');
    expect(product.currentSalesRank).toBe(4521);
  });

  it('never fabricates rating/reviewCount/price — Catalog Items API does not return them', () => {
    const product = normalizeSpApiCatalogItem(sampleCatalogResponse, 'B0GGT5PBKK', 'UK');
    expect(product.rating).toBeNull();
    expect(product.reviewCount).toBeNull();
    expect(product.currentPrice).toBeNull();
  });

  it('handles a response with no summaries/images/salesRanks gracefully', () => {
    expect(() => normalizeSpApiCatalogItem({}, 'B0GGT5PBKK', 'UK')).not.toThrow();
    const product = normalizeSpApiCatalogItem({}, 'B0GGT5PBKK', 'UK');
    expect(product.title).toBeNull();
    expect(product.currentSalesRank).toBeNull();
  });
});

const samplePricingResponse = {
  payload: {
    Offers: [
      {
        SellerId: 'A1B2C3D4E5',
        ListingPrice: { Amount: 19.99, CurrencyCode: 'GBP' },
        Shipping: { Amount: 0, CurrencyCode: 'GBP' },
        SubCondition: 'New',
        IsFulfilledByAmazon: true,
        IsBuyBoxWinner: true,
        PrimeInformation: { IsPrime: true },
      },
      {
        SellerId: 'AMAZON',
        ListingPrice: { Amount: 21.5, CurrencyCode: 'GBP' },
        Shipping: { Amount: 0, CurrencyCode: 'GBP' },
        SubCondition: 'New',
        IsFulfilledByAmazon: true,
        IsBuyBoxWinner: false,
      },
    ],
  },
};

describe('normalizeSpApiPricing', () => {
  it('extracts price, shipping, and total price correctly', () => {
    const offers = normalizeSpApiPricing(samplePricingResponse);
    expect(offers[0].price).toBe(19.99);
    expect(offers[0].totalPrice).toBe(19.99);
  });

  it('marks the Buy Box winner correctly', () => {
    const offers = normalizeSpApiPricing(samplePricingResponse);
    expect(offers[0].buyBox).toBe(true);
    expect(offers[1].buyBox).toBe(false);
  });

  it('identifies Amazon as a seller by SellerId', () => {
    const offers = normalizeSpApiPricing(samplePricingResponse);
    expect(offers[1].isAmazon).toBe(true);
    expect(offers[0].isAmazon).toBe(false);
  });

  it('returns an empty array when there are no offers', () => {
    expect(normalizeSpApiPricing({ payload: { Offers: [] } })).toEqual([]);
  });

  it('handles a missing payload gracefully', () => {
    expect(() => normalizeSpApiPricing({})).not.toThrow();
    expect(normalizeSpApiPricing({})).toEqual([]);
  });
});
