import { eq } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { createDb } from '../db/client';
import { apps, type AppRow } from '../db/schema';
import { sha256Hex } from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import type { Env, PaymentMode } from '../types/env';

export interface AppAuthVariables {
  appRow: AppRow;
  mode: PaymentMode;
}

export const requireAppAuth: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppAuthVariables;
}> = async (c, next) => {
  const authHeader = c.req.header('Authorization') ?? '';
  const apiKeyHeader = c.req.header('X-Api-Key') ?? '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : apiKeyHeader.trim();

  if (!token) {
    throw new RareApiError(
      401,
      'missing_api_key',
      'Provide Authorization: Bearer rare_test_... or rare_live_... header.',
    );
  }

  let mode: PaymentMode;
  if (token.startsWith('rare_test_')) {
    mode = 'test';
  } else if (token.startsWith('rare_live_')) {
    mode = 'live';
  } else {
    throw new RareApiError(401, 'invalid_api_key', 'API key must start with rare_test_ or rare_live_.');
  }

  const keyHash = await sha256Hex(token);
  const db = createDb(c.env.DB);
  const appRow = await db
    .select()
    .from(apps)
    .where(mode === 'live' ? eq(apps.liveApiKeyHash, keyHash) : eq(apps.testApiKeyHash, keyHash))
    .get();

  if (!appRow) {
    throw new RareApiError(401, 'invalid_api_key', 'Unknown or revoked API key.');
  }

  if (!appRow.enabled) {
    throw new RareApiError(403, 'app_disabled', 'This project is disabled in Rare Payment Hub.');
  }

  const now = new Date().toISOString();
  const clientHeader = c.req.header('X-Rare-Stack')?.trim() || undefined;
  const updatePromise = db
    .update(apps)
    .set({
      lastApiCallAt: now,
      lastModeSeen: mode,
      ...(clientHeader ? { detectedStack: clientHeader } : {}),
    })
    .where(eq(apps.id, appRow.id));

  let execCtx: { waitUntil?: (promise: Promise<unknown>) => void } | null = null;
  try {
    execCtx = c.executionCtx;
  } catch {
    execCtx = null;
  }

  if (execCtx && typeof execCtx.waitUntil === 'function') {
    execCtx.waitUntil(updatePromise);
  } else {
    await updatePromise;
  }

  c.set('appRow', {
    ...appRow,
    lastApiCallAt: now,
    lastModeSeen: mode,
    detectedStack: clientHeader ?? appRow.detectedStack,
  });
  c.set('mode', mode);

  await next();
};
