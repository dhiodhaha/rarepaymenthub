-- Products, coupons and invoice-based subscriptions (phase 4).

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  -- Stable handle apps and agents use instead of the id, e.g. "pro_monthly".
  lookup_key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  price INTEGER NOT NULL CHECK (price > 0),
  interval TEXT NOT NULL DEFAULT 'one_time' CHECK (interval IN ('one_time', 'month', 'year')),
  interval_count INTEGER NOT NULL DEFAULT 1 CHECK (interval_count BETWEEN 1 AND 12),
  active INTEGER NOT NULL DEFAULT 1,
  metadata_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(app_id, lookup_key)
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  percent_off INTEGER CHECK (percent_off BETWEEN 1 AND 100),
  amount_off INTEGER CHECK (amount_off > 0),
  -- once: first payment only; forever: every subscription renewal too.
  duration TEXT NOT NULL DEFAULT 'once' CHECK (duration IN ('once', 'forever')),
  product_ids_json TEXT,
  max_redemptions INTEGER,
  redeemed_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(app_id, code),
  CHECK ((percent_off IS NULL) <> (amount_off IS NULL))
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  product_id TEXT NOT NULL REFERENCES products(id),
  -- The app's own user/account id, so it can look subscriptions up.
  customer_ref TEXT,
  customer_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('incomplete', 'active', 'past_due', 'canceled', 'expired')),
  coupon_id TEXT REFERENCES coupons(id) ON DELETE SET NULL,
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  canceled_at TEXT,
  -- current_period_end for which subscription.due was already sent.
  due_notified_for TEXT,
  latest_payment_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_app_customer ON subscriptions (app_id, mode, customer_ref);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status_period ON subscriptions (status, current_period_end);

ALTER TABLE payments ADD COLUMN product_id TEXT;
ALTER TABLE payments ADD COLUMN subscription_id TEXT;
ALTER TABLE payments ADD COLUMN coupon_id TEXT;
ALTER TABLE payments ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
