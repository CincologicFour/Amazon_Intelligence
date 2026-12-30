-- Tracked Products: a per-user watchlist of ASINs that the app re-checks on a schedule.
-- Each check also writes a snapshot into price_history / sales_rank_history / buy_box_history
-- (those tables existed already but nothing wrote to them) — that is where the history comes from,
-- because Amazon's API only ever returns current values.
create table if not exists tracked_products (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid references products(id) on delete set null,
  asin text not null,
  marketplace_id text not null default 'UK',
  label text,
  last_status text,                -- WON / LOST / NO_BUY_BOX / UNKNOWN from the last check
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (user_id, asin, marketplace_id)
);

create index if not exists idx_tracked_products_user on tracked_products (user_id);

alter table tracked_products enable row level security;
create policy "tracked_products_owner" on tracked_products
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Whether WE held the Buy Box at that moment (null = couldn't tell, e.g. no seller ID configured).
alter table buy_box_history add column if not exists we_won boolean;
