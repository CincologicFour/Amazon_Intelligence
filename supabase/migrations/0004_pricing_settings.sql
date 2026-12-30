-- Per-user multi-channel pricing settings (margins/postage/fees per channel + VAT/Prime/LL/category/rank).
create table if not exists pricing_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null,
  updated_at timestamptz not null default now()
);
alter table pricing_settings enable row level security;
create policy "pricing_settings_owner" on pricing_settings for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
