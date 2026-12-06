import { Hono } from 'hono';
import { createDb } from '../db/client';
import { timingSafeEqual } from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import type { FetchLike } from '../providers/types';
import { handleTelegramUpdate } from '../services/manual-transfer';
import { getTelegramConfig } from '../services/telegram';
import { handlePitiInboundWebhook, handleSumopodInboundWebhook } from '../services/webhooks';
import type { Env, PaymentMode } from '../types/env';

function parseModeParam(raw: string): PaymentMode {
  if (raw === 'test' || raw === 'sandbox') return 'test';
  if (raw === 'live') return 'live';
  throw new RareApiError(404, 'invalid_mode', 'Webhook mode must be test/sandbox or live.');
}

export function createWebhooksRouter(fetchFn: FetchLike = fetch) {
  const router = new Hono<{ Bindings: Env }>();

  router.post('/piti/:mode', async (c) => {
    const mode = parseModeParam(c.req.param('mode'));
    const rawBody = await c.req.text();
    const signature = c.req.header('LayerbeatPay-Signature');
    const db = createDb(c.env.DB);

    const result = await handlePitiInboundWebhook(c.env, db, mode, rawBody, signature, fetchFn);
    return c.json(result, 200);
  });

  router.post('/sumopod/:mode', async (c) => {
    const mode = parseModeParam(c.req.param('mode'));
    const rawBody = await c.req.text();
    const db = createDb(c.env.DB);

    const result = await handleSumopodInboundWebhook(
      c.env,
      db,
      mode,
      rawBody,
      {
        webhookToken: c.req.header('X-Webhook-Token'),
        svixId: c.req.header('svix-id'),
        svixTimestamp: c.req.header('svix-timestamp'),
        svixSignature: c.req.header('svix-signature'),
      },
      fetchFn,
    );
    return c.json(result, 200);
  });

  // Chat pairing and Approve / Reject buttons. Registered by PUT /admin/api/settings/telegram.
  router.post('/telegram', async (c) => {
    const db = createDb(c.env.DB);
    const config = await getTelegramConfig(c.env, db);
    const given = c.req.header('X-Telegram-Bot-Api-Secret-Token') ?? '';
    if (!config || !timingSafeEqual(given, config.webhookSecret)) {
      throw new RareApiError(401, 'invalid_signature', 'Invalid Telegram secret token.');
    }
    const update = await c.req.json().catch(() => ({}));
    await handleTelegramUpdate(c.env, db, config, update, fetchFn);
    return c.json({ ok: true });
  });

  return router;
}
