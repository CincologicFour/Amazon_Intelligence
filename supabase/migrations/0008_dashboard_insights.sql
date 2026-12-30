-- Dashboard v2: who holds each Buy Box, whether we're the cheapest, and two reporting functions.
-- Run this BEFORE deploying the matching code. (Needs 0005–0007 first.)

-- Saved on every check, so "top competitors" and "lowest priced" don't need another lookup.
alter table tracked_products add column if not exists buy_box_seller_id text;
alter table tracked_products add column if not exists lowest_new_price numeric(12,2);
alter table tracked_products add column if not exists is_lowest boolean
  generated always as (our_price is not null and lowest_new_price is not null and our_price <= lowest_new_price) stored;

create index if not exists idx_tracked_user_status on tracked_products (user_id, last_status);

-- Buy Box won / lost per day across a person's tracked ASINs (the latest check each day counts, so a double refresh isn't double-counted).
create or replace function tracked_buybox_trend(p_user uuid, p_days int)
returns table (day date, won bigint, lost bigint)
language sql stable as $$
  select d.day,
         count(*) filter (where d.we_won is true),
         count(*) filter (where d.we_won is false)
    from (
      select distinct on (h.product_id, (h."timestamp" at time zone 'UTC')::date)
             h.product_id,
             (h."timestamp" at time zone 'UTC')::date as day,
             h.we_won
        from buy_box_history h
       where h."timestamp" >= now() - make_interval(days => greatest(p_days, 1))
         and h.product_id in (select t.product_id from tracked_products t where t.user_id = p_user and t.product_id is not null)
       order by h.product_id, (h."timestamp" at time zone 'UTC')::date, h."timestamp" desc
    ) d
   group by d.day
   order by d.day
$$;

-- Sellers currently holding the Buy Box on ASINs the person tracks but doesn't hold, biggest first.
create or replace function tracked_buybox_holders(p_user uuid, p_limit int)
returns table (seller_id text, asins bigint)
language sql stable as $$
  select t.buy_box_seller_id, count(*)::bigint
    from tracked_products t
   where t.user_id = p_user and t.last_status = 'LOST' and t.buy_box_seller_id is not null
   group by t.buy_box_seller_id
   order by count(*) desc, t.buy_box_seller_id
   limit greatest(p_limit, 1)
$$;
