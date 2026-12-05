-- Initial D1 schema for Rare Payment Hub (api.buildwithrare.com)
-- API keys are stored as SHA-256 hashes (show-once); webhook_secret is AES-256-GCM encrypted at rest.

CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  app_url TEXT,
  detected_stack TEXT,
  default_provider TEXT NOT NULL DEFAULT 'piti' CHECK (default_provider IN ('piti', 'sumopod')),
  allow_piti_va_fallback INTEGER NOT NULL DEFAULT 1,
  test_api_key_hash TEXT NOT NULL UNIQUE,
  test_api_key_hint TEXT NOT NULL,
  live_api_key_hash TEXT NOT NULL UNIQUE,
  live_api_key_hint TEXT NOT NULL,
  webhook_url TEXT,
  webhook_secret_enc TEXT NOT NULL,
  webhook_secret_hint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_api_call_at TEXT,
  last_mode_seen TEXT CHECK (last_mode_seen IN ('test', 'live')),
  last_webhook_ok_at TEXT,
  last_webhook_status INTEGER,
  last_webhook_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apps_test_key_hash ON apps (test_api_key_hash);
CREATE INDEX IF NOT EXISTS idx_apps_live_key_hash ON apps (live_api_key_hash);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  provider TEXT NOT NULL CHECK (provider IN ('piti', 'sumopod')),
  provider_payment_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  reference TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('qris', 'va', 'card')),
  va_bank TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'failed', 'refunded')),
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(app_id, mode, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_payments_app_created ON payments (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_provider_id ON payments (provider, provider_payment_id);
CREATE INDEX IF NOT EXISTS idx_payments_mode_status ON payments (mode, status, created_at DESC);

CREATE TABLE IF NOT EXISTS inbound_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('piti', 'sumopod', 'rare_sim')),
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payment_id TEXT,
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  UNIQUE(provider, provider_event_id)
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  target_url TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'succeeded', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  response_body TEXT,
  error_message TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL,
  last_attempt_at TEXT,
  delivered_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_deliveries_app_created ON webhook_deliveries (app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deliveries_status_created ON webhook_deliveries (status, created_at DESC);
