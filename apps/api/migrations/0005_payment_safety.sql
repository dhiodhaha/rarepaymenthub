-- Double-payment safety: payments can be canceled by the app, and a second paid payment
-- for the same order reference is flagged with duplicate_of so the owner can refund it.
-- payments is rebuilt because SQLite cannot alter the status CHECK constraint.

PRAGMA defer_foreign_keys = on;

-- DROP TABLE runs an implicit DELETE that would fire webhook_deliveries' ON DELETE SET NULL,
-- so keep the delivery -> payment links and restore them after the swap.
CREATE TABLE _delivery_payment_links AS
  SELECT id, payment_id FROM webhook_deliveries WHERE payment_id IS NOT NULL;

CREATE TABLE payments_new (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  provider TEXT NOT NULL CHECK (provider IN ('piti', 'sumopod', 'manual', 'rare')),
  provider_payment_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  reference TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('qris', 'va', 'card', 'bank_transfer', 'free')),
  va_bank TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'failed', 'refunded', 'canceled')),
  paid_late INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'IDR',
  amount INTEGER NOT NULL,
  fee INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  net INTEGER NOT NULL,
  fee_payer TEXT NOT NULL DEFAULT 'merchant' CHECK (fee_payer IN ('merchant', 'customer')),
  description TEXT,
  customer_json TEXT,
  return_url TEXT,
  qris_content TEXT,
  qris_expires_at TEXT,
  va_bank_name TEXT,
  va_number TEXT,
  card_url TEXT,
  provider_checkout_url TEXT,
  raw_provider_json TEXT,
  expires_at TEXT,
  paid_at TEXT,
  unique_code INTEGER,
  transfer_json TEXT,
  claimed_at TEXT,
  proof_url TEXT,
  payer_note TEXT,
  reviewed_at TEXT,
  reviewed_by TEXT,
  review_note TEXT,
  product_id TEXT,
  subscription_id TEXT,
  coupon_id TEXT,
  discount INTEGER NOT NULL DEFAULT 0,
  canceled_at TEXT,
  duplicate_of TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(app_id, mode, idempotency_key)
);

INSERT INTO payments_new (
  id, app_id, mode, provider, provider_payment_id, idempotency_key, reference, method, va_bank,
  status, paid_late, currency, amount, fee, total, net, fee_payer, description, customer_json,
  return_url, qris_content, qris_expires_at, va_bank_name, va_number, card_url,
  provider_checkout_url, raw_provider_json, expires_at, paid_at, unique_code, transfer_json,
  claimed_at, proof_url, payer_note, reviewed_at, reviewed_by, review_note, product_id,
  subscription_id, coupon_id, discount, created_at, updated_at
)
SELECT
  id, app_id, mode, provider, provider_payment_id, idempotency_key, reference, method, va_bank,
  status, paid_late, currency, amount, fee, total, net, fee_payer, description, customer_json,
  return_url, qris_content, qris_expires_at, va_bank_name, va_number, card_url,
  provider_checkout_url, raw_provider_json, expires_at, paid_at, unique_code, transfer_json,
  claimed_at, proof_url, payer_note, reviewed_at, reviewed_by, review_note, product_id,
  subscription_id, coupon_id, discount, created_at, updated_at
FROM payments;

DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;

UPDATE webhook_deliveries
SET payment_id = (
  SELECT l.payment_id FROM _delivery_payment_links l WHERE l.id = webhook_deliveries.id
)
WHERE id IN (SELECT id FROM _delivery_payment_links);

DROP TABLE _delivery_payment_links;

CREATE INDEX IF NOT EXISTS idx_payments_app_created ON payments (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_provider_id ON payments (provider, provider_payment_id);
CREATE INDEX IF NOT EXISTS idx_payments_mode_status ON payments (mode, status, created_at DESC);

-- Two pending manual transfers can never share the same amount to transfer.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_manual_pending_total
  ON payments (mode, total)
  WHERE provider = 'manual' AND status = 'pending';

-- Finds open or paid payments for an order reference quickly.
CREATE INDEX IF NOT EXISTS idx_payments_reference ON payments (app_id, mode, reference, status);
