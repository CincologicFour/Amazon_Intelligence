import { normalizeRapidApiOffer, normalizeRapidApiProduct } from '../src/modules/provider/rapidapi.normalizer';

describe('normalizeRapidApiProduct', () => {
  // Shape confirmed against a real /product-details response (Aug 2026).
  const base = {
    asin: 'B0DCK3KXQM',
    product_title: 'Test Shampoo 230ml',
    product_price: '6.72',
    currency: 'GBP',
    product_star_rating: '4.5',
    product_num_ratings: 475,
    product_photo: 'https://example.com/img.jpg',
    product_byline: null,
    category: { id: 'beauty', name: 'Beauty' },
    category_path: [
      { id: '1', name: 'Beauty' },
      { id: '2', name: 'Hair Care' },
      { id: '3', name: 'Shampoos & Conditioners' },
      { id: '4', name: 'Shampoos' },
    ],
    main_buy_box: { price: '£6.72', seller: 'VitaPoint', seller_id: 'AM6QF58KGUUM9' },
    product_information: {
      'Brand Name': 'REVLON PROFESSIONAL',
      Manufacturer: 'Revlon Inc',
      'Best Sellers Rank': '57,261 in Beauty (See Top 100 in Beauty)  1,881 in Shampoos (Beauty)',
    },
  };

  it('parses price stripping currency symbols', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.currentPrice).toBe(6.72);
  });

  it('parses Buy Box price from main_buy_box when present', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.currentBuyBox).toBe(6.72);
  });

  it('reads brand from product_information["Brand Name"]', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.brand).toBe('REVLON PROFESSIONAL');
  });

  it('reads manufacturer from product_information', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.manufacturer).toBe('Revlon Inc');
  });

  it('extracts the leading BSR number (no "#" prefix in real responses)', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.currentSalesRank).toBe(57261);
  });

  it('reads category from the top-level category object', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.category).toBe('Beauty');
  });

  it('reads subcategory as the second-to-last category_path entry', () => {
    const product = normalizeRapidApiProduct(base, 'UK', 'GBP');
    expect(product.subcategory).toBe('Shampoos & Conditioners');
  });

  it('returns null BSR/category when the field is absent (never guesses)', () => {
    const { product_information, category, category_path, ...rest } = base;
    const product = normalizeRapidApiProduct(rest, 'UK', 'GBP');
    expect(product.currentSalesRank).toBeNull();
    expect(product.category).toBeNull();
  });

  it('falls back to the provided currency when the API omits one', () => {
    const { currency, ...withoutCurrency } = base;
    const product = normalizeRapidApiProduct(withoutCurrency, 'UK', 'USD');
    expect(product.currency).toBe('USD');
  });

  // Real /product-details response for a different ASIN (Aug 2026) where
  // product_information has NO "Brand Name" key at all — this is the case
  // that exercises the byline-extraction fallback path.
  describe('when product_information lacks "Brand Name" (real-world case)', () => {
    const pestSpray = {
      asin: 'B010VW287E',
      product_title: 'Pestshield 3 x Spider & Creepy Crawly Insect Killer Spider Spray',
      product_price: '6.73',
      currency: 'GBP',
      product_star_rating: '4.3',
      product_num_ratings: 7126,
      product_photo: 'https://example.com/img.jpg',
      product_byline: 'Visit the Pestshield Store',
      category: { id: 'outdoor', name: 'Garden & Outdoors' },
      category_path: [
        { id: '1', name: 'Grocery' },
        { id: '2', name: 'Home Care & Cleaning' },
        { id: '3', name: 'Indoor Insect & Pest Control' },
        { id: '4', name: 'Sprays' },
      ],
      main_buy_box: { price: '£6.73', seller: 'Susan and Co', seller_id: 'A2Q22AGWSK9CE7' },
      product_information: {
        Manufacturer: 'Pestshield',
        'Best Sellers Rank': '1,467 in Grocery (See Top 100 in Grocery)  5 in Indoor Insect & Pest Control Sprays',
      },
    };

    it('falls back to extracting brand from the byline', () => {
      const product = normalizeRapidApiProduct(pestSpray, 'UK', 'GBP');
      expect(product.brand).toBe('Pestshield');
    });

    it('still reads manufacturer directly', () => {
      const product = normalizeRapidApiProduct(pestSpray, 'UK', 'GBP');
      expect(product.manufacturer).toBe('Pestshield');
    });

    it('prefers the top-level category over the BSR-text category, even when they differ from category_path', () => {
      const product = normalizeRapidApiProduct(pestSpray, 'UK', 'GBP');
      expect(product.category).toBe('Garden & Outdoors');
    });

    it('takes subcategory from category_path regardless of the top-level category mismatch', () => {
      const product = normalizeRapidApiProduct(pestSpray, 'UK', 'GBP');
      expect(product.subcategory).toBe('Indoor Insect & Pest Control');
    });

    it('parses BSR correctly', () => {
      const product = normalizeRapidApiProduct(pestSpray, 'UK', 'GBP');
      expect(product.currentSalesRank).toBe(1467);
    });
  });
});

describe('normalizeRapidApiOffer', () => {
  // Shape confirmed against a real /product-offers response (Aug 2026).
  const vitaPointOffer = {
    product_price: '£6.72',
    product_condition: 'New',
    seller: 'VitaPoint',
    seller_id: 'AM6QF58KGUUM9',
    seller_link:
      'https://www.amazon.co.uk/gp/aag/main?ie=UTF8&seller=AM6QF58KGUUM9&isAmazonFulfilled=0&asin=B0DCK3KXQM',
    currency: 'GBP',
    delivery_price: 'FREE',
  };
  const amazonOffer = {
    product_price: '£7.99',
    product_condition: 'New',
    seller: 'Amazon',
    seller_id: null,
    seller_link: null,
    currency: 'GBP',
    delivery_price: 'FREE',
  };
  const fbaSellerOffer = {
    product_price: '£8.13',
    product_condition: 'New',
    seller: 'EverythingGoodUK',
    seller_id: 'A1EVQGXP97YYTY',
    seller_link:
      'https://www.amazon.co.uk/gp/aag/main?ie=UTF8&seller=A1EVQGXP97YYTY&isAmazonFulfilled=1&asin=B0DCK3KXQM',
    currency: 'GBP',
    delivery_price: 'FREE',
  };

  it('parses price stripping the £ symbol (unlike product-details, offers ARE symbol-prefixed)', () => {
    const offer = normalizeRapidApiOffer(vitaPointOffer, 0, 'GBP');
    expect(offer.price).toBe(6.72);
    expect(offer.totalPrice).toBe(6.72);
  });

  it('treats FREE delivery as zero shipping', () => {
    const offer = normalizeRapidApiOffer(vitaPointOffer, 0, 'GBP');
    expect(offer.shipping).toBe(0);
  });

  it('uses a stable AMAZON id when seller_id is null and seller is Amazon', () => {
    const offer = normalizeRapidApiOffer(amazonOffer, 2, 'GBP');
    expect(offer.sellerId).toBe('AMAZON');
    expect(offer.isAmazon).toBe(true);
  });

  it('extracts FBA status from the isAmazonFulfilled query param, not a boolean field', () => {
    const notFba = normalizeRapidApiOffer(vitaPointOffer, 0, 'GBP');
    const isFba = normalizeRapidApiOffer(fbaSellerOffer, 3, 'GBP');
    expect(notFba.isFba).toBe(false);
    expect(isFba.isFba).toBe(true);
  });

  it('never guesses isPrime true — this API does not expose it per offer', () => {
    const offer = normalizeRapidApiOffer(vitaPointOffer, 0, 'GBP');
    expect(offer.isPrime).toBe(false);
  });

  it('marks the offer matching main_buy_box.seller_id as the Buy Box winner', () => {
    const offer = normalizeRapidApiOffer(vitaPointOffer, 0, 'GBP', 'AM6QF58KGUUM9');
    const other = normalizeRapidApiOffer(fbaSellerOffer, 3, 'GBP', 'AM6QF58KGUUM9');
    expect(offer.buyBox).toBe(true);
    expect(other.buyBox).toBe(false);
  });

  it('falls back to position-0-wins when no buyBoxSellerId is supplied', () => {
    const first = normalizeRapidApiOffer(vitaPointOffer, 0, 'GBP');
    const second = normalizeRapidApiOffer(fbaSellerOffer, 1, 'GBP');
    expect(first.buyBox).toBe(true);
    expect(second.buyBox).toBe(false);
  });
});

