import { and, eq } from 'drizzle-orm';
import type { RareDb } from '../db/client';
import {
  apps,
  inboundEvents,
  payments,
  webhookDeliveries,
  type AppRow,
  type WebhookDeliveryRow,
} from '../db/schema';
import {
  decryptSecret,
  signRareWebhook,
  verifyPitiWebhook,
  verifySumopodWebhook,
} from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import { createPrefixedId } from '../lib/id';
import type { FetchLike } from '../providers/types';
import type { Env, NormalizedPayment, PaymentMode, PaymentStatus } from '../types/env';
import { applyProviderUpdate, serializePayment } from './payments';

export interface OutboundWebhookInput {
  app: AppRow;
  mode: PaymentMode;
  eventType: string;
  payment?: NormalizedPayment | null;
  extraData?: Record<string, unknown>;
}

export async function enqueueAppWebhook(
  env: Env,
  db: RareDb,
  input: OutboundWebhookInput,
  options?: { inline?: boolean; fetchFn?: FetchLike },
): Promise<WebhookDeliveryRow | null> {
  if (!input.app.webhookUrl) {
    return null;
  }

  const now = new Date().toISOString();
  const eventId = createPrefixedId('evt');
  const deliveryId = createPrefixedId('del');

  const envelope = {
    id: eventId,
    object: 'event',
    type: input.eventType,
    mode: input.mode,
    app_id: input.app.id,
    created_at: now,
    data: input.payment ?? input.extraData ?? {},
  };

  const payloadJson = JSON.stringify(envelope);

  await db.insert(webhookDeliveries).values({
    id: deliveryId,
    appId: input.app.id,
    paymentId: input.payment?.id ?? null,
    mode: input.mode,
    eventId,
    eventType: input.eventType,
    targetUrl: input.app.webhookUrl,
    payloadJson,
    status: 'queued',
    attempts: 0,
    createdAt: now,
  });

  if (options?.inline || !env.WEBHOOK_QUEUE) {
    return deliverWebhookById(env, db, deliveryId, options?.fetchFn ?? fetch);
  }

  await env.WEBHOOK_QUEUE.send({ deliveryId });
  const row = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, deliveryId))
    .get();
  return row ?? null;
}

export async function deliverWebhookById(
  env: Env,
  db: RareDb,
  deliveryId: string,
  fetchFn: FetchLike = fetch,
): Promise<WebhookDeliveryRow> {
  const delivery = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, deliveryId))
    .get();

  if (!delivery) {
    throw new RareApiError(404, 'delivery_not_found', `Webhook delivery "${deliveryId}" not found.`);
  }

  const appRow = await db.select().from(apps).where(eq(apps.id, delivery.appId)).get();
  if (!appRow) {
    throw new RareApiError(404, 'app_not_found', 'Target project no longer exists.');
  }

  const masterKey = env.ENCRYPTION_KEY?.trim() || env.ADMIN_TOKEN?.trim() || '';
  const webhookSecret = await decryptSecret(appRow.webhookSecretEnc, masterKey);
  const targetUrl = appRow.webhookUrl || delivery.targetUrl;
  const signature = await signRareWebhook(delivery.payloadJson, webhookSecret);
  const startedAt = Date.now();
  const now = new Date().toISOString();

  let httpStatus: number | null = null;
  let responseBody: string | null = null;
  let errorMessage: string | null = null;
  let succeeded = false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetchFn(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'RarePay-Webhook/1.0',
        'X-Rare-Signature': signature,
        'X-Rare-Event': delivery.eventType,
        'X-Rare-Delivery': delivery.id,
      },
      body: delivery.payloadJson,
      signal: controller.signal,
    });

    httpStatus = res.status;
    const text = await res.text();
    responseBody = text.slice(0, 4096);
    succeeded = res.status >= 200 && res.status < 300;
    if (!succeeded) {
      errorMessage = `Endpoint returned HTTP ${res.status}`;
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Network error delivering webhook';
  } finally {
    clearTimeout(timeout);
  }

  const durationMs = Date.now() - startedAt;
  const nextAttempts = delivery.attempts + 1;

  await db
    .update(webhookDeliveries)
    .set({
      targetUrl,
      status: succeeded ? 'succeeded' : 'failed',
      attempts: nextAttempts,
      httpStatus,
      responseBody,
      errorMessage,
      durationMs,
      lastAttemptAt: now,
      deliveredAt: succeeded ? now : delivery.deliveredAt,
    })
    .where(eq(webhookDeliveries.id, delivery.id));

  await db
    .update(apps)
    .set({
      lastWebhookStatus: httpStatus ?? 0,
      lastWebhookError: succeeded ? null : errorMessage,
      ...(succeeded ? { lastWebhookOkAt: now } : {}),
      updatedAt: now,
    })
    .where(eq(apps.id, appRow.id));

  const updated = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, delivery.id))
    .get();

  if (!updated) {
    throw new RareApiError(500, 'db_read_failed', 'Failed to reload webhook delivery.');
  }

  return updated;
}

export async function sendTestWebhook(
  env: Env,
  db: RareDb,
  appRow: AppRow,
  mode: PaymentMode,
  fetchFn: FetchLike = fetch,
): Promise<WebhookDeliveryRow> {
  if (!appRow.webhookUrl) {
    throw new RareApiError(
      400,
      'webhook_url_missing',
      'Configure webhook_url for this project before sending a test webhook.',
    );
  }

  const delivery = await enqueueAppWebhook(
    env,
    db,
    {
      app: appRow,
      mode,
      eventType: 'webhook.test',
      extraData: {
        message: 'Rare Payment Hub webhook test event',
        app_slug: appRow.slug,
        default_provider: appRow.defaultProvider,
      },
    },
    { inline: true, fetchFn },
  );

  if (!delivery) {
    throw new RareApiError(500, 'delivery_failed', 'Could not create test webhook delivery.');
  }
  return delivery;
}

function mapInboundStatus(eventType: string, statusField?: unknown): PaymentStatus | null {
  const combined = `${eventType} ${String(statusField ?? '')}`.toLowerCase();
  if (combined.includes('paid') || combined.includes('completed') || combined.includes('succeeded')) {
    return 'paid';
  }
  if (combined.includes('refund')) return 'refunded';
  if (combined.includes('expired')) return 'expired';
  if (combined.includes('failed') || combined.includes('cancel')) return 'failed';
  return null;
}

export async function handlePitiInboundWebhook(
  env: Env,
  db: RareDb,
  mode: PaymentMode,
  rawBody: string,
  signatureHeader: string | null | undefined,
  fetchFn: FetchLike = fetch,
): Promise<{ received: boolean; duplicate?: boolean; paymentId?: string }> {
  const secret = mode === 'live' ? env.PITI_LIVE_WEBHOOK_SECRET : env.PITI_TEST_WEBHOOK_SECRET;
  if (!secret) {
    throw new RareApiError(503, 'webhook_secret_missing', `Piti ${mode} webhook secret is not configured.`);
  }

  const valid = await verifyPitiWebhook(rawBody, signatureHeader, secret);
  if (!valid) {
    throw new RareApiError(400, 'invalid_signature', 'Invalid LayerbeatPay-Signature header.');
  }

  const body = JSON.parse(rawBody) as Record<string, unknown>;
  const eventType = String(body.type ?? 'unknown');
  const providerEventId = String(body.id ?? createPrefixedId('piti_evt'));

  if (eventType === 'webhook.test') {
    return { received: true };
  }

  const duplicate = await db
    .select()
    .from(inboundEvents)
    .where(and(eq(inboundEvents.provider, 'piti'), eq(inboundEvents.providerEventId, providerEventId)))
    .get();
  if (duplicate) {
    return { received: true, duplicate: true, paymentId: duplicate.paymentId ?? undefined };
  }

  const data =
    body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : {};
  const providerPaymentId = String(data.id ?? '');

  const paymentRow = providerPaymentId
    ? await db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.provider, 'piti'),
            eq(payments.providerPaymentId, providerPaymentId),
            eq(payments.mode, mode),
          ),
        )
        .get()
    : undefined;

  await db.insert(inboundEvents).values({
    id: createPrefixedId('inb'),
    provider: 'piti',
    providerEventId,
    eventType,
    paymentId: paymentRow?.id ?? null,
    payloadJson: rawBody,
    receivedAt: new Date().toISOString(),
  });

  if (!paymentRow) {
    return { received: true };
  }

  const nextStatus = mapInboundStatus(eventType, data.status);
  if (nextStatus) {
    await applyProviderUpdate(
      env,
      db,
      paymentRow,
      {
        status: nextStatus,
        paidLate: Boolean(data.paid_late),
        paidAt: typeof data.paid_at === 'string' ? data.paid_at : undefined,
        fee: typeof data.fee === 'number' ? data.fee : undefined,
        total: typeof data.total === 'number' ? data.total : undefined,
        net: typeof data.net === 'number' ? data.net : undefined,
        raw: data,
      },
      fetchFn,
    );
  }

  return { received: true, paymentId: paymentRow.id };
}

export async function handleSumopodInboundWebhook(
  env: Env,
  db: RareDb,
  mode: PaymentMode,
  rawBody: string,
  headers: {
    webhookToken?: string | null;
    svixId?: string | null;
    svixTimestamp?: string | null;
    svixSignature?: string | null;
  },
  fetchFn: FetchLike = fetch,
): Promise<{ received: boolean; duplicate?: boolean; paymentId?: string }> {
  const expectedToken =
    mode === 'live' ? env.SUMOPOD_LIVE_WEBHOOK_TOKEN : env.SUMOPOD_SANDBOX_WEBHOOK_TOKEN;
  const signingSecret =
    mode === 'live' ? env.SUMOPOD_LIVE_WEBHOOK_SECRET : env.SUMOPOD_SANDBOX_WEBHOOK_SECRET;

  if (!expectedToken && !signingSecret) {
    throw new RareApiError(
      503,
      'webhook_secret_missing',
      `Sumopod ${mode} webhook token/secret is not configured.`,
    );
  }

  const valid = await verifySumopodWebhook(rawBody, headers, expectedToken, signingSecret);
  if (!valid) {
    throw new RareApiError(400, 'invalid_signature', 'Invalid Sumopod webhook token or Svix signature.');
  }

  const body = JSON.parse(rawBody) as Record<string, unknown>;
  const eventType = String(body.event ?? body.type ?? 'payment.updated');
  const data =
    body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body;
  const providerPaymentId = String(data.payment_id ?? data.id ?? '');
  const providerEventId = String(
    headers.svixId ?? body.event_id ?? body.id ?? `${eventType}:${providerPaymentId}:${data.status ?? ''}`,
  );

  if (eventType.includes('test')) {
    return { received: true };
  }

  const duplicate = await db
    .select()
    .from(inboundEvents)
    .where(
      and(eq(inboundEvents.provider, 'sumopod'), eq(inboundEvents.providerEventId, providerEventId)),
    )
    .get();
  if (duplicate) {
    return { received: true, duplicate: true, paymentId: duplicate.paymentId ?? undefined };
  }

  let paymentRow = providerPaymentId
    ? await db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.provider, 'sumopod'),
            eq(payments.providerPaymentId, providerPaymentId),
            eq(payments.mode, mode),
          ),
        )
        .get()
    : undefined;

  if (!paymentRow && typeof data.order_id === 'string') {
    paymentRow = await db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.provider, 'sumopod'),
          eq(payments.reference, data.order_id),
          eq(payments.mode, mode),
        ),
      )
      .get();
  }

  await db.insert(inboundEvents).values({
    id: createPrefixedId('inb'),
    provider: 'sumopod',
    providerEventId,
    eventType,
    paymentId: paymentRow?.id ?? null,
    payloadJson: rawBody,
    receivedAt: new Date().toISOString(),
  });

  if (!paymentRow) {
    return { received: true };
  }

  const nextStatus = mapInboundStatus(eventType, data.status);
  if (nextStatus) {
    await applyProviderUpdate(
      env,
      db,
      paymentRow,
      {
        status: nextStatus,
        paidAt: typeof data.paid_at === 'string' ? data.paid_at : undefined,
        fee: typeof data.fee === 'number' ? data.fee : undefined,
        net: typeof data.net_amount === 'number' ? data.net_amount : undefined,
        raw: data,
      },
      fetchFn,
    );
  }

  return { received: true, paymentId: paymentRow.id };
}

export async function replayDelivery(
  env: Env,
  db: RareDb,
  deliveryId: string,
  fetchFn: FetchLike = fetch,
): Promise<WebhookDeliveryRow> {
  return deliverWebhookById(env, db, deliveryId, fetchFn);
}

export { serializePayment };
