-- Offers are current-state rows (unlike price_history, which is append-only
-- per §8/§10) — each seller should have at most one active offer row per
-- product, updated in place as price/stock change. This constraint is what
-- ProductsService.getOffers()'s upsert(... onConflict: 'product_id,seller_id')
-- relies on.

alter table offers
  add constraint offers_product_seller_unique unique (product_id, seller_id);
