import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { createDb } from '../db/client';
import {
  apps,
  payments,
  webhookDeliveries,
  type AppRow,
  type WebhookDeliveryRow,
} from '../db/schema';
import { encryptSecret, sha256Hex } from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import { createAppKeys, createPrefixedId, maskSecret } from '../lib/id';
import {
  createAdminAuthMiddleware,
  type AdminAuthVariables,
} from '../middleware/admin-auth';
import { pitiAdapter } from '../providers/piti';
import { resolveAvailableMethods } from '../providers/router';
import { sumopodAdapter } from '../providers/sumopod';
import type { FetchLike } from '../providers/types';
import {
  describeBankTransferMethod,
  expireStaleManualTransfers,
  getManualTransferSettings,
  manualTransferOverrideSchema,
  manualTransferSettingsSchema,
  parseAppOverride,
  resolveManualTransferConfig,
  reviewManualTransfer,
  saveManualTransferSettings,
} from '../services/manual-transfer';
import { serializePayment, simulatePaymentOutcome } from '../services/payments';
import { replayDelivery, sendTestWebhook } from '../services/webhooks';
import type { Env, PaymentMode } from '../types/env';
import { publicBaseUrl } from '../lib/base-url';
import { connectTelegram, connectTelegramSchema, disconnectTelegram, getTelegramStatus } from '../services/telegram';
import { registerAdminCommerceRoutes } from './commerce';

const createAppSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9-]+$/, 'Slug may contain lowercase letters, numbers, and hyphens only.')
    .optional(),
  app_url: z.string().url().max(500).optional().or(z.literal('')),
  webhook_url: z.string().url().max(500).optional().or(z.literal('')),
  default_provider: z.enum(['piti', 'sumopod']).default('piti'),
  allow_piti_va_fallback: z.boolean().default(true),
});

const updateAppSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  app_url: z.string().url().max(500).nullable().optional().or(z.literal('')),
  webhook_url: z.string().url().max(500).nullable().optional().or(z.literal('')),
  default_provider: z.enum(['piti', 'sumopod']).optional(),
  allow_piti_va_fallback: z.boolean().optional(),
  enabled: z.boolean().optional(),
  /** null clears the override so the project follows the global settings. */
  manual_transfer: manualTransferOverrideSchema.nullable().optional(),
});

const reviewSchema = z.object({
  note: z.string().trim().max(280).optional(),
});

const rotateSchema = z.object({
  target: z.enum(['test', 'live', 'webhook']),
});

export type ConnectionState =
  | 'connected_live'
  | 'sandbox_ready'
  | 'webhook_error'
  | 'pending_setup';

export function deriveConnectionState(appRow: AppRow): ConnectionState {
  if (appRow.lastWebhookError) {
    return 'webhook_error';
  }
  if (appRow.lastModeSeen === 'live' && appRow.lastApiCallAt) {
    return 'connected_live';
  }
  if (appRow.lastApiCallAt) {
    return 'sandbox_ready';
  }
  return 'pending_setup';
}

function serializeAdminApp(appRow: AppRow) {
  return {
    id: appRow.id,
    slug: appRow.slug,
    name: appRow.name,
    app_url: appRow.appUrl,
    detected_stack: appRow.detectedStack,
    default_provider: appRow.defaultProvider,
    allow_piti_va_fallback: Boolean(appRow.allowPitiVaFallback),
    webhook_url: appRow.webhookUrl,
    manual_transfer: parseAppOverride(appRow),
    enabled: Boolean(appRow.enabled),
    connection_state: deriveConnectionState(appRow),
    test_api_key_hint: appRow.testApiKeyHint,
    live_api_key_hint: appRow.liveApiKeyHint,
    webhook_secret_hint: appRow.webhookSecretHint,
    last_api_call_at: appRow.lastApiCallAt,
    last_mode_seen: appRow.lastModeSeen,
    last_webhook_ok_at: appRow.lastWebhookOkAt,
    last_webhook_status: appRow.lastWebhookStatus,
    last_webhook_error: appRow.lastWebhookError,
    created_at: appRow.createdAt,
    updated_at: appRow.updatedAt,
  };
}

function serializeAdminDelivery(row: WebhookDeliveryRow, appName?: string) {
  return {
    id: row.id,
    app_id: row.appId,
    app_name: appName ?? row.appId,
    payment_id: row.paymentId,
    mode: row.mode,
    event_id: row.eventId,
    event_type: row.eventType,
    target_url: row.targetUrl,
    payload_json: row.payloadJson,
    status: row.status,
    attempts: row.attempts,
    http_status: row.httpStatus,
    response_body: row.responseBody,
    error_message: row.errorMessage,
    duration_ms: row.durationMs,
    created_at: row.createdAt,
    last_attempt_at: row.lastAttemptAt,
    delivered_at: row.deliveredAt,
  };
}

function getMasterEncryptionKey(env: Env): string {
  const key = env.ENCRYPTION_KEY?.trim() || env.ADMIN_TOKEN?.trim();
  if (!key) {
    throw new RareApiError(
      503,
      'encryption_key_missing',
      'ENCRYPTION_KEY Worker secret must be configured.',
    );
  }
  return key;
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || createPrefixedId('app', 6).toLowerCase()
  );
}

export function createAdminRouter(fetchFn: FetchLike = fetch) {
  const router = new Hono<{ Bindings: Env; Variables: AdminAuthVariables }>();

  router.use('*', createAdminAuthMiddleware(fetchFn));

  router.get('/session', (c) => {
    const identity = c.get('adminIdentity');
    return c.json({
      authenticated: true,
      method: identity.method,
      email: identity.email,
      encryption_enabled: Boolean(c.env.ENCRYPTION_KEY?.trim() || c.env.ADMIN_TOKEN?.trim()),
      cf_access_enabled: Boolean(c.env.CF_ACCESS_TEAM_DOMAIN && c.env.CF_ACCESS_AUD),
    });
  });

  router.get('/overview', async (c) => {
    const mode: PaymentMode = c.req.query('mode') === 'live' ? 'live' : 'test';
    const db = createDb(c.env.DB);
    const [allApps, modePayments, modeDeliveries] = await Promise.all([
      db.select().from(apps).orderBy(desc(apps.createdAt)),
      db.select().from(payments).where(eq(payments.mode, mode)).orderBy(desc(payments.createdAt)),
      db
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.mode, mode))
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(100),
    ]);

    const statusCounts = {
      all: modePayments.length,
      paid: 0,
      pending: 0,
      expired: 0,
      failed: 0,
      refunded: 0,
      canceled: 0,
      awaiting_review: 0,
    };

    let volumeIdr = 0;
    let netIdr = 0;
    const byProjectMap = new Map<
      string,
      { id: string; name: string; slug: string; provider: string; count: number; volume_idr: number; paid_count: number }
    >();
    for (const a of allApps) {
      byProjectMap.set(a.id, {
        id: a.id,
        name: a.name,
        slug: a.slug,
        provider: a.defaultProvider,
        count: 0,
        volume_idr: 0,
        paid_count: 0,
      });
    }

    const byProviderMap = new Map<string, { code: string; label: string; count: number; volume_idr: number }>([
      ['piti', { code: 'piti', label: 'Piti.id', count: 0, volume_idr: 0 }],
      ['sumopod', { code: 'sumopod', label: 'Sumopod', count: 0, volume_idr: 0 }],
      ['manual', { code: 'manual', label: 'Manual transfer', count: 0, volume_idr: 0 }],
      ['rare', { code: 'rare', label: 'Free (coupon)', count: 0, volume_idr: 0 }],
    ]);
    const byMethodMap = new Map<string, { code: string; label: string; count: number; volume_idr: number }>();

    const today = new Date();
    const seriesDays: Array<{ date: string; label: string; count: number; volume_idr: number }> = [];
    const dayIndex = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 86_400_000);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      dayIndex.set(iso, seriesDays.length);
      seriesDays.push({ date: iso, label, count: 0, volume_idr: 0 });
    }

    const hourly = Array.from({ length: 24 }, () => 0);
    const nowMs = Date.now();

    for (const p of modePayments) {
      statusCounts[p.status] += 1;
      if (
        p.provider === 'manual' &&
        !p.reviewedAt &&
        (p.status === 'pending' || (p.status === 'expired' && p.claimedAt))
      ) {
        statusCounts.awaiting_review += 1;
      }
      if (p.status === 'paid') {
        volumeIdr += p.amount;
        netIdr += p.net;
      }

      const proj = byProjectMap.get(p.appId);
      if (proj) {
        proj.count += 1;
        if (p.status === 'paid') {
          proj.paid_count += 1;
          proj.volume_idr += p.amount;
        }
      }

      const prov = byProviderMap.get(p.provider);
      if (prov) {
        prov.count += 1;
        if (p.status === 'paid') prov.volume_idr += p.amount;
      }

      const methodKey = p.method === 'va' && p.vaBank ? `va_${p.vaBank}` : p.method;
      const methodLabel =
        p.method === 'va' && p.vaBankName
          ? `VA · ${p.vaBankName}`
          : p.method === 'va' && p.vaBank
            ? `VA · ${p.vaBank.toUpperCase()}`
            : p.method === 'bank_transfer'
              ? 'Bank transfer'
              : p.method === 'free'
                ? 'Free'
                : p.method.toUpperCase();
      const mEntry = byMethodMap.get(methodKey) ?? {
        code: methodKey,
        label: methodLabel,
        count: 0,
        volume_idr: 0,
      };
      mEntry.count += 1;
      if (p.status === 'paid') mEntry.volume_idr += p.amount;
      byMethodMap.set(methodKey, mEntry);

      const dKey = p.createdAt.slice(0, 10);
      const idx = dayIndex.get(dKey);
      if (idx !== undefined) {
        seriesDays[idx]!.count += 1;
        if (p.status === 'paid') seriesDays[idx]!.volume_idr += p.amount;
      }

      const ageHours = Math.floor((nowMs - new Date(p.createdAt).getTime()) / 3_600_000);
      if (ageHours >= 0 && ageHours < 24) {
        hourly[23 - ageHours] = (hourly[23 - ageHours] ?? 0) + 1;
      }
    }

    for (const del of modeDeliveries) {
      const ageHours = Math.floor((nowMs - new Date(del.createdAt).getTime()) / 3_600_000);
      if (ageHours >= 0 && ageHours < 24) {
        hourly[23 - ageHours] = (hourly[23 - ageHours] ?? 0) + 1;
      }
    }

    const connectedApps = allApps.filter((a) => deriveConnectionState(a) !== 'pending_setup').length;
    const failedDeliveries = modeDeliveries.filter((d) => d.status === 'failed').length;
    const baseUrl = publicBaseUrl(c.env, c.req.url);

    return c.json({
      mode,
      stats: {
        total_apps: allApps.length,
        connected_apps: connectedApps,
        volume_idr: volumeIdr,
        net_idr: netIdr,
        failed_deliveries: failedDeliveries,
        payments: statusCounts,
      },
      analytics: {
        series: seriesDays,
        hourly_events: hourly,
        by_project: [...byProjectMap.values()].sort((a, b) => b.volume_idr - a.volume_idr || b.count - a.count),
        by_provider: [...byProviderMap.values()].sort((a, b) => b.count - a.count),
        by_method: [...byMethodMap.values()].sort((a, b) => b.count - a.count),
      },
      providers: {
        piti: {
          test_configured: pitiAdapter.isConfigured(c.env, 'test'),
          live_configured: pitiAdapter.isConfigured(c.env, 'live'),
          test_webhook_secret_configured: Boolean(c.env.PITI_TEST_WEBHOOK_SECRET),
          live_webhook_secret_configured: Boolean(c.env.PITI_LIVE_WEBHOOK_SECRET),
          inbound_webhook_test: `${baseUrl}/webhooks/piti/test`,
          inbound_webhook_live: `${baseUrl}/webhooks/piti/live`,
        },
        sumopod: {
          sandbox_configured: sumopodAdapter.isConfigured(c.env, 'test'),
          live_configured: sumopodAdapter.isConfigured(c.env, 'live'),
          sandbox_webhook_configured: Boolean(
            c.env.SUMOPOD_SANDBOX_WEBHOOK_TOKEN || c.env.SUMOPOD_SANDBOX_WEBHOOK_SECRET,
          ),
          live_webhook_configured: Boolean(
            c.env.SUMOPOD_LIVE_WEBHOOK_TOKEN || c.env.SUMOPOD_LIVE_WEBHOOK_SECRET,
          ),
          inbound_webhook_sandbox: `${baseUrl}/webhooks/sumopod/sandbox`,
          inbound_webhook_live: `${baseUrl}/webhooks/sumopod/live`,
        },
      },
    });
  });

  router.get('/apps', async (c) => {
    const db = createDb(c.env.DB);
    const rows = await db.select().from(apps).orderBy(desc(apps.createdAt));
    return c.json({ data: rows.map(serializeAdminApp) });
  });

  router.post('/apps', async (c) => {
    const body = await c.req.json().catch(() => {
      throw new RareApiError(400, 'invalid_json', 'Body must be valid JSON.');
    });
    const parsed = createAppSchema.safeParse(body);
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', 'Invalid project payload.', {
        issues: parsed.error.issues,
      });
    }

    const db = createDb(c.env.DB);
    const slug = parsed.data.slug ?? slugify(parsed.data.name);
    const existing = await db.select().from(apps).where(eq(apps.slug, slug)).get();
    if (existing) {
      throw new RareApiError(409, 'slug_taken', `Project slug "${slug}" already exists.`);
    }

    const now = new Date().toISOString();
    const id = createPrefixedId('app');
    const keys = createAppKeys();
    const masterKey = getMasterEncryptionKey(c.env);

    const [testHash, liveHash, webhookSecretEnc] = await Promise.all([
      sha256Hex(keys.testApiKey),
      sha256Hex(keys.liveApiKey),
      encryptSecret(keys.webhookSecret, masterKey),
    ]);

    await db.insert(apps).values({
      id,
      slug,
      name: parsed.data.name,
      appUrl: parsed.data.app_url || null,
      defaultProvider: parsed.data.default_provider,
      allowPitiVaFallback: parsed.data.allow_piti_va_fallback ? 1 : 0,
      testApiKeyHash: testHash,
      testApiKeyHint: maskSecret(keys.testApiKey),
      liveApiKeyHash: liveHash,
      liveApiKeyHint: maskSecret(keys.liveApiKey),
      webhookUrl: parsed.data.webhook_url || null,
      webhookSecretEnc,
      webhookSecretHint: maskSecret(keys.webhookSecret, 10),
      enabled: 1,
      createdAt: now,
      updatedAt: now,
    });

    const created = await db.select().from(apps).where(eq(apps.id, id)).get();
    if (!created) {
      throw new RareApiError(500, 'db_write_failed', 'Failed to create project.');
    }

    return c.json(
      {
        data: serializeAdminApp(created),
        one_time_secrets: {
          test_api_key: keys.testApiKey,
          live_api_key: keys.liveApiKey,
          webhook_secret: keys.webhookSecret,
        },
      },
      201,
    );
  });

  router.patch('/apps/:id', async (c) => {
    const body = await c.req.json().catch(() => {
      throw new RareApiError(400, 'invalid_json', 'Body must be valid JSON.');
    });
    const parsed = updateAppSchema.safeParse(body);
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', 'Invalid project update.', {
        issues: parsed.error.issues,
      });
    }

    const db = createDb(c.env.DB);
    const existing = await db.select().from(apps).where(eq(apps.id, c.req.param('id'))).get();
    if (!existing) {
      throw new RareApiError(404, 'app_not_found', 'Project not found.');
    }

    const updates: Partial<typeof apps.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.app_url !== undefined) updates.appUrl = parsed.data.app_url || null;
    if (parsed.data.webhook_url !== undefined) {
      updates.webhookUrl = parsed.data.webhook_url || null;
      updates.lastWebhookError = null;
    }
    if (parsed.data.default_provider !== undefined) {
      updates.defaultProvider = parsed.data.default_provider;
    }
    if (parsed.data.allow_piti_va_fallback !== undefined) {
      updates.allowPitiVaFallback = parsed.data.allow_piti_va_fallback ? 1 : 0;
    }
    if (parsed.data.enabled !== undefined) {
      updates.enabled = parsed.data.enabled ? 1 : 0;
    }
    if (parsed.data.manual_transfer !== undefined) {
      const override = parsed.data.manual_transfer;
      updates.manualTransferJson =
        override && Object.keys(override).length > 0 ? JSON.stringify(override) : null;
    }

    await db.update(apps).set(updates).where(eq(apps.id, existing.id));
    const updated = await db.select().from(apps).where(eq(apps.id, existing.id)).get();
    return c.json({ data: serializeAdminApp(updated!) });
  });

  router.post('/apps/:id/rotate-keys', async (c) => {
    const body = await c.req.json().catch(() => {
      throw new RareApiError(400, 'invalid_json', 'Body must be valid JSON.');
    });
    const parsed = rotateSchema.safeParse(body);
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', 'target must be test, live, or webhook.');
    }

    const db = createDb(c.env.DB);
    const existing = await db.select().from(apps).where(eq(apps.id, c.req.param('id'))).get();
    if (!existing) {
      throw new RareApiError(404, 'app_not_found', 'Project not found.');
    }

    const fresh = createAppKeys();
    const updates: Partial<typeof apps.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    const oneTimeSecrets: Partial<{
      test_api_key: string;
      live_api_key: string;
      webhook_secret: string;
    }> = {};

    if (parsed.data.target === 'test') {
      updates.testApiKeyHash = await sha256Hex(fresh.testApiKey);
      updates.testApiKeyHint = maskSecret(fresh.testApiKey);
      oneTimeSecrets.test_api_key = fresh.testApiKey;
    } else if (parsed.data.target === 'live') {
      updates.liveApiKeyHash = await sha256Hex(fresh.liveApiKey);
      updates.liveApiKeyHint = maskSecret(fresh.liveApiKey);
      oneTimeSecrets.live_api_key = fresh.liveApiKey;
    } else {
      const masterKey = getMasterEncryptionKey(c.env);
      updates.webhookSecretEnc = await encryptSecret(fresh.webhookSecret, masterKey);
      updates.webhookSecretHint = maskSecret(fresh.webhookSecret, 10);
      oneTimeSecrets.webhook_secret = fresh.webhookSecret;
    }

    await db.update(apps).set(updates).where(eq(apps.id, existing.id));
    const updated = await db.select().from(apps).where(eq(apps.id, existing.id)).get();
    return c.json({
      data: serializeAdminApp(updated!),
      one_time_secrets: oneTimeSecrets,
    });
  });

  router.post('/apps/:id/test-webhook', async (c) => {
    const mode: PaymentMode = c.req.query('mode') === 'live' ? 'live' : 'test';
    const db = createDb(c.env.DB);
    const appRow = await db.select().from(apps).where(eq(apps.id, c.req.param('id'))).get();
    if (!appRow) {
      throw new RareApiError(404, 'app_not_found', 'Project not found.');
    }

    const delivery = await sendTestWebhook(c.env, db, appRow, mode, fetchFn);
    return c.json({ data: serializeAdminDelivery(delivery, appRow.name) });
  });

  router.delete('/apps/:id', async (c) => {
    const db = createDb(c.env.DB);
    const existing = await db.select().from(apps).where(eq(apps.id, c.req.param('id'))).get();
    if (!existing) {
      throw new RareApiError(404, 'app_not_found', 'Project not found.');
    }
    await db.delete(apps).where(eq(apps.id, existing.id));
    return c.json({ deleted: true, id: existing.id });
  });

  router.get('/payments', async (c) => {
    const mode: PaymentMode = c.req.query('mode') === 'live' ? 'live' : 'test';
    const statusFilter = c.req.query('status');
    const appIdFilter = c.req.query('app_id');
    const providerFilter = c.req.query('provider');
    const search = c.req.query('q')?.trim().toLowerCase() ?? '';

    const db = createDb(c.env.DB);
    await expireStaleManualTransfers(c.env, db, fetchFn);
    const [allApps, modeRows] = await Promise.all([
      db.select().from(apps),
      db
        .select()
        .from(payments)
        .where(eq(payments.mode, mode))
        .orderBy(desc(payments.createdAt))
        .limit(200),
    ]);

    const appMap = new Map(allApps.map((a) => [a.id, a]));
    const counts = {
      all: 0,
      paid: 0,
      pending: 0,
      expired: 0,
      failed: 0,
      refunded: 0,
      canceled: 0,
      awaiting_review: 0,
    };
    // Manual transfers still waiting on the owner: open ones, plus expired ones the buyer claimed.
    const awaitingReview = (row: (typeof modeRows)[number]) =>
      row.provider === 'manual' &&
      !row.reviewedAt &&
      (row.status === 'pending' || (row.status === 'expired' && Boolean(row.claimedAt)));

    const filteredByScope = modeRows.filter((row) => {
      if (appIdFilter && row.appId !== appIdFilter) return false;
      if (providerFilter && row.provider !== providerFilter) return false;
      if (search) {
        const appName = appMap.get(row.appId)?.name.toLowerCase() ?? '';
        const haystack = `${row.id} ${row.reference} ${row.description ?? ''} ${appName}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    for (const row of filteredByScope) {
      counts.all += 1;
      counts[row.status] += 1;
      if (awaitingReview(row)) counts.awaiting_review += 1;
    }

    const finalRows =
      statusFilter === 'awaiting_review'
        ? filteredByScope
            .filter(awaitingReview)
            // Claimed transfers first: those buyers say the money is already sent.
            .sort((a, b) => Number(Boolean(b.claimedAt)) - Number(Boolean(a.claimedAt)))
        : statusFilter && statusFilter !== 'all'
          ? filteredByScope.filter((r) => r.status === statusFilter)
          : filteredByScope;

    return c.json({
      counts,
      data: finalRows.map((row) => ({
        ...serializePayment(row),
        app_name: appMap.get(row.appId)?.name ?? row.appId,
        app_slug: appMap.get(row.appId)?.slug ?? '',
      })),
    });
  });

  router.post('/payments/:id/simulate', async (c) => {
    const db = createDb(c.env.DB);
    const row = await db.select().from(payments).where(eq(payments.id, c.req.param('id'))).get();
    if (!row) {
      throw new RareApiError(404, 'payment_not_found', 'Payment not found.');
    }

    const rawBody = await c.req.text();
    let outcome: 'paid' | 'expired' | 'failed' = 'paid';
    if (rawBody.trim()) {
      const json = JSON.parse(rawBody) as { outcome?: string };
      if (json.outcome === 'expired' || json.outcome === 'failed' || json.outcome === 'paid') {
        outcome = json.outcome;
      }
    }

    const updated = await simulatePaymentOutcome(c.env, db, row, outcome, fetchFn);
    return c.json({ data: updated });
  });

  router.post('/payments/:id/review', async (c) => {
    const decision = c.req.query('decision');
    if (decision !== 'approve' && decision !== 'reject') {
      throw new RareApiError(400, 'invalid_request', 'Query param "decision" must be approve or reject.');
    }
    const rawBody = await c.req.text();
    const parsed = reviewSchema.safeParse(rawBody.trim() ? JSON.parse(rawBody) : {});
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', 'Invalid review note.');
    }

    const db = createDb(c.env.DB);
    const row = await db.select().from(payments).where(eq(payments.id, c.req.param('id'))).get();
    if (!row) {
      throw new RareApiError(404, 'payment_not_found', 'Payment not found.');
    }
    const identity = c.get('adminIdentity');
    const updated = await reviewManualTransfer(
      c.env,
      db,
      row,
      decision,
      { by: identity.email ?? `admin:${identity.method}`, note: parsed.data.note },
      fetchFn,
    );
    return c.json({ data: updated });
  });

  router.get('/settings/manual-transfer', async (c) => {
    const db = createDb(c.env.DB);
    return c.json({
      data: await getManualTransferSettings(db),
      telegram: await getTelegramStatus(c.env, db),
    });
  });

  router.put('/settings/manual-transfer', async (c) => {
    const body = await c.req.json().catch(() => {
      throw new RareApiError(400, 'invalid_json', 'Body must be valid JSON.');
    });
    const parsed = manualTransferSettingsSchema.safeParse(body);
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', 'Invalid manual transfer settings.', {
        issues: parsed.error.issues,
      });
    }
    if (parsed.data.enabled && parsed.data.accounts.length === 0) {
      throw new RareApiError(422, 'no_bank_accounts', 'Add at least one bank account before enabling.');
    }
    const db = createDb(c.env.DB);
    return c.json({ data: await saveManualTransferSettings(db, parsed.data) });
  });

  router.get('/settings/telegram', async (c) => {
    return c.json({ data: await getTelegramStatus(c.env, createDb(c.env.DB)) });
  });

  // Paste a bot token (chat_id optional). Without chat_id, open the returned pairing_link and press Start.
  router.put('/settings/telegram', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = connectTelegramSchema.safeParse(body);
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', parsed.error.issues[0]?.message ?? 'Invalid Telegram settings.', {
        issues: parsed.error.issues,
      });
    }
    const db = createDb(c.env.DB);
    const data = await connectTelegram(c.env, db, parsed.data, publicBaseUrl(c.env, c.req.url), fetchFn);
    return c.json({ data });
  });

  router.delete('/settings/telegram', async (c) => {
    return c.json({ data: await disconnectTelegram(c.env, createDb(c.env.DB), fetchFn) });
  });

  router.get('/deliveries', async (c) => {
    const mode = c.req.query('mode');
    const appId = c.req.query('app_id');
    const errorsOnly = c.req.query('errors_only') === '1' || c.req.query('errors_only') === 'true';

    const db = createDb(c.env.DB);
    const conditions = [];
    if (mode === 'test' || mode === 'live') {
      conditions.push(eq(webhookDeliveries.mode, mode));
    }
    if (appId) {
      conditions.push(eq(webhookDeliveries.appId, appId));
    }
    if (errorsOnly) {
      conditions.push(eq(webhookDeliveries.status, 'failed'));
    }

    const [allApps, rows] = await Promise.all([
      db.select().from(apps),
      conditions.length > 0
        ? db
            .select()
            .from(webhookDeliveries)
            .where(and(...conditions))
            .orderBy(desc(webhookDeliveries.createdAt))
            .limit(100)
        : db
            .select()
            .from(webhookDeliveries)
            .orderBy(desc(webhookDeliveries.createdAt))
            .limit(100),
    ]);

    const appMap = new Map(allApps.map((a) => [a.id, a]));
    return c.json({
      data: rows.map((row) => serializeAdminDelivery(row, appMap.get(row.appId)?.name)),
    });
  });

  router.post('/deliveries/:id/replay', async (c) => {
    const db = createDb(c.env.DB);
    const updated = await replayDelivery(c.env, db, c.req.param('id'), fetchFn);
    const appRow = await db.select().from(apps).where(eq(apps.id, updated.appId)).get();
    return c.json({ data: serializeAdminDelivery(updated, appRow?.name) });
  });

  router.get('/providers/methods', async (c) => {
    const mode: PaymentMode = c.req.query('mode') === 'live' ? 'live' : 'test';
    const provider = c.req.query('provider') === 'sumopod' ? 'sumopod' : 'piti';
    const allowVaFallback = c.req.query('allow_va_fallback') !== '0';
    const amountRaw = c.req.query('amount');
    const amount = amountRaw ? Number(amountRaw) : 150_000;

    const result = await resolveAvailableMethods({
      env: c.env,
      app: {
        defaultProvider: provider,
        allowPitiVaFallback: allowVaFallback,
      },
      mode,
      amount: Number.isInteger(amount) && amount > 0 ? amount : 150_000,
      fetchFn,
    });

    const db = createDb(c.env.DB);
    result.methods.bank_transfer = describeBankTransferMethod(
      resolveManualTransferConfig(await getManualTransferSettings(db), null),
      result.amount,
    );
    return c.json(result);
  });

  registerAdminCommerceRoutes(router, fetchFn);

  return router;
}
