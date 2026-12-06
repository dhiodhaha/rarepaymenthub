import { and, desc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { createDb } from '../db/client';
import {
  apps,
  coupons,
  payments,
  products,
  subscriptions,
  webhookDeliveries,
  type AppRow,
} from '../db/schema';
import { encryptSecret, sha256Hex } from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import { createAppKeys, createPrefixedId, maskSecret } from '../lib/id';
import {
  createAdminAuthMiddleware,
  type AdminAuthVariables,
} from '../middleware/admin-auth';
import { resolveAvailableMethods } from '../providers/router';
import type { FetchLike } from '../providers/types';
import {
  describeBankTransferMethod,
  expireStaleManualTransfers,
  getAppManualTransferConfig,
  getManualTransferSettings,
  manualTransferSettingsSchema,
  reviewManualTransfer,
  saveManualTransferSettings,
} from '../services/manual-transfer';
import {
  couponInputSchema,
  productInputSchema,
  serializeCoupon,
  serializeProduct,
  serializeSubscription,
} from '../services/commerce';
import { serializePayment, simulatePaymentOutcome } from '../services/payments';
import { replayDelivery, sendTestWebhook } from '../services/webhooks';
import type { Env, PaymentMode, ProviderName } from '../types/env';
import { deriveConnectionState } from './admin';
import { publicBaseUrl } from '../lib/base-url';
import { PAYMENT_SAFETY_RULES } from '../lib/payment-safety';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'rare_list_projects',
    description:
      'List all projects registered in Rare Payment Hub with connection status, active provider (piti/sumopod), VA fallback setting, and webhook health.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'rare_create_project',
    description:
      'Register a new project in Rare Payment Hub and return its one-time rare_test_, rare_live_, and whsec_ credentials plus a ready-to-paste .env block.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Display name of the project (e.g. Undangan Digital)' },
        slug: { type: 'string', description: 'Optional lowercase slug (auto-generated if omitted)' },
        app_url: { type: 'string', description: 'Optional public URL of the project' },
        webhook_url: { type: 'string', description: 'Optional webhook receiver URL' },
        default_provider: { type: 'string', enum: ['piti', 'sumopod'], default: 'piti' },
        allow_piti_va_fallback: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_switch_provider',
    description:
      'Switch a project between Piti and Sumopod instantly (zero redeploy), or update its VA fallback and webhook_url.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug'],
      properties: {
        app_id_or_slug: { type: 'string', description: 'Project ID (app_...) or slug' },
        default_provider: { type: 'string', enum: ['piti', 'sumopod'] },
        allow_piti_va_fallback: { type: 'boolean' },
        webhook_url: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_check_methods',
    description:
      'Probe real-time payment method availability (QRIS, VA 8 banks, Credit Card), ux mode (native_qr / native_va / redirect), and fees for a project.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug'],
      properties: {
        app_id_or_slug: { type: 'string', description: 'Project ID or slug' },
        mode: { type: 'string', enum: ['test', 'live'], default: 'test' },
        amount: { type: 'integer', description: 'Amount in IDR (default 150000)', default: 150000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_get_checkout_blueprint',
    description:
      'Return a dynamic, brand-agnostic checkout wireframe blueprint tailored to the project’s currently active payment methods and display modes (native_qr, native_va, redirect via checkout_url) so AI builds future-proof checkout UI that automatically adapts when switching providers.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug'],
      properties: {
        app_id_or_slug: { type: 'string', description: 'Project ID or slug' },
        mode: { type: 'string', enum: ['test', 'live'], default: 'test' },
        amount: { type: 'integer', description: 'Sample amount in IDR (default 99000)', default: 99000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_test_webhook',
    description:
      'Send a signed webhook.test event (X-Rare-Signature) to a project webhook_url and return HTTP status, latency, and response body.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug'],
      properties: {
        app_id_or_slug: { type: 'string' },
        mode: { type: 'string', enum: ['test', 'live'], default: 'test' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_list_payments',
    description: 'List recent transactions across all projects or for one project.',
    inputSchema: {
      type: 'object',
      properties: {
        app_id_or_slug: { type: 'string' },
        mode: { type: 'string', enum: ['test', 'live'], default: 'test' },
        status: {
          type: 'string',
          enum: ['all', 'pending', 'paid', 'expired', 'failed', 'refunded', 'canceled', 'awaiting_review'],
          description: 'awaiting_review = manual bank transfers waiting for the owner to approve or reject.',
        },
        limit: { type: 'integer', default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_simulate_payment',
    description:
      'Simulate a sandbox (test mode) payment transitioning to paid, expired, or failed and dispatch its signed outbound webhook.',
    inputSchema: {
      type: 'object',
      required: ['payment_id'],
      properties: {
        payment_id: { type: 'string' },
        outcome: { type: 'string', enum: ['paid', 'expired', 'failed'], default: 'paid' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_list_deliveries',
    description: 'Inspect recent outbound webhook delivery attempts (optionally errors_only).',
    inputSchema: {
      type: 'object',
      properties: {
        app_id_or_slug: { type: 'string' },
        mode: { type: 'string', enum: ['test', 'live'], default: 'test' },
        errors_only: { type: 'boolean', default: false },
        limit: { type: 'integer', default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_review_manual_transfer',
    description:
      'Approve (-> paid, sends payment.paid) or reject (-> failed) a manual bank transfer after checking the bank mutation for its exact transfer_amount. List candidates with rare_list_payments status=awaiting_review.',
    inputSchema: {
      type: 'object',
      required: ['payment_id', 'decision'],
      properties: {
        payment_id: { type: 'string' },
        decision: { type: 'string', enum: ['approve', 'reject'] },
        note: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_manual_transfer_settings',
    description:
      'Read the global manual bank transfer settings, or replace them by passing `settings` (enabled, direction subtract|add, max_code, min_amount, expires_in seconds, accounts[{bank, bank_name, account_number, account_name}]).',
    inputSchema: {
      type: 'object',
      properties: {
        settings: { type: 'object' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_list_products',
    description: 'List a project\'s products (one-time and subscription plans) with prices in IDR and lookup_keys.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug'],
      properties: { app_id_or_slug: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_upsert_product',
    description:
      'Create a product, or update name/description/price/active of an existing one with the same lookup_key. interval: one_time | month | year (interval cannot change after creation). Apps sell it via POST /v1/checkouts { product: "<lookup_key>" }.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug', 'lookup_key', 'name', 'price'],
      properties: {
        app_id_or_slug: { type: 'string' },
        lookup_key: { type: 'string', description: 'e.g. pro_monthly' },
        name: { type: 'string' },
        description: { type: 'string' },
        price: { type: 'integer', description: 'IDR, at least 1000' },
        interval: { type: 'string', enum: ['one_time', 'month', 'year'], default: 'one_time' },
        interval_count: { type: 'integer', default: 1 },
        active: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_create_coupon',
    description:
      'Create a coupon code for a project: exactly one of percent_off (1-100) or amount_off (IDR). duration once = first payment only, forever = also every subscription renewal. A 100% (or full-amount) coupon makes checkout free: no gateway is called, the payment is recorded as provider rare / method free / amount 0, and a forever one renews the subscription automatically. Optional product_ids, max_redemptions, expires_at (ISO).',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug', 'code'],
      properties: {
        app_id_or_slug: { type: 'string' },
        code: { type: 'string' },
        percent_off: { type: 'integer' },
        amount_off: { type: 'integer' },
        duration: { type: 'string', enum: ['once', 'forever'], default: 'once' },
        product_ids: { type: 'array', items: { type: 'string' } },
        max_redemptions: { type: 'integer' },
        expires_at: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_list_subscriptions',
    description: 'List subscriptions for a project (optionally by status or customer_ref) with period dates.',
    inputSchema: {
      type: 'object',
      required: ['app_id_or_slug'],
      properties: {
        app_id_or_slug: { type: 'string' },
        mode: { type: 'string', enum: ['test', 'live'], default: 'test' },
        status: { type: 'string', enum: ['incomplete', 'active', 'past_due', 'canceled', 'expired'] },
        customer_ref: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rare_replay_delivery',
    description: 'Replay a specific outbound webhook delivery by delivery ID (del_...).',
    inputSchema: {
      type: 'object',
      required: ['delivery_id'],
      properties: {
        delivery_id: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
];

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || createPrefixedId('app', 6).toLowerCase()
  );
}

async function findApp(db: ReturnType<typeof createDb>, idOrSlug: string): Promise<AppRow> {
  const byId = await db.select().from(apps).where(eq(apps.id, idOrSlug)).get();
  if (byId) return byId;
  const bySlug = await db.select().from(apps).where(eq(apps.slug, idOrSlug)).get();
  if (bySlug) return bySlug;
  throw new RareApiError(404, 'app_not_found', `Project "${idOrSlug}" not found.`);
}

async function executeMcpTool(
  env: Env,
  baseUrl: string,
  name: string,
  args: Record<string, unknown>,
  fetchFn: FetchLike,
): Promise<unknown> {
  const db = createDb(env.DB);

  switch (name) {
    case 'rare_list_projects': {
      const rows = await db.select().from(apps).orderBy(desc(apps.createdAt));
      return {
        count: rows.length,
        projects: rows.map((a) => ({
          id: a.id,
          slug: a.slug,
          name: a.name,
          connection_state: deriveConnectionState(a),
          default_provider: a.defaultProvider,
          allow_piti_va_fallback: Boolean(a.allowPitiVaFallback),
          webhook_url: a.webhookUrl,
          detected_stack: a.detectedStack,
          test_api_key_hint: a.testApiKeyHint,
          live_api_key_hint: a.liveApiKeyHint,
          last_api_call_at: a.lastApiCallAt,
          last_webhook_error: a.lastWebhookError,
        })),
      };
    }

    case 'rare_create_project': {
      const projectName = String(args.name ?? '').trim();
      if (!projectName) throw new RareApiError(400, 'invalid_request', 'name is required.');
      const slug = args.slug ? String(args.slug).trim() : slugify(projectName);
      const existing = await db.select().from(apps).where(eq(apps.slug, slug)).get();
      if (existing) throw new RareApiError(409, 'slug_taken', `Slug "${slug}" already exists.`);

      const masterKey = env.ENCRYPTION_KEY?.trim() || env.ADMIN_TOKEN?.trim();
      if (!masterKey) throw new RareApiError(503, 'encryption_key_missing', 'ENCRYPTION_KEY missing.');

      const now = new Date().toISOString();
      const id = createPrefixedId('app');
      const keys = createAppKeys();
      const [testHash, liveHash, webhookSecretEnc] = await Promise.all([
        sha256Hex(keys.testApiKey),
        sha256Hex(keys.liveApiKey),
        encryptSecret(keys.webhookSecret, masterKey),
      ]);

      const provider: ProviderName = args.default_provider === 'sumopod' ? 'sumopod' : 'piti';
      const fallback = args.allow_piti_va_fallback === false ? 0 : 1;

      await db.insert(apps).values({
        id,
        slug,
        name: projectName,
        appUrl: args.app_url ? String(args.app_url) : null,
        defaultProvider: provider,
        allowPitiVaFallback: fallback,
        testApiKeyHash: testHash,
        testApiKeyHint: maskSecret(keys.testApiKey),
        liveApiKeyHash: liveHash,
        liveApiKeyHint: maskSecret(keys.liveApiKey),
        webhookUrl: args.webhook_url ? String(args.webhook_url) : null,
        webhookSecretEnc,
        webhookSecretHint: maskSecret(keys.webhookSecret, 10),
        enabled: 1,
        createdAt: now,
        updatedAt: now,
      });

      return {
        id,
        slug,
        name: projectName,
        default_provider: provider,
        allow_piti_va_fallback: Boolean(fallback),
        one_time_secrets: {
          test_api_key: keys.testApiKey,
          live_api_key: keys.liveApiKey,
          webhook_secret: keys.webhookSecret,
        },
        env_snippet: [
          `RARE_PAY_BASE_URL=${baseUrl}`,
          `RARE_PAY_API_KEY=${keys.testApiKey}`,
          `RARE_PAY_WEBHOOK_SECRET=${keys.webhookSecret}`,
        ].join('\n'),
      };
    }

    case 'rare_switch_provider': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const updates: Partial<typeof apps.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (args.default_provider === 'piti' || args.default_provider === 'sumopod') {
        updates.defaultProvider = args.default_provider;
      }
      if (typeof args.allow_piti_va_fallback === 'boolean') {
        updates.allowPitiVaFallback = args.allow_piti_va_fallback ? 1 : 0;
      }
      if (typeof args.webhook_url === 'string') {
        updates.webhookUrl = args.webhook_url.trim() || null;
        updates.lastWebhookError = null;
      }
      await db.update(apps).set(updates).where(eq(apps.id, appRow.id));
      const updated = await db.select().from(apps).where(eq(apps.id, appRow.id)).get();
      return {
        id: updated!.id,
        slug: updated!.slug,
        default_provider: updated!.defaultProvider,
        allow_piti_va_fallback: Boolean(updated!.allowPitiVaFallback),
        webhook_url: updated!.webhookUrl,
      };
    }

    case 'rare_check_methods': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const mode: PaymentMode = args.mode === 'live' ? 'live' : 'test';
      const amount = typeof args.amount === 'number' && args.amount > 0 ? args.amount : 150_000;
      const result = await resolveAvailableMethods({
        env,
        app: {
          defaultProvider: appRow.defaultProvider,
          allowPitiVaFallback: Boolean(appRow.allowPitiVaFallback),
        },
        mode,
        amount,
        fetchFn,
      });
      result.methods.bank_transfer = describeBankTransferMethod(
        await getAppManualTransferConfig(db, appRow),
        amount,
      );
      return result;
    }

    case 'rare_test_webhook': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const mode: PaymentMode = args.mode === 'live' ? 'live' : 'test';
      const delivery = await sendTestWebhook(env, db, appRow, mode, fetchFn);
      return {
        id: delivery.id,
        status: delivery.status,
        http_status: delivery.httpStatus,
        duration_ms: delivery.durationMs,
        target_url: delivery.targetUrl,
        error_message: delivery.errorMessage,
        response_body: delivery.responseBody,
      };
    }

    case 'rare_list_payments': {
      const mode: PaymentMode = args.mode === 'live' ? 'live' : 'test';
      const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 100);
      const conditions = [eq(payments.mode, mode)];
      if (args.app_id_or_slug) {
        const appRow = await findApp(db, String(args.app_id_or_slug));
        conditions.push(eq(payments.appId, appRow.id));
      }
      if (args.status === 'awaiting_review') {
        await expireStaleManualTransfers(env, db, fetchFn);
        conditions.push(eq(payments.provider, 'manual'), isNull(payments.reviewedAt));
        const rows = await db
          .select()
          .from(payments)
          .where(and(...conditions))
          .orderBy(desc(payments.createdAt))
          .limit(limit);
        const awaiting = rows.filter(
          (r) => r.status === 'pending' || (r.status === 'expired' && Boolean(r.claimedAt)),
        );
        return { count: awaiting.length, payments: awaiting.map(serializePayment) };
      }
      if (
        typeof args.status === 'string' &&
        ['pending', 'paid', 'expired', 'failed', 'refunded', 'canceled'].includes(args.status)
      ) {
        conditions.push(
          eq(payments.status, args.status as 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'canceled'),
        );
      }
      const rows = await db
        .select()
        .from(payments)
        .where(and(...conditions))
        .orderBy(desc(payments.createdAt))
        .limit(limit);
      return { count: rows.length, payments: rows.map(serializePayment) };
    }

    case 'rare_simulate_payment': {
      const paymentId = String(args.payment_id ?? '');
      const row = await db.select().from(payments).where(eq(payments.id, paymentId)).get();
      if (!row) throw new RareApiError(404, 'payment_not_found', `Payment "${paymentId}" not found.`);
      const outcome =
        args.outcome === 'expired' || args.outcome === 'failed' ? args.outcome : 'paid';
      return simulatePaymentOutcome(env, db, row, outcome, fetchFn);
    }

    case 'rare_list_deliveries': {
      const mode: PaymentMode = args.mode === 'live' ? 'live' : 'test';
      const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 100);
      const conditions = [eq(webhookDeliveries.mode, mode)];
      if (args.app_id_or_slug) {
        const appRow = await findApp(db, String(args.app_id_or_slug));
        conditions.push(eq(webhookDeliveries.appId, appRow.id));
      }
      if (args.errors_only === true) {
        conditions.push(eq(webhookDeliveries.status, 'failed'));
      }
      const rows = await db
        .select()
        .from(webhookDeliveries)
        .where(and(...conditions))
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(limit);
      return {
        count: rows.length,
        deliveries: rows.map((d) => ({
          id: d.id,
          app_id: d.appId,
          event_type: d.eventType,
          status: d.status,
          http_status: d.httpStatus,
          attempts: d.attempts,
          duration_ms: d.durationMs,
          target_url: d.targetUrl,
          error_message: d.errorMessage,
          created_at: d.createdAt,
        })),
      };
    }

    case 'rare_review_manual_transfer': {
      const paymentId = String(args.payment_id ?? '');
      const row = await db.select().from(payments).where(eq(payments.id, paymentId)).get();
      if (!row) throw new RareApiError(404, 'payment_not_found', `Payment "${paymentId}" not found.`);
      if (args.decision !== 'approve' && args.decision !== 'reject') {
        throw new RareApiError(400, 'invalid_request', 'decision must be approve or reject.');
      }
      return reviewManualTransfer(
        env,
        db,
        row,
        args.decision,
        { by: 'mcp', note: typeof args.note === 'string' ? args.note.slice(0, 280) : undefined },
        fetchFn,
      );
    }

    case 'rare_manual_transfer_settings': {
      if (args.settings === undefined) {
        return getManualTransferSettings(db);
      }
      const parsed = manualTransferSettingsSchema.safeParse(args.settings);
      if (!parsed.success) {
        throw new RareApiError(400, 'invalid_request', 'Invalid manual transfer settings.', {
          issues: parsed.error.issues,
        });
      }
      if (parsed.data.enabled && parsed.data.accounts.length === 0) {
        throw new RareApiError(422, 'no_bank_accounts', 'Add at least one bank account before enabling.');
      }
      return saveManualTransferSettings(db, parsed.data);
    }

    case 'rare_list_products': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const rows = await db.select().from(products).where(eq(products.appId, appRow.id)).orderBy(products.price);
      return { count: rows.length, products: rows.map(serializeProduct) };
    }

    case 'rare_upsert_product': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const { app_id_or_slug: _ignored, ...input } = args;
      const parsed = productInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new RareApiError(400, 'invalid_request', 'Invalid product.', { issues: parsed.error.issues });
      }
      const body = parsed.data;
      const now = new Date().toISOString();
      const existing = await db
        .select()
        .from(products)
        .where(and(eq(products.appId, appRow.id), eq(products.lookupKey, body.lookup_key)))
        .get();
      if (existing) {
        if (existing.interval !== body.interval) {
          throw new RareApiError(
            409,
            'interval_immutable',
            `"${body.lookup_key}" is ${existing.interval}; create a new lookup_key for a different interval.`,
          );
        }
        await db
          .update(products)
          .set({
            name: body.name,
            description: body.description ?? existing.description,
            price: body.price,
            active: body.active ? 1 : 0,
            updatedAt: now,
          })
          .where(eq(products.id, existing.id));
        const row = (await db.select().from(products).where(eq(products.id, existing.id)).get())!;
        return { created: false, product: serializeProduct(row) };
      }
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
        createdAt: now,
        updatedAt: now,
      });
      const row = (await db.select().from(products).where(eq(products.id, id)).get())!;
      return { created: true, product: serializeProduct(row) };
    }

    case 'rare_create_coupon': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const { app_id_or_slug: _ignored, ...input } = args;
      const parsed = couponInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new RareApiError(400, 'invalid_request', 'Invalid coupon.', { issues: parsed.error.issues });
      }
      const body = parsed.data;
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
      return serializeCoupon(row);
    }

    case 'rare_list_subscriptions': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const mode: PaymentMode = args.mode === 'live' ? 'live' : 'test';
      const conditions = [eq(subscriptions.appId, appRow.id), eq(subscriptions.mode, mode)];
      const status = args.status;
      if (status === 'incomplete' || status === 'active' || status === 'past_due' || status === 'canceled' || status === 'expired') {
        conditions.push(eq(subscriptions.status, status));
      }
      if (typeof args.customer_ref === 'string') conditions.push(eq(subscriptions.customerRef, args.customer_ref));
      const rows = await db
        .select()
        .from(subscriptions)
        .where(and(...conditions))
        .orderBy(desc(subscriptions.createdAt))
        .limit(100);
      const productRows = await db.select().from(products).where(eq(products.appId, appRow.id));
      const byId = new Map(productRows.map((p) => [p.id, p]));
      return { count: rows.length, subscriptions: rows.map((r) => serializeSubscription(r, byId.get(r.productId))) };
    }

    case 'rare_replay_delivery': {
      const delivery = await replayDelivery(env, db, String(args.delivery_id ?? ''), fetchFn);
      return {
        id: delivery.id,
        status: delivery.status,
        http_status: delivery.httpStatus,
        attempts: delivery.attempts,
        duration_ms: delivery.durationMs,
        error_message: delivery.errorMessage,
      };
    }

    case 'rare_get_checkout_blueprint': {
      const appRow = await findApp(db, String(args.app_id_or_slug ?? ''));
      const mode: PaymentMode = args.mode === 'live' ? 'live' : 'test';
      const amount = Number(args.amount ?? 99_000);
      const snapshot = await resolveAvailableMethods({
        env,
        app: {
          defaultProvider: appRow.defaultProvider,
          allowPitiVaFallback: Boolean(appRow.allowPitiVaFallback),
        },
        mode,
        amount,
        fetchFn,
      });

      const bankTransfer = describeBankTransferMethod(
        await getAppManualTransferConfig(db, appRow),
        amount,
      );

      const enabledTabs: Array<{
        method: 'qris' | 'va' | 'card' | 'bank_transfer';
        label: string;
        ux: string;
        provider: string;
        banks?: Array<{ code: string; label: string }>;
      }> = [];

      if (snapshot.methods.qris.available) {
        enabledTabs.push({
          method: 'qris',
          label: 'QRIS',
          ux: snapshot.methods.qris.ux,
          provider: snapshot.methods.qris.provider,
        });
      }
      if (snapshot.methods.va.available) {
        enabledTabs.push({
          method: 'va',
          label: 'Virtual Account',
          ux: 'native_va',
          provider: snapshot.methods.va.provider,
          banks: snapshot.methods.va.banks
            .filter((b) => b.available)
            .map((b) => ({ code: b.code, label: b.label })),
        });
      }
      if (snapshot.methods.card.available) {
        enabledTabs.push({
          method: 'card',
          label: 'Kartu Kredit',
          ux: 'redirect',
          provider: snapshot.methods.card.provider,
        });
      }
      if (bankTransfer.available) {
        enabledTabs.push({
          method: 'bank_transfer',
          label: 'Transfer Bank',
          ux: 'native_manual_transfer',
          provider: 'manual',
          banks: bankTransfer.accounts.map((a) => ({ code: a.bank, label: a.bank_name })),
        });
      }

      return {
        project: { id: appRow.id, slug: appRow.slug, name: appRow.name },
        active_provider: appRow.defaultProvider,
        mode,
        enabled_methods: enabledTabs,
        wireframe: {
          principle:
            'Present `layout_options` to the user so they can pick a wireframe archetype first, then implement it 100% with the host app design system & tokens. Drive method tabs dynamically from GET /v1/methods and render the payment screen from payment.display_mode so switching providers in Rare Admin never requires app code changes.',
          layout_options: [
            {
              id: 'split_modal',
              name: '2-Column Upgrade Modal',
              reference: 'Jasper-style wide SaaS upgrade dialog',
              best_for: 'In-app SaaS plan upgrades (keep user on /dashboard/plan without page navigation)',
              structure: {
                container: 'Centered wide dialog (max-w-3xl, responsive stack on mobile)',
                left_column: 'Payment method selector cards (QRIS / VA / Card) + active payment body (native QR, VA copy box, or redirect launch card)',
                right_column: 'Plan summary, billing interval badge, itemized subtotal/fee/total (tabular-nums), and primary CTA',
              },
            },
            {
              id: 'split_page',
              name: '50/50 Dedicated Checkout Page',
              reference: 'Contra / Upwork-style full-page invoice checkout',
              best_for: 'Standalone /checkout/:orderId routes, invoices, and shareable payment links',
              structure: {
                container: 'Full-viewport 2-column split (tinted summary pane on left, clean white action pane on right)',
                left_column: 'Host app logo + large tabular IDR total + invoice metadata & itemized deliverables',
                right_column: 'Method picker + live payment surface (native QR + countdown / VA bank card / redirect launch) + status polling badge',
              },
            },
            {
              id: 'compact_modal',
              name: 'Compact Focused Modal',
              reference: 'Uniswap / Telegram-style single-column checkout sheet',
              best_for: 'Single-method QRIS checkouts, fast top-ups, and mobile-first flows',
              structure: {
                container: 'Focused single-column dialog (max-w-[420px], mobile bottom sheet)',
                sections: [
                  'Header row: Checkout title + bold tabular IDR amount',
                  'Inline method pills (hidden automatically when only 1 method is enabled)',
                  'Centered payment body (QR canvas / copyable VA / redirect button) + live status indicator',
                ],
              },
            },
            {
              id: 'pos_tile_split',
              name: 'POS Method Tile Grid + Sticky Rail',
              reference: 'Fresha-style cashier checkout screen',
              best_for: 'POS / register apps, multi-item carts, and touch/tablet checkouts',
              structure: {
                container: 'Main workspace (2/3 width) + sticky right order summary rail (1/3 width)',
                left_column: 'Large tap-friendly tile grid for every active method & VA bank (QRIS, VA Mandiri, VA BRI, VA BNI, Card)',
                right_column: 'Line-item cart list, fee & total breakdown, and pinned full-width Pay CTA',
              },
            },
          ],
          states: [
            {
              id: 'select_method',
              show_when: 'enabled_methods.length > 1 (skip straight to create payment if only 1 method)',
              sections: [
                'Order summary (item title, amount in IDR, reference)',
                'Dynamic method selector tabs built from GET /v1/methods (QRIS / Virtual Account bank grid / Card)',
                'Primary CTA button ("Bayar Sekarang" / "Lanjut Pembayaran")',
              ],
            },
            {
              id: 'pay_native_qr',
              show_when: 'payment.display_mode === "native_qr" && payment.qris?.content',
              sections: [
                'In-app QR code rendered client-side from payment.qris.content (e.g. qrcode / react-qr-code)',
                'Amount in tabular numerals + countdown timer to payment.qris.expires_at',
                'Refresh QR button (POST /v1/payments/:id/refresh-qris) when payment.qris.refreshable === true',
                'Status pill polling GET /v1/payments/:id every 3-5s + manual "Saya sudah bayar" check',
              ],
            },
            {
              id: 'pay_native_va',
              show_when: 'payment.display_mode === "native_va" && payment.va?.number',
              sections: [
                'Bank badge (payment.va.bank_name) + large copyable VA number (payment.va.number)',
                'Exact total amount copy button + expiry countdown',
                'Collapsible ATM / Mobile Banking transfer steps',
                'Status polling GET /v1/payments/:id until status === "paid"',
              ],
            },
            {
              id: 'pay_manual_transfer',
              show_when: 'payment.display_mode === "native_manual_transfer" && payment.bank_transfer',
              sections: [
                'Exact amount to transfer (payment.bank_transfer.transfer_amount) shown large in tabular numerals, with the unique code digits highlighted and a copy button; explain the last digits must match exactly',
                'One card per destination account in payment.bank_transfer.accounts: bank_name, copyable account_number, account_name',
                'Expiry countdown to payment.expires_at',
                '"Saya sudah transfer" button -> POST /v1/payments/:id/claim (optional proof_url the app uploaded, payer_note); afterwards show "Menunggu konfirmasi" while polling GET /v1/payments/:id',
                'Copy that sets expectations: confirmation is manual and can take a while outside business hours',
              ],
            },
            {
              id: 'pay_redirect',
              show_when: 'payment.display_mode === "redirect" && payment.checkout_url',
              sections: [
                'Branded waiting card in host app ("Selesaikan pembayaran di halaman pembayaran")',
                'Primary CTA opening payment.checkout_url (or direct window.location redirect if dedicated checkout flow)',
                'Fallback link + "Cek status pembayaran" button polling GET /v1/payments/:id',
              ],
            },
            {
              id: 'paid_confirmation',
              show_when: 'payment.status === "paid" (always fulfilled via verified X-Rare-Signature webhook on server)',
              sections: [
                'Success confirmation in host app brand + receipt summary + CTA back to dashboard',
              ],
            },
          ],
          payment_safety: PAYMENT_SAFETY_RULES,
        },
      };
    }

    default:
      throw new RareApiError(404, 'unknown_tool', `Unknown MCP tool "${name}".`);
  }
}

export function createMcpRouter(fetchFn: FetchLike = fetch) {
  const router = new Hono<{ Bindings: Env; Variables: AdminAuthVariables }>();

  router.use('*', createAdminAuthMiddleware(fetchFn));

  router.post('/', async (c) => {
    const rpc = (await c.req.json().catch(() => null)) as JsonRpcRequest | null;
    if (!rpc || rpc.jsonrpc !== '2.0' || !rpc.method) {
      return c.json(
        { jsonrpc: '2.0', id: rpc?.id ?? null, error: { code: -32600, message: 'Invalid Request' } },
        400,
      );
    }

    const id = rpc.id ?? null;

    if (rpc.method === 'notifications/initialized') {
      return c.body(null, 202);
    }

    if (rpc.method === 'ping') {
      return c.json({ jsonrpc: '2.0', id, result: {} });
    }

    if (rpc.method === 'initialize') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'rare-payment-hub',
            version: '1.0.0',
          },
        },
      });
    }

    if (rpc.method === 'tools/list') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (rpc.method === 'tools/call') {
      const toolName = String(rpc.params?.name ?? '');
      const toolArgs =
        rpc.params?.arguments && typeof rpc.params.arguments === 'object'
          ? (rpc.params.arguments as Record<string, unknown>)
          : {};

      try {
        const output = await executeMcpTool(c.env, publicBaseUrl(c.env, c.req.url), toolName, toolArgs, fetchFn);
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
            structuredContent: output,
            isError: false,
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Tool execution failed';
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
            isError: true,
          },
        });
      }
    }

    return c.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${rpc.method}` },
    });
  });

  return router;
}
