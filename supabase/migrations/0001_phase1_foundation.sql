-- Phase 1 Foundation migration
-- Amazon Intelligence & AI Listing Optimization Platform

create extension if not exists "uuid-ossp";

-- ============================================================
-- profiles (§39)
-- ============================================================
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text,
  plan text not null default 'FREE' check (plan in ('FREE','STARTER','PRO')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table profiles enable row level security;
create policy "profiles: own row" on profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

-- ============================================================
-- marketplaces (§3) — seeded config, not hard-coded in app code
-- ============================================================
create table marketplaces (
  id text primary key,               -- e.g. 'UK','US','IN'
  keepa_domain_id smallint not null,
  amazon_domain text not null,
  currency text not null,
  locale text not null,
  country text not null,
  language text not null,
  timezone text not null,
  active boolean not null default false
);

insert into marketplaces (id, keepa_domain_id, amazon_domain, currency, locale, country, language, timezone, active) values
  ('UK', 2, 'amazon.co.uk', 'GBP', 'en-GB', 'United Kingdom', 'en', 'Europe/London', true),
  ('US', 1, 'amazon.com',   'USD', 'en-US', 'United States',  'en', 'America/New_York', false),
  ('IN', 10,'amazon.in',    'INR', 'en-IN', 'India',          'en', 'Asia/Kolkata', false),
  ('DE', 3, 'amazon.de',    'EUR', 'de-DE', 'Germany',        'de', 'Europe/Berlin', false),
  ('FR', 4, 'amazon.fr',    'EUR', 'fr-FR', 'France',         'fr', 'Europe/Paris', false),
  ('IT', 8, 'amazon.it',    'EUR', 'it-IT', 'Italy',          'it', 'Europe/Rome', false),
  ('ES', 9, 'amazon.es',    'EUR', 'es-ES', 'Spain',          'es', 'Europe/Madrid', false),
  ('CA', 6, 'amazon.ca',    'CAD', 'en-CA', 'Canada',         'en', 'America/Toronto', false),
  ('AU', 11,'amazon.com.au','AUD', 'en-AU', 'Australia',      'en', 'Australia/Sydney', false);

-- ============================================================
-- products (§7)
-- ============================================================
create table products (
  id uuid primary key default uuid_generate_v4(),
  asin text not null,
  marketplace_id text not null references marketplaces(id),
  parent_asin text,
  title text,
  brand text,
  manufacturer text,
  product_group text,
  category text,
  subcategory text,
  product_type text,
  image_url text,
  rating numeric(3,2),
  review_count integer,
  current_price numeric(12,2),
  current_buy_box numeric(12,2),
  current_sales_rank integer,
  currency text,
  availability text,
  is_amazon_selling boolean default false,
  raw_provider_data jsonb,
  last_provider_sync timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (asin, marketplace_id)
);

create index idx_products_asin on products (asin);
create index idx_products_marketplace on products (marketplace_id);
create index idx_products_asin_marketplace on products (asin, marketplace_id);
create index idx_products_brand on products (brand);
create index idx_products_category on products (category);
create index idx_products_sales_rank on products (current_sales_rank);

alter table products enable row level security;
create policy "products: readable by authenticated users" on products
  for select using (auth.role() = 'authenticated');

-- ============================================================
-- price_history (§8) — append-only
-- ============================================================
create type price_type as enum ('AMAZON','BUY_BOX','NEW','USED','FBA','FBM','LIST_PRICE','WAREHOUSE');

create table price_history (
  id uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products(id) on delete cascade,
  "timestamp" timestamptz not null,
  price_type price_type not null,
  price numeric(12,2) not null,
  shipping numeric(12,2) default 0,
  currency text not null,
  source text not null default 'KEEPA',
  created_at timestamptz not null default now()
);

create index idx_price_history_product_ts on price_history (product_id, "timestamp");
create index idx_price_history_product_type_ts on price_history (product_id, price_type, "timestamp");

alter table price_history enable row level security;
create policy "price_history: readable by authenticated users" on price_history
  for select using (auth.role() = 'authenticated');

-- ============================================================
-- sales_rank_history (§9)
-- ============================================================
create table sales_rank_history (
  id uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products(id) on delete cascade,
  "timestamp" timestamptz not null,
  category text,
  sales_rank integer not null,
  source text not null default 'KEEPA',
  created_at timestamptz not null default now()
);

create index idx_srh_product_ts on sales_rank_history (product_id, "timestamp");
create index idx_srh_category_rank on sales_rank_history (category, sales_rank);

alter table sales_rank_history enable row level security;
create policy "sales_rank_history: readable by authenticated users" on sales_rank_history
  for select using (auth.role() = 'authenticated');

-- ============================================================
-- sellers (§11)
-- ============================================================
create table sellers (
  id uuid primary key default uuid_generate_v4(),
  provider_seller_id text not null,
  seller_name text,
  rating numeric(5,2),
  rating_count integer,
  country text,
  is_amazon boolean default false,
  first_seen timestamptz,
  last_seen timestamptz,
  raw_data jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_seller_id)
);

alter table sellers enable row level security;
create policy "sellers: readable by authenticated users" on sellers
  for select using (auth.role() = 'authenticated');

-- ============================================================
-- offers (§10)
-- ============================================================
create table offers (
  id uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products(id) on delete cascade,
  seller_id uuid references sellers(id),
  seller_name text,
  price numeric(12,2),
  shipping numeric(12,2) default 0,
  total_price numeric(12,2),
  currency text,
  condition text,
  is_fba boolean default false,
  is_prime boolean default false,
  is_amazon boolean default false,
  buy_box boolean default false,
  stock integer,
  offer_position integer,
  first_seen timestamptz,
  last_seen timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_offers_product on offers (product_id);

alter table offers enable row level security;
create policy "offers: readable by authenticated users" on offers
  for select using (auth.role() = 'authenticated');

-- ============================================================
-- buy_box_history (§12)
-- ============================================================
create table buy_box_history (
  id uuid primary key default uuid_generate_v4(),
  product_id uuid not null references products(id) on delete cascade,
  "timestamp" timestamptz not null,
  seller_id uuid references sellers(id),
  price numeric(12,2),
  is_amazon boolean default false,
  source text not null default 'KEEPA'
);

create index idx_bbh_product_ts on buy_box_history (product_id, "timestamp");

alter table buy_box_history enable row level security;
create policy "buy_box_history: readable by authenticated users" on buy_box_history
  for select using (auth.role() = 'authenticated');

-- ============================================================
-- usage_records (§40)
-- ============================================================
create table usage_records (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in
    ('ASIN_LOOKUP','PRODUCT_ANALYSIS','AI_ANALYSIS','LISTING_OPTIMIZATION','KEYWORD_ANALYSIS','PRODUCT_FINDER')),
  credits integer not null default 1,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create index idx_usage_user_created on usage_records (user_id, created_at);

alter table usage_records enable row level security;
create policy "usage_records: own rows" on usage_records
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- ai_analyses (§31) — cache keyed on input_hash
-- ============================================================
create table ai_analyses (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users(id) on delete set null,
  product_id uuid references products(id) on delete cascade,
  analysis_type text not null,
  input_hash text not null,
  model text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create unique index idx_ai_analyses_hash on ai_analyses (analysis_type, input_hash, model);

alter table ai_analyses enable row level security;
create policy "ai_analyses: own rows" on ai_analyses
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- plan_limits (§40) — configurable, not hard-coded in app code
-- ============================================================
create table plan_limits (
  plan text primary key check (plan in ('FREE','STARTER','PRO')),
  asin_lookups_per_month integer not null,
  ai_analyses_per_month integer not null
);

insert into plan_limits (plan, asin_lookups_per_month, ai_analyses_per_month) values
  ('FREE', 10, 5),
  ('STARTER', 100, 50),
  ('PRO', 1000, 500);
