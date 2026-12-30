# Amazon Intelligence & AI Listing Optimization Platform — Phase 1 Scaffold

Read `docs/ARCHITECTURE.md` first.

## Setup

```bash
cp .env.example .env          # fill in Supabase + (optionally) Keepa/Mistral keys
cd backend && npm install
cd ../frontend && npm install
```

1. Create a Supabase project, then run `supabase/migrations/0001_phase1_foundation.sql`
   against it (via the SQL editor or `supabase db push`).
2. `cd backend && npm run start:dev` → API on `http://localhost:4000`.
3. `cd frontend && npm run dev` → app on `http://localhost:3000`.

Without `KEEPA_API_KEY` / `MISTRAL_API_KEY` set, the relevant endpoints return a
clean `PROVIDER_UNAVAILABLE` / `AI_UNAVAILABLE` error instead of fake data — by
design (see the No-Hallucination Policy in the original spec, §54).

## What's here (Phase 1, per spec §58)

- NestJS backend: env validation, marketplace config, provider abstraction +
  Keepa skeleton, Mistral service with Zod-validated JSON output, Supabase
  auth guard, global error filter, `/api/products/:asin` endpoint.
- Next.js frontend: sidebar nav for all 23 modules, dashboard shell, working
  ASIN Analyzer search page wired to the backend.
- Supabase migration: `profiles`, `marketplaces`, `products`, `price_history`,
  `sales_rank_history`, `sellers`, `offers`, `buy_box_history`,
  `usage_records`, `ai_analyses`, `plan_limits` — all with RLS.

## What's next (Phase 2)

Wire real Keepa credentials and finish `KeepaNormalizer` against live
responses (verify Keepa's current `stats.current` array indices — they've
shifted between API versions), add the usage-quota guard, and build out the
ASIN Analyzer's remaining tabs (Price / Sales Rank / Buy Box / Sellers /
Offers / Listing / Keywords / AI).


## Amazon SP-API + Bulk Excel lookup

1. Copy `.env.example` to `.env` (either in the project root or in `backend/` — both are read) and fill in
   `SPAPI_CLIENT_ID`, `SPAPI_CLIENT_SECRET`, `SPAPI_REFRESH_TOKEN`; keep `AMAZON_DATA_PROVIDER=SPAPI`.
   Restart the backend after editing `.env`.
2. **Bulk lookup:** sidebar → *Bulk ASIN Lookup*. Upload `.xlsx`/`.csv` with an `ASIN` column (max 200 per upload);
   the results workbook downloads when the job finishes. Each valid ASIN uses one ASIN-lookup credit — raise
   `plan_limits` / your `profiles.plan` in Supabase if the FREE limit (10/month) is too low.
3. SP-API does not provide star rating, review count or price/rank history — those columns are blank.

## Sourcing Check (supplier price lists)

Sidebar → *Sourcing Check*. Upload a supplier sheet with a barcode and/or description column plus a cost column
(headers are auto-detected). Settings on the page: max sales rank (default 90,000), min profit, min ROI, VAT, FBA/FBM, extra cost.
The results file gives, per line: Amazon match, Buy Box price, sales rank, estimated fees, profit, the lowest price you can sell
at and still hit your targets, and a BUY / SKIP / CHECK verdict. Needs `AMAZON_DATA_PROVIDER=SPAPI`.

## Pricing Settings + rebuilt Sourcing Check (real multi-channel calculator)

The Sourcing Check now uses the same pricing logic as your Buy Box desktop tool (verified
line-for-line against it), instead of a generic ROI estimate:

- **Pricing Settings** (sidebar): edit, per channel (Amazon, eBay, B&Q, TikTok Shop, Temu, OnBuy) —
  a target-margin override (or leave blank to use your existing price-based margin table), a flat
  postage override (or leave blank for the weight-based brackets), packaging cost, and a fee-rate
  override. Global settings: VAT rate, Prime/FBA postage, Large Letter, category (general/DIY),
  and max sales rank. Saved per account, used automatically by every sourcing run.
- **Sourcing Check** upload only needs a barcode/description + cost column now — no settings form.
  Matching also uses your description text to estimate weight, multipack size, and 4-litre-plus
  status when Amazon's own catalog data is missing, the same fallback chain as the desktop tool.
- **Output is deliberately minimal**: the main sheet is Buy?, product, cost, ASIN/title, rank,
  Buy Box price, your price, Buy Box verdict, why, and a "Check before buying" column that's only
  filled in when something needs a manual look (shaky match, pack mismatch, duplicate ASIN,
  estimated weight). Per-channel prices for every matched ASIN are on a separate "Channel Prices"
  sheet so they don't clutter the main one.

## Postage/margin bracket tables (per channel) + exact sourcing output columns

Pricing Settings now has full editable tables, not just flat overrides:
- **Margin table**: price band → required margin %, editable row by row.
- **Postage table**: Min/Max Weight (g), Postage (£), Prime (Amazon only), Large Letter — matches a
  courier rate card. Each channel can "Customise" its own table or keep the built-in default. The
  flat override boxes still exist above each table and take priority when filled in.
- TikTok Shop and Temu previously ignored channel settings entirely (hardcoded £0 / £0.40 postage and
  £0 / £0.20 packaging) — they now respect the same override/table/packaging-cost settings as every
  other channel, while keeping those exact numbers as their default.

Sourcing Check's Results sheet now has exactly these columns, in this order: Match %, Buy Decision,
Description, Barcode, Matched ASIN, Matched Title, Cost Price, Weight (kg), Pack, Postage, Buy Box
Price, Gap vs Buy Box, Can Win Buy Box, then sales rank/why/check/link. Cost Price and Weight are
per SINGLE unit and per FULL pack respectively — the calculator multiplies cost by pack size to get
the packed cost, and weight is already the full-pack shipping weight (from Amazon, or your
description × pack size) — never the other way round, and the selling price itself is never
multiplied by pack size. A Matched ASIN that appears on more than one row is highlighted orange.

## Editable results view (fix Pack/Weight/Cost without re-running the sheet)

After a Sourcing Check finishes, the results now show as a table on the page itself, not just a
download. Click any Pack, Weight or Cost cell to correct it — Postage, Our Price, Gap vs Buy Box,
Can Win Buy Box and Buy Decision all recalculate immediately, using the exact same pricing code
that produced the original numbers (no second copy of the calculation to drift out of sync).
Edited cells show in blue italics, both on screen and in the exported Excel (with a cell note).
The Download Excel button always reflects your latest edits.

New endpoints: `GET /api/sourcing/:jobId/results` (the rows, for the table) and
`POST /api/sourcing/:jobId/rows/:index` (apply an edit and recalculate that row).
## Tracked Products + Linnworks (read-only connection)

**Tracked Products** (`/tracked-products`): paste ASINs and they're re-checked daily; every check is saved into
`price_history`, `sales_rank_history` and `buy_box_history`, which is what the history pages will chart. Run
`supabase/migrations/0005_tracked_products.sql` in the Supabase SQL editor first. The daily refresh is triggered by
an external scheduler calling `POST /api/cron/tracked-refresh` with header `x-cron-secret` (Render's free tier sleeps,
so the in-process schedule can't be relied on). The endpoint reports how many ASINs were queued, says so when nothing
is tracked, and returns an error if the watchlist can't be read. A refresh stuck for 15+ minutes no longer blocks
later ones.

**Linnworks** (`/account/connections`): a read-only link to your stock — nothing is ever written to Linnworks.
1. In the Linnworks Developer Portal, create an application of type "System Integration" and install it on your account.
2. On the **backend** service in Render set `LINNWORKS_APPLICATION_ID`, `LINNWORKS_APPLICATION_SECRET` and `LINNWORKS_TOKEN`
   (never paste these into chat or commit them), plus `ADMIN_EMAILS` with your own login email.
3. Open **Connections → Test connection**. It signs in, lists your stock locations and fetches a few stock items, and shows
   the real field names Linnworks uses for your account.

`ADMIN_EMAILS` matters because sign-up is open: any registered user passes the normal login check, so private stock
and cost data is restricted to the emails listed there (and only confirmed addresses count). With it unset, owner-only
features refuse everyone.

See `.env.example` for every environment variable.

## Tracked Products: search, filters, bulk actions, sheet upload, "Our price"

- **Search / filter / sort** the watchlist (ASIN, title or label; Buy Box status; label; sort by newest, best rank, dearest vs Buy Box,
  longest since checked, or A–Z). **Select all / select some → Remove selected.** Changing a search or filter clears the selection, so
  "Remove selected" can only ever remove rows you can see.
- **Upload a sheet** (.xlsx or .csv, ASINs in a column headed "ASIN" or in the first column) — same rules as pasting: bad ASINs and ones you
  already track are reported, not fatal. A label typed in the box applies to the whole upload.
- **Our price** replaces the old "Price" column: it's the price of *your* offer on that ASIN (with how far it is from the Buy Box).
  It needs `SPAPI_SELLER_ID` set on the backend, and fills in on each ASIN's next check — click **Refresh all now** to update everything.
  **Run `supabase/migrations/0006_tracked_our_price.sql` in the Supabase SQL editor before deploying.**
- New endpoints: `POST /api/tracked-products/upload` and `POST /api/tracked-products/remove-many`.

## Sourcing Check: look up one product

A search bar at the top of **Sourcing Check**: type a barcode, an ASIN, an Amazon link or a product description (plus an optional cost) and
get the same result as a sheet row — same editable table, same Excel download. A description search shows up to 5 possible matches so you
can pick the right one (a sheet keeps only the best). Without a cost you still get the match, Buy Box, sales rank and "Already Listed";
with one you also get your price and the BUY / REVIEW / DON'T BUY verdict. Uses one lookup credit.
New endpoint: `POST /api/sourcing/search`.

## Tracked Products at scale (thousands of ASINs)

**Run `supabase/migrations/0007_tracked_scale.sql` in the Supabase SQL editor BEFORE deploying this version** — the list now reads
columns it adds. It also fills them in for ASINs you've already tracked.

- **Paging, search, filters and sorting happen in the database.** The page receives one page at a time (25/50/100/200 rows), so it
  stays fast at 10,000 ASINs. *Select all N matching* selects every match across all pages; *Remove selected* handles any number;
  **Export CSV** downloads everything matching your current search and filters (not just the page on screen).
- **Why this was needed:** the data API returns at most 1,000 rows per request. Anything that read the whole watchlist (the list,
  duplicate checks, the daily refresh) was silently seeing only the first 1,000. All of that now reads every page.
- **The refresh works in chunks of 100 ASINs, oldest-checked first, saving as it goes** — so a restart or sleep loses little, and the
  next run picks up where it stopped. The page shows live progress.
- **Scheduling for big lists:** Amazon's pricing call allows about one batch of 20 ASINs every 30 seconds, so refreshing 10,000 ASINs
  takes roughly 4–5 hours. Point your external scheduler (cron-job.org) at `POST /api/cron/tracked-refresh` **every 10 minutes**, not
  every 6 hours: each call only starts work for ASINs not checked in the last `TRACKED_STALE_HOURS` (default 20), returns immediately
  if a refresh is already running, and the regular calls keep a sleeping host awake while there's work. Once everything is fresh it
  does nothing (and reports so).
- **Storage:** every check saves a few history rows per ASIN. At 10,000 ASINs checked daily that's roughly 40,000 rows a day, which can
  fill a free Supabase database within a couple of months — plan for a paid plan or ask for an old-history cleanup.
- Limits: `TRACKED_MAX_PER_USER` (default 10,000), `TRACKED_STALE_HOURS` (default 20).

## Dashboard, dialogs, "Soon" badges, and a shareable Tracked Products view

- **Dashboard** (`/dashboard`, the page you land on after login) now shows your real data: Buy Box won / lost / none / unknown / not-yet-checked
  across your tracked ASINs (each tile links to that filtered list), how many you're priced above the Buy Box on, the ASINs furthest above it,
  data freshness and live refresh progress, plan usage, and quick actions. Each card loads independently, so one problem never blanks the page.
  New endpoint: `GET /api/dashboard`. It reads the `gap` column from migration `0007_tracked_scale.sql`, so run that first.
- **Confirmation dialogs and toasts** replace the browser's plain pop-ups. Removing more than 100 ASINs at once asks you to type `REMOVE`;
  destructive dialogs put keyboard focus on Cancel; Esc cancels. Success messages are toasts that fade away; errors stay visible longer.
- **Sidebar:** pages that aren't built yet (Competitor Research, Price History, Sales Rank, Buy Box, AI Recommendations) carry a small "Soon" badge.
- **Tracked Products keeps your view in the page address** — search, status, label, sort, page and rows-per-page. Refresh, Back and bookmarks all
  keep it, and you can share a filtered view as a link (e.g. `/tracked-products?status=LOST&sort=gap`).
- Not included: a "latest sourcing checks" panel. Sourcing results are only held in memory for an hour; showing history would mean saving them
  to the database first (a separate feature).

## Dashboard v2 (modelled on Repricer.com's, from your own Buy Box data)

**Run `supabase/migrations/0008_dashboard_insights.sql` in the Supabase SQL editor BEFORE deploying** (after 0005–0007). It saves who holds each
Buy Box and the lowest offer price on every check, adds a "lowest priced" flag, and two reporting functions.

- **Live activity:** tracked listings, Buy Box won / lost, priced above the Buy Box, Amazon holds the Buy Box, lowest priced.
- **Buy Box ownership** over 7 / 14 / 30 days (won vs lost per day), plus a **current status** donut.
- **Top competitors:** the sellers holding the Buy Box on listings you don't hold. Amazon's API gives seller IDs, not names; click an ID to open the storefront.
- **Insights** tabs with counts and the top 10 of each: priced above the Buy Box, near misses (≤ £1 above), Amazon holds it, no Buy Box,
  checks failing, best-ranked listings you've won. Each links to the full filtered list in Tracked Products.
- New endpoints: `GET /api/dashboard/insights/:key`, `/buybox-trend?days=`, `/competitors`.
- **Fills in over time:** the trend needs a few days of daily checks, and "top competitors" fills in as ASINs are re-checked (the holder is saved on each check).
- **Not here yet (needs Linnworks orders and stock):** revenue, units sold, profit, dead stock, stock cover, sales drops — shown as "Soon".
  Repricing features (min/max price rules, repricing activity) don't apply: this app doesn't change your prices.

## Import your Amazon listings into Tracked Products

**Run `supabase/migrations/0009_listings_import.sql` in the Supabase SQL editor BEFORE deploying** (after 0005–0008). It adds SKU, listing status,
stock, fulfilment (FBA/FBM) and listing-price columns, and makes search cover the SKU too.

- **What it does:** asks Amazon's Reports API for `GET_MERCHANT_LISTINGS_ALL_DATA` (every listing on your seller account), then brings the watchlist in line:
  new active listings are added with the label "Amazon listings" and checked straight away; ASINs already tracked get their SKU, stock, status and price
  refreshed (your labels are never touched); listings that were imported before but are no longer on Amazon are marked "No longer listed" (history stays).
- **Where:** Tracked Products → "Your Amazon listings" → **Import / sync now**. It runs in the background (a few minutes for Amazon to build the report) and the
  panel is only shown to the account owner (the email(s) in `ADMIN_EMAILS`). Inactive listings (out of stock etc.) are only added if you tick the box.
- **Daily sync:** add a cron-job.org job `POST <backend-url>/api/cron/listings-import` with header `x-cron-secret: <CRON_SECRET>`, once a day. It needs
  `LISTINGS_IMPORT_USER_ID` = your user id (Supabase → Authentication → Users) so it knows whose watchlist to fill. It imports active listings only.
- **Needs an Amazon permission:** your SP-API app must have the **Product Listing** or **Inventory and Order Tracking** role (Seller Central → Develop Apps → your
  app → Edit), and you must re-authorise to get a fresh refresh token after adding it. Without it the import fails with a message saying so.
- **Our price** now falls back to the price on your active listing when Amazon's offer data doesn't include your offer, so it's filled in for every listing.
- **Limit:** the import stops at `TRACKED_MAX_PER_USER` and tells you how many it left out — raise it if you track more than 10,000.
- The Tracked Products CSV export now includes SKU, fulfilment, listing status and quantity.
- Not included yet: the finer inactive reasons Seller Central shows (search suppressed, pricing issue, approval required…) come from other Amazon reports.

## Linnworks: stock details test

Connections now has a second button, **Test stock details**. It reads (still read-only) a few single-unit items with their barcode, stock in every
location and supplier prices, plus one bundle ("Pack of 6") and the components it is made of. Bundles carry no barcode or cost of their own in Linnworks —
those live on the single items inside — so the stock features need this to cost a bundle properly. Each request tries a few shapes and reports which worked.
