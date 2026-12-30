-- Our own (Vitapoint) price on each tracked ASIN, as of the last check. Null when you have no offer on it,
-- or when SPAPI_SELLER_ID isn't set so we can't tell which offer is yours.
alter table tracked_products add column if not exists our_price numeric(12,2);
