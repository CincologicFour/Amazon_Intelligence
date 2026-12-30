import { isValidAsin, normalizeAsin } from '../src/modules/products/asin.util';

describe('asin.util', () => {
  describe('normalizeAsin', () => {
    it('uppercases and strips whitespace', () => {
      expect(normalizeAsin(' b0ggt5pbkk ')).toBe('B0GGT5PBKK');
    });

    it('extracts ASIN from a /dp/ URL', () => {
      expect(normalizeAsin('https://www.amazon.co.uk/some-title/dp/B0GGT5PBKK/ref=sr_1_1')).toBe(
        'B0GGT5PBKK',
      );
    });

    it('extracts ASIN from a /gp/product/ URL', () => {
      expect(normalizeAsin('https://www.amazon.com/gp/product/b0ggt5pbkk')).toBe('B0GGT5PBKK');
    });
  });

  describe('isValidAsin', () => {
    it('accepts a valid 10-char alphanumeric ASIN', () => {
      expect(isValidAsin('B0GGT5PBKK')).toBe(true);
    });

    it('rejects too short', () => {
      expect(isValidAsin('B0GGT5')).toBe(false);
    });

    it('rejects too long', () => {
      expect(isValidAsin('B0GGT5PBKKXX')).toBe(false);
    });

    it('rejects lowercase', () => {
      expect(isValidAsin('b0ggt5pbkk')).toBe(false);
    });

    it('rejects special characters', () => {
      expect(isValidAsin('B0GGT5-BKK')).toBe(false);
    });
  });
});
