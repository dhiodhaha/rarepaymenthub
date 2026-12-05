import { and, desc, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import { createDb } from '../db/client';
import { apps, coupons, products, subscriptions } from '../db/schema';
import { RareApiError } from '../lib/errors';
import { createPrefixedId } from '../lib/id';
import type { AdminAuthVariables } from '../middleware/admin-auth';
import type { AppAuthVariables } from '../middleware/auth';
import type { FetchLike } from '../providers/types';
import {
  cancelSubscription,
  couponInputSchema,
  couponUpdateSchema,
  createCheckout,
  findSubscription,
  productInputSchema,
  productUpdateSchema,
  renewSubscription,
  runSubscriptionMaintenance,
  serializeCoupon,
  serializeProduct,
  serializeSubscription,
} from '../services/commerce';
import { VA_BANKS, type Env } from '../types/env';

const paymentChoiceSchema = z.object({
  method: z.enum(['qris', 'va', 'card', 'bank_transfer']).default('qris'),
  va_bank: z.enum(VA_BANKS).optional(),
  provider: z.enum(['piti', 'sumopod']).optional(),
  return_url: z.string().url().max(2048).optional(),
  expires_in: z.number().int().min(60).max(86400).optional(),
});

const checkoutSchema = paymentChoiceSchema.extend({
  /** Product id or lookup_key. */
  product: z.string().trim().min(1).max(64),
  coupon_code: z.string().trim().max(32).optional(),
  customer_ref: z.string().trim().max(128).optional(),
  customer: z
    .object({
      name: z.string().trim().max(120).optional(),
      email: z.string().email().optional(),
      phone: z.string().trim().max(32).optional(),
    })
    .optional(),
});

const cancelSchema = z.object({
  at_period_end: z.boolean().default(true),
});

async function readJson<T>(raw: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, label: string): Promise<T> {
  let json: unknown = {};
  if (raw.trim()) {
    try {
      json = JSON.parse(raw);
    } catch {
      throw new RareApiError(400, 'invalid_json', 'Request body must be valid JSON.');
    }
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new RareApiError(400, 'invalid_request', `Invalid ${label}.`, { issues: parsed.error.issues });
  }
  return parsed.data;
}

function requireIdempotencyKey(header: string | undefined): string {
  const key = header?.trim();
  if (!key) {
    throw new RareApiError(400, 'missing_idempotency_key', 'Header "Idempotency-Key" is required.');
  }
  return key;
}

/** App-facing commerce endpoints, mounted inside the authenticated /v1 router. */
export function registerV1CommerceRoutes(
  router: Hono<{ Bindings: Env; Variables: AppAuthVariables }>,
  fetchFn: FetchLike,
) {
  router.get('/products', async (c) => {
    const db = createDb(c.env.DB);
    const rows = await db
      .select()
      .from(products)
      .where(and(eq(products.appId, c.get('appRow').id), eq(products.active, 1)))
      .orderBy(products.price);
    return c.json({ object: 'list', data: rows.map(serializeProduct) });
  });

  router.post('/checkouts', async (c) => {
    const idempotencyKey = requireIdempotencyKey(c.req.header('Idempotency-Key'));
    const body = await readJson(await c.req.text(), checkoutSchema, 'checkout');
    const db = createDb(c.env.DB);
    const { result, created } = await createCheckout(
      c.env,
      db,
      {
        app: c.get('appRow'),
        mode: c.get('mode'),
        idempotencyKey,
        product: body.product,
        couponCode: body.coupon_code,
        customer: body.customer,
        customerRef: body.customer_ref,
        method: body.method,
        vaBank: body.va_bank,
        provider: body.provider,
        returnUrl: body.return_url,
        expiresIn: body.expires_in,
      },
      fetchFn,
    );
    return c.json(result, created ? 201 : 200);
  });

  router.get('/subscriptions', async (c) => {
    const db = createDb(c.env.DB);
    const conditions = [eq(subscriptions.appId, c.get('appRow').id), eq(subscriptions.mode, c.get('mode'))];
    const customerRef = c.req.query('customer_ref');
    if (customerRef) conditions.push(eq(subscriptions.customerRef, customerRef));
    const rows = await db
      .select()
      .from(subscriptions)
      .where(and(...conditions))
      .orderBy(desc(subscriptions.createdAt))
      .limit(100);
    const productRows = await db.select().from(products).where(eq(products.appId, c.get('appRow').id));
    const byId = new Map(productRows.map((p) => [p.id, p]));
    return c.json({ object: 'list', data: rows.map((r) => serializeSubscription(r, byId.get(r.productId))) });
  });

  router.get('/subscriptions/:id', async (c) => {
    const db = createDb(c.env.DB);
    const sub = await findSubscription(db, c.get('appRow').id, c.get('mode'), c.req.param('id'));
    const product = await db.select().from(products).where(eq(products.id, sub.productId)).get();
    return c.json(serializeSubscription(sub, product));
  });

  router.post('/subscriptions/:id/renew', async (c) => {
    const idempotencyKey = requireIdempotencyKey(c.req.header('Idempotency-Key'));
    const body = await readJson(await c.req.text(), paymentChoiceSchema, 'renewal');
    const db = createDb(c.env.DB);
    const { result, created } = await renewSubscription(
      c.env,
      db,
      {
        app: c.get('appRow'),
        mode: c.get('mode'),
        idempotencyKey,
        subscriptionId: c.req.param('id'),
        method: body.method,
        vaBank: body.va_bank,
        provider: body.provider,
        returnUrl: body.return_url,
        expiresIn: body.expires_in,
      },
      fetchFn,
    );
    return c.json(result, created ? 201 : 200);
  });

  router.post('/subscriptions/:id/cancel', async (c) => {
    const body = await readJson(await c.req.text(), cancelSchema, 'cancel request');
    const db = createDb(c.env.DB);
    const sub = await findSubscription(db, c.get('appRow').id, c.get('mode'), c.req.param('id'));
    const updated = await cancelSubscription(c.env, db, sub, body.at_period_end, fetchFn);
    const product = await db.select().from(products).where(eq(products.id, updated.productId)).get();
    return c.json(serializeSubscription(updated, product));
  });
}

/** Owner-facing catalog management, mounted inside the authenticated /admin/api router. */
export function registerAdminCommerceRoutes(
  router: Hono<{ Bindings: Env; Variables: AdminAuthVariables }>,
  fetchFn: FetchLike,
) {
  const requireApp = async (db: ReturnType<typeof createDb>, id: string) => {
    const appRow = await db.select().from(apps).where(eq(apps.id, id)).get();
    if (!appRow) throw new RareApiError(404, 'app_not_found', 'Project not found.');
    return appRow;
  };

  router.get('/apps/:id/products', async (c) => {
    const db = createDb(c.env.DB);
    const appRow = await requireApp(db, c.req.param('id'));
    const rows = await db.select().from(products).where(eq(products.appId, appRow.id)).orderBy(products.price);
    return c.json({ data: rows.map(serializeProduct) });
  });

  router.post('/apps/:id/products', async (c) => {
    const body = await readJson(await c.req.text(), productInputSchema, 'product');
    const db = createDb(c.env.DB);
    const appRow = await requireApp(db, c.req.param('id'));
    const clash = await db
      .select()
      .from(products)
      .where(and(eq(products.appId, appRow.id), eq(products.lookupKey, body.lookup_key)))
      .get();
    if (clash) throw new RareApiError(409, 'lookup_key_taken', `lookup_key "${body.lookup_key}" already exists.`);

    const now = new Date().toISOString();
    const id = createPrefixedId('prod');
    await db.insert(products).values({
      id,
      appId: appRow.id,
      lookupKey: body.lookup_key,
      name: body.name,
      description: body.description ?? null,
      price: body.price,
      interval: body.interval,
      intervalCount: body.interval === 'one_time' ? 1 : body.interval_count,
      active: body.active ? 1 : 0,
      metadataJson: body.metadata ? JSON.stringify(body.metadata) : null,
      createdAt: now,
      updatedAt: now,
    });
    const row = (await db.select().from(products).where(eq(products.id, id)).get())!;
    return c.json({ data: serializeProduct(row) }, 201);
  });

  // Price and name can change; interval can't, because live subscriptions depend on it.
  router.patch('/products/:id', async (c) => {
    const body = await readJson(await c.req.text(), productUpdateSchema, 'product update');
    const db = createDb(c.env.DB);
    const existing = await db.select().from(products).where(eq(products.id, c.req.param('id'))).get();
    if (!existing) throw new RareApiError(404, 'product_not_found', 'Product not found.');
    await db
      .update(products)
      .set({
        ...(body.name !== undefined && { name: body.name }),
        ...(body.description !== undefined && { description: body.description ?? null }),
        ...(body.price !== undefined && { price: body.price }),
        ...(body.active !== undefined && { active: body.active ? 1 : 0 }),
        ...(body.metadata !== undefined && { metadataJson: body.metadata ? JSON.stringify(body.metadata) : null }),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(products.id, existing.id));
    const row = (await db.select().from(products).where(eq(products.id, existing.id)).get())!;
    return c.json({ data: serializeProduct(row) });
  });

  router.get('/apps/:id/coupons', async (c) => {
    const db = createDb(c.env.DB);
    const appRow = await requireApp(db, c.req.param('id'));
    const rows = await db
      .select()
      .from(coupons)
      .where(eq(coupons.appId, appRow.id))
      .orderBy(desc(coupons.createdAt));
    return c.json({ data: rows.map(serializeCoupon) });
  });

  router.post('/apps/:id/coupons', async (c) => {
    const body = await readJson(await c.req.text(), couponInputSchema, 'coupon');
    const db = createDb(c.env.DB);
    const appRow = await requireApp(db, c.req.param('id'));
    const clash = await db
      .select()
      .from(coupons)
      .where(and(eq(coupons.appId, appRow.id), eq(coupons.code, body.code)))
      .get();
    if (clash) throw new RareApiError(409, 'coupon_code_taken', `Coupon "${body.code}" already exists.`);

    const now = new Date().toISOString();
    const id = createPrefixedId('cpn');
    await db.insert(coupons).values({
      id,
      appId: appRow.id,
      code: body.code,
      percentOff: body.percent_off ?? null,
      amountOff: body.amount_off ?? null,
      duration: body.duration,
      productIdsJson: body.product_ids && body.product_ids.length > 0 ? JSON.stringify(body.product_ids) : null,
      maxRedemptions: body.max_redemptions ?? null,
      expiresAt: body.expires_at ?? null,
      active: body.active ? 1 : 0,
      createdAt: now,
      updatedAt: now,
    });
    const row = (await db.select().from(coupons).where(eq(coupons.id, id)).get())!;
    return c.json({ data: serializeCoupon(row) }, 201);
  });

  router.patch('/coupons/:id', async (c) => {
    const body = await readJson(await c.req.text(), couponUpdateSchema, 'coupon update');
    const db = createDb(c.env.DB);
    const existing = await db.select().from(coupons).where(eq(coupons.id, c.req.param('id'))).get();
    if (!existing) throw new RareApiError(404, 'coupon_not_found', 'Coupon not found.');
    await db
      .update(coupons)
      .set({
        ...(body.active !== undefined && { active: body.active ? 1 : 0 }),
        ...(body.max_redemptions !== undefined && { maxRedemptions: body.max_redemptions }),
        ...(body.expires_at !== undefined && { expiresAt: body.expires_at }),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(coupons.id, existing.id));
    const row = (await db.select().from(coupons).where(eq(coupons.id, existing.id)).get())!;
    return c.json({ data: serializeCoupon(row) });
  });

  router.get('/subscriptions', async (c) => {
    const db = createDb(c.env.DB);
    const conditions = [eq(subscriptions.mode, c.req.query('mode') === 'live' ? 'live' : 'test')];
    const appId = c.req.query('app_id');
    if (appId) conditions.push(eq(subscriptions.appId, appId));
    const status = c.req.query('status');
    if (status === 'incomplete' || status === 'active' || status === 'past_due' || status === 'canceled' || status === 'expired') {
      conditions.push(eq(subscriptions.status, status));
    }
    const [rows, productRows, appRows] = await Promise.all([
      db
        .select()
        .from(subscriptions)
        .where(and(...conditions))
        .orderBy(desc(subscriptions.createdAt))
        .limit(200),
      db.select().from(products),
      db.select().from(apps),
    ]);
    const productById = new Map(productRows.map((p) => [p.id, p]));
    const appById = new Map(appRows.map((a) => [a.id, a]));
    return c.json({
      data: rows.map((r) => ({
        ...serializeSubscription(r, productById.get(r.productId)),
        app_name: appById.get(r.appId)?.name ?? r.appId,
      })),
    });
  });

  router.post('/subscriptions/:id/cancel', async (c) => {
    const body = await readJson(await c.req.text(), cancelSchema, 'cancel request');
    const db = createDb(c.env.DB);
    const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, c.req.param('id'))).get();
    if (!sub) throw new RareApiError(404, 'subscription_not_found', 'Subscription not found.');
    const updated = await cancelSubscription(c.env, db, sub, body.at_period_end, fetchFn);
    return c.json({ data: serializeSubscription(updated) });
  });

  // Same job the cron trigger runs; handy for testing reminders without waiting.
  router.post('/subscriptions/maintenance', async (c) => {
    const db = createDb(c.env.DB);
    return c.json({ data: await runSubscriptionMaintenance(c.env, db, new Date(), fetchFn) });
  });
}
