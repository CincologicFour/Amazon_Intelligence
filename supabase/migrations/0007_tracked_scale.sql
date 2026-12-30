-- Makes Tracked Products work at thousands of ASINs (paging, search, filtering and sorting happen in the database).
-- Run this BEFORE deploying the matching code: the list now reads these columns.

-- What the table shows and sorts on, saved on the row itself on every check (so a page of results is one cheap query).
alter table tracked_products add column if not exists title text;
alter table tracked_products add column if not exists buy_box_price numeric(12,2);
alter table tracked_products add column if not exists sales_rank integer;
alter table tracked_products add column if not exists currency text;

-- Worked out by the database, so we can sort and search on them without fetching everything.
alter table tracked_products add column if not exists gap numeric(12,2)
  generated always as (our_price - buy_box_price) stored;            -- our price minus Buy Box price
alter table tracked_products add column if not exists search_text text
  generated always as (lower(asin || ' ' || coalesce(title, '') || ' ' || coalesce(label, ''))) stored;

-- Fill in the new columns for ASINs that have already been checked.
update tracked_products t
   set title = p.title,
       buy_box_price = p.current_buy_box,
       sales_rank = p.current_sales_rank,
       currency = p.currency
  from products p
 where p.id = t.product_id;

create index if not exists idx_tracked_user_created on tracked_products (user_id, created_at desc);
create index if not exists idx_tracked_user_checked on tracked_products (user_id, last_checked_at);
create index if not exists idx_tracked_checked on tracked_products (last_checked_at);

-- Label list for the filter dropdown, with how many ASINs have each.
create or replace function tracked_label_counts(p_user uuid)
returns table (label text, n bigint)
language sql stable as $$
  select t.label, count(*)::bigint
    from tracked_products t
   where t.user_id = p_user and t.label is not null
   group by t.label
   order by t.label
$$;
