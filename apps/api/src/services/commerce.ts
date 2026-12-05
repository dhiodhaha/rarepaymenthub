import { and, eq, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { RareDb } from '../db/client';
import {
  apps,
  coupons,
  payments,
  products,
  subscriptions,
  type AppRow,
  type CouponRow,
  type PaymentRow,
  type ProductRow,
  type SubscriptionRow,
} from '../db/schema';
import { RareApiError } from '../lib/errors';
import { createPrefixedId } from '../lib/id';
import type { FetchLike } from '../providers/types';
import type {
  CustomerInput,
  Env,
  NormalizedPayment,
  PaymentMethod,
  PaymentMode,
  ProviderName,
  VaBank,
} from '../types/env';
import { createPayment, serializePayment } from './payments';
import { enqueueAppWebhook } from './webhooks';

/** Days before period end that subscription.due is sent. */
export const RENEWAL_NOTICE_DAYS = 3;
/** Days after period end a past_due subscription stays recoverable before it expires. */
export const GRACE_DAYS = 3;
/** Unpaid first checkouts are abandoned after this long. */
const INCOMPLETE_TTL_DAYS = 2;

const DAY_MS = 86_400_000;

// --- Schemas --------------------------------------------------------------------

export const productInputSchema = z.object({
  lookup_key: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9_-]+$/, 'lookup_key may contain lowercase letters, numbers, _ and -.'),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).nullable().optional(),
  price: z.number().int().min(1000),
  interval: z.enum(['one_time', 'month', 'year']).default('one_time'),
  interval_count: z.number().int().min(1).max(12).default(1),
  active: z.boolean().default(true),
  metadata: z.record(z.string()).nullable().optional(),
});

export const productUpdateSchema = productInputSchema
  .omit({ lookup_key: true, interval: true, interval_count: true })
  .partial();

export const couponInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/, 'Code may contain letters, numbers, _ and -.')
      .transform((s) => s.toUpperCase()),
    percent_off: z.number().int().min(1).max(99).nullable().optional(),
    amount_off: z.number().int().min(1).nullable().optional(),
    duration: z.enum(['once', 'forever']).default('once'),
    product_ids: z.array(z.string()).max(50).nullable().optional(),
    max_redemptions: z.number().int().min(1).nullable().optional(),
    expires_at: z.string().datetime().nullable().optional(),
    active: z.boolean().default(true),
  })
  .refine((c) => (c.percent_off ?? null) === null !== ((c.amount_off ?? null) === null), {
    message: 'Set exactly one of percent_off or amount_off.',
  });

export const couponUpdateSchema = z.object({
  active: z.boolean().optional(),
  max_redemptions: z.number().int().min(1).nullable().optional(),
  expires_at: z.string().datetime().nullable().optional(),
});

// --- Serialization ----------------------------------------------------------------

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function serializeProduct(row: ProductRow) {
  return {
    id: row.id,
    object: 'product' as const,
    app_id: row.appId,
    lookup_key: row.lookupKey,
    name: row.name,
    description: row.description,
    price: row.price,
    currency: 'IDR' as const,
    interval: row.interval,
    interval_count: row.intervalCount,
    active: Boolean(row.active),
    metadata: parseJson<Record<string, string>>(row.metadataJson),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function serializeCoupon(row: CouponRow) {
  return {
    id: row.id,
    object: 'coupon' as const,
    app_id: row.appId,
    code: row.code,
    percent_off: row.percentOff,
    amount_off: row.amountOff,
    duration: row.duration,
    product_ids: parseJson<string[]>(row.productIdsJson),
    max_redemptions: row.maxRedemptions,
    redeemed_count: row.redeemedCount,
    expires_at: row.expiresAt,
    active: Boolean(row.active),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function serializeSubscription(row: SubscriptionRow, product?: ProductRow | null) {
  return {
    id: row.id,
    object: 'subscription' as const,
    app_id: row.appId,
    mode: row.mode,
    status: row.status,
    product_id: row.productId,
    product: product ? serializeProduct(product) : null,
    customer_ref: row.customerRef,
    customer: parseJson<CustomerInput>(row.customerJson),
    coupon_id: row.couponId,
    current_period_start: row.currentPeriodStart,
    current_period_end: row.currentPeriodEnd,
    cancel_at_period_end: Boolean(row.cancelAtPeriodEnd),
    canceled_at: row.canceledAt,
    latest_payment_id: row.latestPaymentId,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export type SerializedSubscription = ReturnType<typeof serializeSubscription>;

// --- Lookups ------------------------------------------------------------------------

export async function findProduct(db: RareDb, appId: string, idOrKey: string): Promise<ProductRow> {
  const row =
    (await db
      .select()
      .from(products)
      .where(and(eq(products.appId, appId), eq(products.id, idOrKey)))
      .get()) ??
    (await db
      .select()
      .from(products)
      .where(and(eq(products.appId, appId), eq(products.lookupKey, idOrKey)))
      .get());
  if (!row) throw new RareApiError(404, 'product_not_found', `Product "${idOrKey}" not found.`);
  return row;
}

export async function findSubscription(
  db: RareDb,
  appId: string,
  mode: PaymentMode,
  id: string,
): Promise<SubscriptionRow> {
  const row = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.id, id), eq(subscriptions.appId, appId), eq(subscriptions.mode, mode)))
    .get();
  if (!row) throw new RareApiError(404, 'subscription_not_found', `Subscription "${id}" not found.`);
  return row;
}

async function loadProduct(db: RareDb, id: string): Promise<ProductRow | null> {
  return (await db.select().from(products).where(eq(products.id, id)).get()) ?? null;
}

// --- Pricing ------------------------------------------------------------------------

export interface Pricing {
  list_price: number;
  discount: number;
  amount: number;
  coupon: ReturnType<typeof serializeCoupon> | null;
}

function couponProblem(coupon: CouponRow, product: ProductRow, now: Date): string | null {
  if (!coupon.active) return 'This coupon is no longer active.';
  if (coupon.expiresAt && coupon.expiresAt <= now.toISOString()) return 'This coupon has expired.';
  if (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions) {
    return 'This coupon has reached its redemption limit.';
  }
  const allowed = parseJson<string[]>(coupon.productIdsJson);
  if (allowed && allowed.length > 0 && !allowed.includes(product.id)) {
    return 'This coupon does not apply to this product.';
  }
  return null;
}

export function priceWithCoupon(product: ProductRow, coupon: CouponRow | null): Pricing {
  let discount = 0;
  if (coupon) {
    discount = coupon.percentOff
      ? Math.round((product.price * coupon.percentOff) / 100)
      : Math.min(coupon.amountOff ?? 0, product.price);
  }
  return {
    list_price: product.price,
    discount,
    amount: product.price - discount,
    coupon: coupon ? serializeCoupon(coupon) : null,
  };
}

async function resolveCoupon(
  db: RareDb,
  app: AppRow,
  product: ProductRow,
  code: string | undefined,
): Promise<CouponRow | null> {
  if (!code) return null;
  const coupon = await db
    .select()
    .from(coupons)
    .where(and(eq(coupons.appId, app.id), eq(coupons.code, code.trim().toUpperCase())))
    .get();
  if (!coupon) throw new RareApiError(404, 'coupon_not_found', `Coupon "${code}" not found.`);
  const problem = couponProblem(coupon, product, new Date());
  if (problem) throw new RareApiError(422, 'coupon_invalid', problem);
  return coupon;
}

// --- Period math ----------------------------------------------------------------------

export function addInterval(fromIso: string, interval: 'month' | 'year', count: number): string {
  const from = new Date(fromIso);
  const months = interval === 'year' ? 12 * count : count;
  const target = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1));
  // Clamp to the last day of the target month (Jan 31 + 1 month -> Feb 28/29).
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  target.setUTCHours(from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds(), from.getUTCMilliseconds());
  return target.toISOString();
}

// --- Checkout ----------------------------------------------------------------------------

export interface PaymentChoice {
  method: PaymentMethod;
  vaBank?: VaBank;
  provider?: ProviderName;
  returnUrl?: string;
  expiresIn?: number;
}

export interface CheckoutCommand extends PaymentChoice {
  app: AppRow;
  mode: PaymentMode;
  idempotencyKey: string;
  product: string;
  couponCode?: string;
  customer?: CustomerInput;
  customerRef?: string;
}

export interface CheckoutResult {
  payment: NormalizedPayment;
  subscription: SerializedSubscription | null;
  pricing: Pricing;
}

async function existingCheckout(
  db: RareDb,
  app: AppRow,
  mode: PaymentMode,
  idempotencyKey: string,
): Promise<PaymentRow | null> {
  return (
    (await db
      .select()
      .from(payments)
      .where(
        and(eq(payments.appId, app.id), eq(payments.mode, mode), eq(payments.idempotencyKey, idempotencyKey)),
      )
      .get()) ?? null
  );
}

async function replayCheckout(db: RareDb, row: PaymentRow): Promise<CheckoutResult> {
  const product = row.productId ? await loadProduct(db, row.productId) : null;
  const sub = row.subscriptionId
    ? await db.select().from(subscriptions).where(eq(subscriptions.id, row.subscriptionId)).get()
    : null;
  const coupon = row.couponId ? await db.select().from(coupons).where(eq(coupons.id, row.couponId)).get() : null;
  return {
    payment: serializePayment(row),
    subscription: sub ? serializeSubscription(sub, product) : null,
    pricing: {
      list_price: row.amount + row.discount,
      discount: row.discount,
      amount: row.amount,
      coupon: coupon ? serializeCoupon(coupon) : null,
    },
  };
}

export async function createCheckout(
  env: Env,
  db: RareDb,
  cmd: CheckoutCommand,
  fetchFn: FetchLike = fetch,
): Promise<{ result: CheckoutResult; created: boolean }> {
  const prior = await existingCheckout(db, cmd.app, cmd.mode, cmd.idempotencyKey);
  if (prior) return { result: await replayCheckout(db, prior), created: false };

  const product = await findProduct(db, cmd.app.id, cmd.product);
  if (!product.active) throw new RareApiError(422, 'product_inactive', 'This product is not for sale.');

  const coupon = await resolveCoupon(db, cmd.app, product, cmd.couponCode);
  const pricing = priceWithCoupon(product, coupon);
  if (pricing.amount < 1000) {
    throw new RareApiError(422, 'amount_too_low', 'The discounted price must be at least Rp1.000.');
  }

  const now = new Date().toISOString();
  let sub: SubscriptionRow | null = null;
  if (product.interval !== 'one_time') {
    const subId = createPrefixedId('sub');
    await db.insert(subscriptions).values({
      id: subId,
      appId: cmd.app.id,
      mode: cmd.mode,
      productId: product.id,
      customerRef: cmd.customerRef ?? null,
      customerJson: cmd.customer ? JSON.stringify(cmd.customer) : null,
      status: 'incomplete',
      couponId: coupon?.id ?? null,
      createdAt: now,
      updatedAt: now,
    });
    sub = (await db.select().from(subscriptions).where(eq(subscriptions.id, subId)).get())!;
  }

  let payment: NormalizedPayment;
  try {
    ({ payment } = await createPayment(
      env,
      db,
      {
        app: cmd.app,
        mode: cmd.mode,
        idempotencyKey: cmd.idempotencyKey,
        amount: pricing.amount,
        reference: sub ? sub.id : `${product.lookupKey}-${cmd.idempotencyKey}`.slice(0, 64),
        method: cmd.method,
        vaBank: cmd.vaBank,
        provider: cmd.provider,
        description: product.name,
        customer: cmd.customer,
        returnUrl: cmd.returnUrl,
        expiresIn: cmd.expiresIn,
        productId: product.id,
        subscriptionId: sub?.id,
        couponId: coupon?.id,
        discount: pricing.discount,
      },
      fetchFn,
    ));
  } catch (err) {
    if (sub) await db.delete(subscriptions).where(eq(subscriptions.id, sub.id));
    throw err;
  }

  if (sub) {
    await db
      .update(subscriptions)
      .set({ latestPaymentId: payment.id, updatedAt: now })
      .where(eq(subscriptions.id, sub.id));
    sub = (await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id)).get())!;
  }

  return {
    result: { payment, subscription: sub ? serializeSubscription(sub, product) : null, pricing },
    created: true,
  };
}

export interface RenewCommand extends PaymentChoice {
  app: AppRow;
  mode: PaymentMode;
  idempotencyKey: string;
  subscriptionId: string;
}

/** Creates the payment for the next period. QRIS/VA can't auto-debit, so the app asks the customer to pay it. */
export async function renewSubscription(
  env: Env,
  db: RareDb,
  cmd: RenewCommand,
  fetchFn: FetchLike = fetch,
): Promise<{ result: CheckoutResult; created: boolean }> {
  const prior = await existingCheckout(db, cmd.app, cmd.mode, cmd.idempotencyKey);
  if (prior) return { result: await replayCheckout(db, prior), created: false };

  const sub = await findSubscription(db, cmd.app.id, cmd.mode, cmd.subscriptionId);
  if (sub.status === 'incomplete') {
    throw new RareApiError(409, 'subscription_incomplete', 'Pay the first checkout before renewing.');
  }
  if (sub.status === 'canceled' || sub.cancelAtPeriodEnd) {
    throw new RareApiError(409, 'subscription_canceled', 'This subscription is canceled and cannot be renewed.');
  }

  const product = await loadProduct(db, sub.productId);
  if (!product) throw new RareApiError(404, 'product_not_found', 'The subscribed product no longer exists.');

  // Only "forever" coupons carry over to renewals, and only while still valid.
  let coupon: CouponRow | null = null;
  if (sub.couponId) {
    const c = await db.select().from(coupons).where(eq(coupons.id, sub.couponId)).get();
    if (c && c.duration === 'forever' && c.active && (!c.expiresAt || c.expiresAt > new Date().toISOString())) {
      coupon = c;
    }
  }
  const pricing = priceWithCoupon(product, coupon);

  const { payment } = await createPayment(
    env,
    db,
    {
      app: cmd.app,
      mode: cmd.mode,
      idempotencyKey: cmd.idempotencyKey,
      amount: pricing.amount,
      reference: sub.id,
      method: cmd.method,
      vaBank: cmd.vaBank,
      provider: cmd.provider,
      description: `${product.name} renewal`,
      customer: parseJson<CustomerInput>(sub.customerJson) ?? undefined,
      returnUrl: cmd.returnUrl,
      expiresIn: cmd.expiresIn,
      productId: product.id,
      subscriptionId: sub.id,
      couponId: coupon?.id,
      discount: pricing.discount,
    },
    fetchFn,
  );

  const now = new Date().toISOString();
  await db.update(subscriptions).set({ latestPaymentId: payment.id, updatedAt: now }).where(eq(subscriptions.id, sub.id));
  const updated = (await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id)).get())!;
  return { result: { payment, subscription: serializeSubscription(updated, product), pricing }, created: true };
}

// --- Lifecycle ------------------------------------------------------------------------

async function emitSubscriptionEvent(
  env: Env,
  db: RareDb,
  sub: SubscriptionRow,
  eventType: string,
  fetchFn: FetchLike,
): Promise<void> {
  const appRow = await db.select().from(apps).where(eq(apps.id, sub.appId)).get();
  if (!appRow?.webhookUrl) return;
  await enqueueAppWebhook(
    env,
    db,
    {
      app: appRow,
      mode: sub.mode,
      eventType,
      extraData: serializeSubscription(sub, await loadProduct(db, sub.productId)),
    },
    { inline: !env.WEBHOOK_QUEUE, fetchFn },
  );
}

/** Called once when a payment transitions to paid: redeems its coupon and activates or extends its subscription. */
export async function onCommercePaymentPaid(
  env: Env,
  db: RareDb,
  payment: PaymentRow,
  fetchFn: FetchLike = fetch,
): Promise<void> {
  if (payment.couponId) {
    await db
      .update(coupons)
      .set({ redeemedCount: sql`${coupons.redeemedCount} + 1`, updatedAt: new Date().toISOString() })
      .where(eq(coupons.id, payment.couponId));
  }

  if (!payment.subscriptionId) return;
  const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, payment.subscriptionId)).get();
  if (!sub) return;
  const product = await loadProduct(db, sub.productId);
  if (!product || product.interval === 'one_time') return;

  const nowIso = new Date().toISOString();
  const paidAt = payment.paidAt ?? nowIso;
  // Renewing an active or past_due subscription continues from the old period end, so paying
  // early or a few days late never shifts the billing date. A lapsed one restarts from today.
  const continues =
    (sub.status === 'active' || sub.status === 'past_due') && sub.currentPeriodEnd !== null;
  const start = continues ? sub.currentPeriodEnd! : paidAt;
  const end = addInterval(start, product.interval, product.intervalCount);
  // Never had a period: this is the first successful payment, even if the checkout was abandoned meanwhile.
  const firstActivation = sub.currentPeriodStart === null;

  await db
    .update(subscriptions)
    .set({
      status: 'active',
      currentPeriodStart: start,
      currentPeriodEnd: end,
      dueNotifiedFor: null,
      latestPaymentId: payment.id,
      updatedAt: nowIso,
    })
    .where(eq(subscriptions.id, sub.id));

  const updated = (await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id)).get())!;
  await emitSubscriptionEvent(
    env,
    db,
    updated,
    firstActivation ? 'subscription.activated' : 'subscription.renewed',
    fetchFn,
  );
}

export async function cancelSubscription(
  env: Env,
  db: RareDb,
  sub: SubscriptionRow,
  atPeriodEnd: boolean,
  fetchFn: FetchLike = fetch,
): Promise<SubscriptionRow> {
  if (sub.status === 'canceled' || sub.status === 'expired') {
    throw new RareApiError(409, 'subscription_ended', `Subscription is already "${sub.status}".`);
  }
  const now = new Date().toISOString();
  const immediate = !atPeriodEnd || sub.status !== 'active';

  await db
    .update(subscriptions)
    .set(
      immediate
        ? { status: 'canceled', canceledAt: now, cancelAtPeriodEnd: 0, updatedAt: now }
        : { cancelAtPeriodEnd: 1, canceledAt: now, updatedAt: now },
    )
    .where(eq(subscriptions.id, sub.id));
  const updated = (await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id)).get())!;
  await emitSubscriptionEvent(
    env,
    db,
    updated,
    immediate ? 'subscription.canceled' : 'subscription.updated',
    fetchFn,
  );
  return updated;
}

export interface MaintenanceReport {
  due: number;
  past_due: number;
  expired: number;
  canceled: number;
  abandoned: number;
}

/** Runs on the cron trigger: sends renewal reminders and moves subscriptions through their lifecycle. */
export async function runSubscriptionMaintenance(
  env: Env,
  db: RareDb,
  now: Date = new Date(),
  fetchFn: FetchLike = fetch,
): Promise<MaintenanceReport> {
  const nowIso = now.toISOString();
  const report: MaintenanceReport = { due: 0, past_due: 0, expired: 0, canceled: 0, abandoned: 0 };

  const transition = async (sub: SubscriptionRow, set: Partial<SubscriptionRow>, event: string | null) => {
    await db
      .update(subscriptions)
      .set({ ...set, updatedAt: nowIso })
      .where(eq(subscriptions.id, sub.id));
    if (event) {
      const updated = (await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id)).get())!;
      await emitSubscriptionEvent(env, db, updated, event, fetchFn);
    }
  };

  const noticeHorizon = new Date(now.getTime() + RENEWAL_NOTICE_DAYS * DAY_MS).toISOString();
  const active = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.status, 'active'), lte(subscriptions.currentPeriodEnd, noticeHorizon)));

  for (const sub of active) {
    const end = sub.currentPeriodEnd!;
    if (end <= nowIso) {
      if (sub.cancelAtPeriodEnd) {
        await transition(sub, { status: 'canceled' }, 'subscription.canceled');
        report.canceled += 1;
      } else {
        await transition(sub, { status: 'past_due' }, 'subscription.past_due');
        report.past_due += 1;
      }
    } else if (!sub.cancelAtPeriodEnd && sub.dueNotifiedFor !== end) {
      await transition(sub, { dueNotifiedFor: end }, 'subscription.due');
      report.due += 1;
    }
  }

  const graceCutoff = new Date(now.getTime() - GRACE_DAYS * DAY_MS).toISOString();
  const lapsed = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.status, 'past_due'), lte(subscriptions.currentPeriodEnd, graceCutoff)));
  for (const sub of lapsed) {
    await transition(sub, { status: 'expired' }, 'subscription.expired');
    report.expired += 1;
  }

  const abandonCutoff = new Date(now.getTime() - INCOMPLETE_TTL_DAYS * DAY_MS).toISOString();
  const abandoned = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.status, 'incomplete'), lte(subscriptions.createdAt, abandonCutoff)));
  for (const sub of abandoned) {
    // Never activated, so the app has nothing to revoke: no webhook.
    await transition(sub, { status: 'expired' }, null);
    report.abandoned += 1;
  }

  return report;
}
