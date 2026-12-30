/**
 * Marketplace configuration (§3). This is the single source of truth for
 * per-marketplace behavior — no module should hard-code "amazon.co.uk" or
 * a GBP symbol directly. The `active` flag controls what's selectable in the UI;
 * everything else stays ready for when new marketplaces are enabled.
 *
 * This mirrors the `marketplaces` table (see supabase/migrations/0001_phase1_foundation.sql).
 * The DB table is authoritative at runtime; this file is the static fallback/type source.
 */
export interface MarketplaceConfig {
  id: string;
  keepaDomainId: number;
  amazonDomain: string;
  currency: string;
  locale: string;
  country: string;
  language: string;
  timezone: string;
  active: boolean;
}

export const MARKETPLACES: Record<string, MarketplaceConfig> = {
  UK: {
    id: 'UK',
    keepaDomainId: 2,
    amazonDomain: 'amazon.co.uk',
    currency: 'GBP',
    locale: 'en-GB',
    country: 'United Kingdom',
    language: 'en',
    timezone: 'Europe/London',
    active: true,
  },
  US: {
    id: 'US',
    keepaDomainId: 1,
    amazonDomain: 'amazon.com',
    currency: 'USD',
    locale: 'en-US',
    country: 'United States',
    language: 'en',
    timezone: 'America/New_York',
    active: false,
  },
  IN: {
    id: 'IN',
    keepaDomainId: 10,
    amazonDomain: 'amazon.in',
    currency: 'INR',
    locale: 'en-IN',
    country: 'India',
    language: 'en',
    timezone: 'Asia/Kolkata',
    active: false,
  },
  DE: { id: 'DE', keepaDomainId: 3, amazonDomain: 'amazon.de', currency: 'EUR', locale: 'de-DE', country: 'Germany', language: 'de', timezone: 'Europe/Berlin', active: false },
  FR: { id: 'FR', keepaDomainId: 4, amazonDomain: 'amazon.fr', currency: 'EUR', locale: 'fr-FR', country: 'France', language: 'fr', timezone: 'Europe/Paris', active: false },
  IT: { id: 'IT', keepaDomainId: 8, amazonDomain: 'amazon.it', currency: 'EUR', locale: 'it-IT', country: 'Italy', language: 'it', timezone: 'Europe/Rome', active: false },
  ES: { id: 'ES', keepaDomainId: 9, amazonDomain: 'amazon.es', currency: 'EUR', locale: 'es-ES', country: 'Spain', language: 'es', timezone: 'Europe/Madrid', active: false },
  CA: { id: 'CA', keepaDomainId: 6, amazonDomain: 'amazon.ca', currency: 'CAD', locale: 'en-CA', country: 'Canada', language: 'en', timezone: 'America/Toronto', active: false },
  AU: { id: 'AU', keepaDomainId: 11, amazonDomain: 'amazon.com.au', currency: 'AUD', locale: 'en-AU', country: 'Australia', language: 'en', timezone: 'Australia/Sydney', active: false },
};

export function getMarketplace(id: string): MarketplaceConfig {
  const mp = MARKETPLACES[id.toUpperCase()];
  if (!mp) throw new Error(`Unsupported marketplace: ${id}`);
  return mp;
}

export function getActiveMarketplaces(): MarketplaceConfig[] {
  return Object.values(MARKETPLACES).filter((m) => m.active);
}
