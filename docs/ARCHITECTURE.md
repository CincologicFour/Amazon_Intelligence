# Amazon Intelligence & AI Listing Optimization Platform — Architecture (Phase 1)

## 1. Repo layout

```
amazon-intel-platform/
├── backend/                # NestJS API
│   └── src/
│       ├── modules/
│       │   ├── products/       # product CRUD, ASIN lookups, dashboard aggregation
│       │   ├── marketplace/    # marketplace config registry (UK, US, IN, DE...)
│       │   ├── provider/       # AmazonDataProvider interface + KeepaProvider
│       │   ├── ai/             # MistralService, prompt builders, Zod schemas
│       │   └── auth/           # Supabase JWT guard/strategy
│       ├── common/          # interceptors, filters, logger, error types
│       └── config/          # env validation, marketplace + plan config
├── frontend/                # Next.js app (App Router)
│   ├── app/                 # routes: dashboard, asin analyzer, listing optimizer...
│   ├── components/          # sidebar, cards, charts (shadcn/ui + recharts)
│   └── lib/                 # supabase client, api client, types
├── supabase/
│   └── migrations/          # SQL migrations, RLS policies
└── docs/
```

## 2. Data flow (ASIN search, §5 of spec)

```
User submits ASIN
  → AuthGuard (Supabase JWT)
  → UsageGuard (quota check against usage_records + plan config)
  → ProductsService.lookup(asin, marketplaceId)
      → check products table freshness (last_provider_sync)
      → if stale/missing: ProviderRegistry.get(marketplaceId).getProduct(asin)
      → KeepaProvider calls Keepa API, returns RAW keepa shape
      → KeepaNormalizer maps RAW → internal Product model (never leaks Keepa shape upward)
      → upsert products, append price_history / sales_rank_history / offers / sellers
  → DerivedAnalyticsService computes price stats, opportunity score components
  → return DashboardDTO (AI analysis NOT run here — only on explicit request, §29/§31)
```

## 3. Provider abstraction (§6)

`AmazonDataProvider` interface (backend/src/modules/provider/provider.interface.ts) defines:
`getProduct`, `getOffers`, `getPriceHistory`, `getSalesRankHistory`, `getBuyBoxHistory`,
`getSeller`, `getSellerOffers`, `searchProducts`, `getBestSellerList`.

`KeepaProvider` implements it and is the only place Keepa's response shape is touched.
A `KeepaNormalizer` converts Keepa's compressed/encoded arrays into the internal models
(`Product`, `PricePoint[]`, `SalesRankPoint[]`, `Offer[]`, `Seller[]`). Adding a second
provider later means implementing the interface + a normalizer — nothing else changes.

## 4. AI isolation (§29–31, §54)

`MistralService` is the only module allowed to call the Mistral API. It:
1. Accepts already-normalized, DB-sourced structured input (product facts, listing text,
   analytics, keyword gaps) — never raw provider payloads.
2. Forces JSON-only output, validated with Zod (`ai-response.schema.ts`). Invalid JSON →
   retry once → attempt bracket-repair → controlled `AI_RESPONSE_INVALID` error.
3. Is cached via `ai_analyses` keyed on `input_hash` (sha256 of the structured input +
   analysis_type + model) so identical requests never re-hit the API before `expires_at`.
4. Never receives instructions to invent facts — system prompts explicitly forbid it, and
   the Compliance Engine re-checks output for unsupported claims before it's shown.

## 5. Marketplace configuration (§3)

A single `marketplaces.config.ts` table (seeded, not hard-coded per module) holds
`{ id, keepaDomainId, amazonDomain, currency, locale, country, language, timezone, active }`
for UK/US/IN/DE/FR/IT/ES/CA/AU. Only UK is `active: true` initially. All ASIN validation,
title-length rules, and backend-keyword byte limits key off this config + a
`marketplace_rules` table (per §21/§24) rather than being hard-coded.

## 6. Database (Phase 1 subset — full schema in supabase/migrations)

Phase 1 ships: `profiles`, `products`, `price_history`, `sales_rank_history`, `offers`,
`sellers`, `buy_box_history`, `usage_records`, `ai_analyses`. Later phases add
`product_facts`, `keywords`, `tracked_products`, `alerts`, `listing_versions` — additive
migrations only, per §55 (no manual prod table edits).

## 7. What's real vs. stubbed in this scaffold

- Real: NestJS module structure, provider interface + Zod-validated normalization logic,
  Supabase SQL migrations with RLS, marketplace config, env validation, Next.js sidebar +
  dashboard shell wired to a typed API client.
- Stubbed (needs your API keys to go live): `KeepaProvider` HTTP calls are implemented but
  will throw a clear `PROVIDER_UNAVAILABLE` error without `KEEPA_API_KEY`; same pattern for
  `MistralService` without `MISTRAL_API_KEY`. No fabricated data is ever returned — per the
  No-Hallucination Policy (§54), missing data renders as "Data unavailable" in the UI, never
  a guess.

## 8. Next steps (Phase 2, per spec §58)

Wire real Keepa credentials, implement `KeepaNormalizer` against actual Keepa response
shapes (their price/rank history arrays need domain-specific decoding), and build out the
ASIN Analyzer page tabs (Overview/Price/Sales Rank/Buy Box/Sellers/Offers).
