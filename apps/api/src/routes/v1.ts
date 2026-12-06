import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { createDb } from '../db/client';
import { apps } from '../db/schema';
import { RareApiError } from '../lib/errors';
import { requireAppAuth, type AppAuthVariables } from '../middleware/auth';
import { resolveAvailableMethods } from '../providers/router';
import type { FetchLike } from '../providers/types';
import {
  cancelPayment,
  createPayment,
  getAppPayment,
  listAppPayments,
  serializePayment,
  simulatePaymentOutcome,
  syncPaymentFromProvider,
} from '../services/payments';
import {
  claimManualTransfer,
  describeBankTransferMethod,
  getAppManualTransferConfig,
} from '../services/manual-transfer';
import { sendTestWebhook } from '../services/webhooks';
import { VA_BANKS, type Env } from '../types/env';
import { registerV1CommerceRoutes } from './commerce';

const createPaymentSchema = z.object({
  amount: z.number().int().positive(),
  reference: z.string().trim().min(1).max(64),
  method: z.enum(['qris', 'va', 'card', 'bank_transfer']).default('qris'),
  va_bank: z.enum(VA_BANKS).optional(),
  provider: z.enum(['piti', 'sumopod']).optional(),
  description: z.string().trim().max(255).optional(),
  return_url: z.string().url().max(2048).optional(),
  expires_in: z.number().int().min(60).max(86400).optional(),
  /** Cancel this order's open payment (e.g. buyer switched from QRIS to VA) before creating. */
  replace_pending: z.boolean().optional(),
  customer: z
    .object({
      name: z.string().trim().max(120).optional(),
      email: z.string().email().optional(),
      phone: z.string().trim().max(32).optional(),
    })
    .optional(),
});

const pingSchema = z.object({
  app_url: z.string().url().max(500).optional(),
  detected_stack: z.string().trim().max(120).optional(),
  webhook_url: z.string().url().max(500).optional(),
});

const claimSchema = z.object({
  proof_url: z.string().url().max(2048).optional(),
  payer_note: z.string().trim().max(280).optional(),
});

const simulateSchema = z.object({
  outcome: z.enum(['paid', 'expired', 'failed']).default('paid'),
});

export function createV1Router(fetchFn: FetchLike = fetch) {
  const router = new Hono<{ Bindings: Env; Variables: AppAuthVariables }>();

  router.use('*', requireAppAuth);

  router.post('/ping', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const rawBody = await c.req.text();
    let parsed: z.infer<typeof pingSchema> = {};

    if (rawBody.trim()) {
      const result = pingSchema.safeParse(JSON.parse(rawBody));
      if (!result.success) {
        throw new RareApiError(400, 'invalid_request', 'Invalid ping payload.', {
          issues: result.error.issues,
        });
      }
      parsed = result.data;
    }

    const db = createDb(c.env.DB);
    const now = new Date().toISOString();
    const updates: Partial<typeof apps.$inferInsert> = {
      lastApiCallAt: now,
      lastModeSeen: mode,
      updatedAt: now,
    };
    if (parsed.app_url) updates.appUrl = parsed.app_url;
    if (parsed.detected_stack) updates.detectedStack = parsed.detected_stack;
    if (parsed.webhook_url && !appRow.webhookUrl) updates.webhookUrl = parsed.webhook_url;

    await db.update(apps).set(updates).where(eq(apps.id, appRow.id));

    return c.json({
      ok: true,
      mode,
      app: {
        id: appRow.id,
        slug: appRow.slug,
        name: appRow.name,
        default_provider: appRow.defaultProvider,
        allow_piti_va_fallback: Boolean(appRow.allowPitiVaFallback),
        webhook_configured: Boolean(parsed.webhook_url || appRow.webhookUrl),
      },
    });
  });

  router.get('/methods', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const amountRaw = c.req.query('amount');
    const providerParam = c.req.query('provider');

    let amount: number | null = null;
    if (amountRaw !== undefined && amountRaw !== '') {
      const parsedAmount = Number(amountRaw);
      if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
        throw new RareApiError(400, 'invalid_amount', 'Query param "amount" must be a positive integer.');
      }
      amount = parsedAmount;
    }

    let requestedProvider: 'piti' | 'sumopod' | undefined;
    if (providerParam) {
      if (providerParam !== 'piti' && providerParam !== 'sumopod') {
        throw new RareApiError(400, 'invalid_provider', 'Provider must be "piti" or "sumopod".');
      }
      requestedProvider = providerParam;
    }

    const result = await resolveAvailableMethods({
      env: c.env,
      app: {
        defaultProvider: appRow.defaultProvider,
        allowPitiVaFallback: Boolean(appRow.allowPitiVaFallback),
      },
      mode,
      amount,
      requestedProvider,
      fetchFn,
    });

    const manualConfig = await getAppManualTransferConfig(createDb(c.env.DB), appRow);
    result.methods.bank_transfer = describeBankTransferMethod(manualConfig, amount);

    return c.json(result);
  });

  router.get('/payments', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const limit = Number(c.req.query('limit') ?? 50);
    const db = createDb(c.env.DB);
    const data = await listAppPayments(db, appRow.id, mode, Number.isFinite(limit) ? limit : 50);
    return c.json({ object: 'list', data });
  });

  router.post('/payments', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const idempotencyKey = c.req.header('Idempotency-Key')?.trim();
    if (!idempotencyKey) {
      throw new RareApiError(
        400,
        'missing_idempotency_key',
        'Header "Idempotency-Key" is required to create a payment.',
      );
    }

    const json = await c.req.json().catch(() => {
      throw new RareApiError(400, 'invalid_json', 'Request body must be valid JSON.');
    });

    const parsed = createPaymentSchema.safeParse(json);
    if (!parsed.success) {
      throw new RareApiError(400, 'invalid_request', 'Invalid payment parameters.', {
        issues: parsed.error.issues,
      });
    }

    const db = createDb(c.env.DB);
    const { payment, created } = await createPayment(
      c.env,
      db,
      {
        app: appRow,
        mode,
        idempotencyKey,
        amount: parsed.data.amount,
        reference: parsed.data.reference,
        method: parsed.data.method,
        vaBank: parsed.data.va_bank,
        provider: parsed.data.provider,
        description: parsed.data.description,
        customer: parsed.data.customer,
        returnUrl: parsed.data.return_url,
        expiresIn: parsed.data.expires_in,
        guardReference: true,
        replacePending: parsed.data.replace_pending,
      },
      fetchFn,
    );

    return c.json(payment, created ? 201 : 200);
  });

  router.get('/payments/:id', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const db = createDb(c.env.DB);
    const row = await getAppPayment(db, appRow.id, mode, c.req.param('id'));
    return c.json(serializePayment(row));
  });

  router.post('/payments/:id/check', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const db = createDb(c.env.DB);
    const row = await getAppPayment(db, appRow.id, mode, c.req.param('id'));
    const updated = await syncPaymentFromProvider(c.env, db, row, 'check', fetchFn);
    return c.json(updated);
  });

  router.post('/payments/:id/refresh-qris', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const db = createDb(c.env.DB);
    const row = await getAppPayment(db, appRow.id, mode, c.req.param('id'));
    const updated = await syncPaymentFromProvider(c.env, db, row, 'refresh_qris', fetchFn);
    return c.json(updated);
  });

  router.post('/payments/:id/cancel', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const db = createDb(c.env.DB);
    const row = await getAppPayment(db, appRow.id, mode, c.req.param('id'));
    const updated = await cancelPayment(c.env, db, row, fetchFn);
    if (updated.status === 'paid') {
      throw new RareApiError(409, 'already_paid', 'This payment was paid before it could be canceled.', {
        payment: serializePayment(updated),
      });
    }
    return c.json(serializePayment(updated));
  });

  // Buyer pressed "I've transferred" (optionally with a proof URL the app uploaded).
  router.post('/payments/:id/claim', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const rawBody = await c.req.text();
    let input: z.infer<typeof claimSchema> = {};
    if (rawBody.trim()) {
      const parsed = claimSchema.safeParse(JSON.parse(rawBody));
      if (!parsed.success) {
        throw new RareApiError(400, 'invalid_request', 'Invalid claim payload.', {
          issues: parsed.error.issues,
        });
      }
      input = parsed.data;
    }

    const db = createDb(c.env.DB);
    const row = await getAppPayment(db, appRow.id, mode, c.req.param('id'));
    const updated = await claimManualTransfer(
      c.env,
      db,
      row,
      { proofUrl: input.proof_url, payerNote: input.payer_note },
      fetchFn,
    );
    return c.json(updated);
  });

  router.post('/payments/:id/simulate', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const rawBody = await c.req.text();
    let outcome: 'paid' | 'expired' | 'failed' = 'paid';

    if (rawBody.trim()) {
      const parsed = simulateSchema.safeParse(JSON.parse(rawBody));
      if (!parsed.success) {
        throw new RareApiError(400, 'invalid_request', 'outcome must be paid, expired, or failed.');
      }
      outcome = parsed.data.outcome;
    }

    const db = createDb(c.env.DB);
    const row = await getAppPayment(db, appRow.id, mode, c.req.param('id'));
    const updated = await simulatePaymentOutcome(c.env, db, row, outcome, fetchFn);
    return c.json(updated);
  });

  router.post('/webhooks/test', async (c) => {
    const appRow = c.get('appRow');
    const mode = c.get('mode');
    const db = createDb(c.env.DB);
    const delivery = await sendTestWebhook(c.env, db, appRow, mode, fetchFn);
    return c.json({
      id: delivery.id,
      event_id: delivery.eventId,
      event_type: delivery.eventType,
      target_url: delivery.targetUrl,
      status: delivery.status,
      http_status: delivery.httpStatus,
      duration_ms: delivery.durationMs,
      error_message: delivery.errorMessage,
      response_body: delivery.responseBody,
    });
  });

  registerV1CommerceRoutes(router, fetchFn);

  return router;
}
