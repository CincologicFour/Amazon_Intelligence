-- Import of your own Amazon listings into Tracked Products (SKU, status, stock, fulfilment, listing price).
-- Run this BEFORE deploying the matching code.

alter table tracked_products add column if not exists source text not null default 'MANUAL';   -- MANUAL / AMAZON_LISTINGS
alter table tracked_products add column if not exists sku text;
alter table tracked_products add column if not exists listing_status text;                    -- ACTIVE / INACTIVE / INCOMPLETE / REMOVED
alter table tracked_products add column if not exists listing_quantity integer;
alter table tracked_products add column if not exists fulfillment text;                       -- FBA / FBM
alter table tracked_products add column if not exists listing_price numeric(12,2);
alter table tracked_products add column if not exists listing_seen_at timestamptz;

-- Search now covers the SKU too (a generated column, so it's rebuilt automatically).
alter table tracked_products drop column if exists search_text;
alter table tracked_products add column search_text text
  generated always as (lower(asin || ' ' || coalesce(sku, '') || ' ' || coalesce(title, '') || ' ' || coalesce(label, ''))) stored;

create index if not exists idx_tracked_user_source on tracked_products (user_id, source);
