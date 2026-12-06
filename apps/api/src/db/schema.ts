import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const apps = sqliteTable('apps', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  appUrl: text('app_url'),
  detectedStack: text('detected_stack'),
  defaultProvider: text('default_provider', { enum: ['piti', 'sumopod'] })
    .notNull()
    .default('piti'),
  allowPitiVaFallback: integer('allow_piti_va_fallback').notNull().default(1),
  testApiKeyHash: text('test_api_key_hash').notNull().unique(),
  testApiKeyHint: text('test_api_key_hint').notNull(),
  liveApiKeyHash: text('live_api_key_hash').notNull().unique(),
  liveApiKeyHint: text('live_api_key_hint').notNull(),
  webhookUrl: text('webhook_url'),
  webhookSecretEnc: text('webhook_secret_enc').notNull(),
  webhookSecretHint: text('webhook_secret_hint').notNull(),
  enabled: integer('enabled').notNull().default(1),
  lastApiCallAt: text('last_api_call_at'),
  lastModeSeen: text('last_mode_seen', { enum: ['test', 'live'] }),
  lastWebhookOkAt: text('last_webhook_ok_at'),
  lastWebhookStatus: integer('last_webhook_status'),
  lastWebhookError: text('last_webhook_error'),
  manualTransferJson: text('manual_transfer_json'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const payments = sqliteTable('payments', {
  id: text('id').primaryKey(),
  appId: text('app_id')
    .notNull()
    .references(() => apps.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: ['test', 'live'] }).notNull(),
  provider: text('provider', { enum: ['piti', 'sumopod', 'manual', 'rare'] }).notNull(),
  providerPaymentId: text('provider_payment_id').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  reference: text('reference').notNull(),
  method: text('method', { enum: ['qris', 'va', 'card', 'bank_transfer', 'free'] }).notNull(),
  vaBank: text('va_bank'),
  status: text('status', { enum: ['pending', 'paid', 'expired', 'failed', 'refunded', 'canceled'] }).notNull(),
  paidLate: integer('paid_late').notNull().default(0),
  currency: text('currency').notNull().default('IDR'),
  amount: integer('amount').notNull(),
  fee: integer('fee').notNull().default(0),
  total: integer('total').notNull(),
  net: integer('net').notNull(),
  feePayer: text('fee_payer', { enum: ['merchant', 'customer'] }).notNull().default('merchant'),
  description: text('description'),
  customerJson: text('customer_json'),
  returnUrl: text('return_url'),
  qrisContent: text('qris_content'),
  qrisExpiresAt: text('qris_expires_at'),
  vaBankName: text('va_bank_name'),
  vaNumber: text('va_number'),
  cardUrl: text('card_url'),
  providerCheckoutUrl: text('provider_checkout_url'),
  rawProviderJson: text('raw_provider_json'),
  expiresAt: text('expires_at'),
  paidAt: text('paid_at'),
  uniqueCode: integer('unique_code'),
  transferJson: text('transfer_json'),
  claimedAt: text('claimed_at'),
  proofUrl: text('proof_url'),
  payerNote: text('payer_note'),
  reviewedAt: text('reviewed_at'),
  reviewedBy: text('reviewed_by'),
  reviewNote: text('review_note'),
  productId: text('product_id'),
  subscriptionId: text('subscription_id'),
  couponId: text('coupon_id'),
  discount: integer('discount').notNull().default(0),
  canceledAt: text('canceled_at'),
  /** Set when another payment for the same reference was already paid: refund this one. */
  duplicateOf: text('duplicate_of'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  appId: text('app_id')
    .notNull()
    .references(() => apps.id, { onDelete: 'cascade' }),
  lookupKey: text('lookup_key').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  price: integer('price').notNull(),
  interval: text('interval', { enum: ['one_time', 'month', 'year'] }).notNull().default('one_time'),
  intervalCount: integer('interval_count').notNull().default(1),
  active: integer('active').notNull().default(1),
  metadataJson: text('metadata_json'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const coupons = sqliteTable('coupons', {
  id: text('id').primaryKey(),
  appId: text('app_id')
    .notNull()
    .references(() => apps.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  percentOff: integer('percent_off'),
  amountOff: integer('amount_off'),
  duration: text('duration', { enum: ['once', 'forever'] }).notNull().default('once'),
  productIdsJson: text('product_ids_json'),
  maxRedemptions: integer('max_redemptions'),
  redeemedCount: integer('redeemed_count').notNull().default(0),
  expiresAt: text('expires_at'),
  active: integer('active').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const subscriptions = sqliteTable('subscriptions', {
  id: text('id').primaryKey(),
  appId: text('app_id')
    .notNull()
    .references(() => apps.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: ['test', 'live'] }).notNull(),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  customerRef: text('customer_ref'),
  customerJson: text('customer_json'),
  status: text('status', {
    enum: ['incomplete', 'active', 'past_due', 'canceled', 'expired'],
  }).notNull(),
  couponId: text('coupon_id'),
  currentPeriodStart: text('current_period_start'),
  currentPeriodEnd: text('current_period_end'),
  cancelAtPeriodEnd: integer('cancel_at_period_end').notNull().default(0),
  canceledAt: text('canceled_at'),
  dueNotifiedFor: text('due_notified_for'),
  latestPaymentId: text('latest_payment_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export type ProductRow = typeof products.$inferSelect;
export type CouponRow = typeof coupons.$inferSelect;
export type SubscriptionRow = typeof subscriptions.$inferSelect;

export const hubSettings = sqliteTable('hub_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const inboundEvents = sqliteTable('inbound_events', {
  id: text('id').primaryKey(),
  provider: text('provider', { enum: ['piti', 'sumopod', 'rare_sim'] }).notNull(),
  providerEventId: text('provider_event_id').notNull(),
  eventType: text('event_type').notNull(),
  paymentId: text('payment_id'),
  payloadJson: text('payload_json').notNull(),
  receivedAt: text('received_at').notNull(),
});

export const webhookDeliveries = sqliteTable('webhook_deliveries', {
  id: text('id').primaryKey(),
  appId: text('app_id')
    .notNull()
    .references(() => apps.id, { onDelete: 'cascade' }),
  paymentId: text('payment_id').references(() => payments.id, { onDelete: 'set null' }),
  mode: text('mode', { enum: ['test', 'live'] }).notNull(),
  eventId: text('event_id').notNull(),
  eventType: text('event_type').notNull(),
  targetUrl: text('target_url').notNull(),
  payloadJson: text('payload_json').notNull(),
  status: text('status', { enum: ['queued', 'succeeded', 'failed'] }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  httpStatus: integer('http_status'),
  responseBody: text('response_body'),
  errorMessage: text('error_message'),
  durationMs: integer('duration_ms'),
  createdAt: text('created_at').notNull(),
  lastAttemptAt: text('last_attempt_at'),
  deliveredAt: text('delivered_at'),
});

export type AppRow = typeof apps.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;
