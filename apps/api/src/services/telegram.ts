import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { RareDb } from '../db/client';
import { hubSettings } from '../db/schema';
import { decryptSecret, encryptSecret, timingSafeEqual } from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import { createPrefixedId } from '../lib/id';
import type { FetchLike } from '../providers/types';
import type { Env } from '../types/env';

const SETTINGS_KEY = 'telegram';

const storedSchema = z.object({
  bot_token_enc: z.string(),
  webhook_secret_enc: z.string(),
  bot_username: z.string(),
  chat_id: z.string().nullable(),
  pair_code: z.string().nullable(),
  webhook_url: z.string(),
  connected_at: z.string(),
});
type StoredTelegram = z.infer<typeof storedSchema>;

export interface TelegramConfig {
  botToken: string;
  webhookSecret: string;
  chatId: string | null;
  botUsername: string | null;
  pairCode: string | null;
  /** settings = saved from /admin; env = legacy Worker secrets. */
  source: 'settings' | 'env';
}

export interface TelegramStatus {
  source: 'settings' | 'env' | null;
  bot_username: string | null;
  chat_linked: boolean;
  /** Open this link and press Start to link the chat that receives approvals. */
  pairing_link: string | null;
  webhook_url: string | null;
}

export const connectTelegramSchema = z.object({
  bot_token: z
    .string()
    .trim()
    .regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, 'That does not look like a bot token from @BotFather.')
    .optional(),
  chat_id: z
    .string()
    .trim()
    .regex(/^-?\d{3,}$/, 'Chat ID is a number, e.g. 123456789 or -100123456789.')
    .optional(),
});

async function readStored(db: RareDb): Promise<StoredTelegram | null> {
  const row = await db.select().from(hubSettings).where(eq(hubSettings.key, SETTINGS_KEY)).get();
  if (!row) return null;
  try {
    const parsed = storedSchema.safeParse(JSON.parse(row.valueJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function writeStored(db: RareDb, value: StoredTelegram): Promise<void> {
  const now = new Date().toISOString();
  const valueJson = JSON.stringify(value);
  await db
    .insert(hubSettings)
    .values({ key: SETTINGS_KEY, valueJson, updatedAt: now })
    .onConflictDoUpdate({ target: hubSettings.key, set: { valueJson, updatedAt: now } });
}

/** Settings saved from /admin win; Worker secrets are a fallback for older installs. */
export async function getTelegramConfig(env: Env, db: RareDb): Promise<TelegramConfig | null> {
  const stored = await readStored(db);
  if (stored && env.ENCRYPTION_KEY) {
    return {
      botToken: await decryptSecret(stored.bot_token_enc, env.ENCRYPTION_KEY),
      webhookSecret: await decryptSecret(stored.webhook_secret_enc, env.ENCRYPTION_KEY),
      chatId: stored.chat_id,
      botUsername: stored.bot_username,
      pairCode: stored.pair_code,
      source: 'settings',
    };
  }
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET) {
    return {
      botToken: env.TELEGRAM_BOT_TOKEN,
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
      chatId: env.TELEGRAM_CHAT_ID ?? null,
      botUsername: null,
      pairCode: null,
      source: 'env',
    };
  }
  return null;
}

export async function getTelegramStatus(env: Env, db: RareDb): Promise<TelegramStatus> {
  const stored = await readStored(db);
  if (stored) {
    return {
      source: 'settings',
      bot_username: stored.bot_username,
      chat_linked: Boolean(stored.chat_id),
      pairing_link:
        !stored.chat_id && stored.pair_code ? `https://t.me/${stored.bot_username}?start=${stored.pair_code}` : null,
      webhook_url: stored.webhook_url,
    };
  }
  const config = await getTelegramConfig(env, db);
  return {
    source: config ? 'env' : null,
    bot_username: null,
    chat_linked: Boolean(config?.chatId),
    pairing_link: null,
    webhook_url: null,
  };
}

export async function telegramCall(
  botToken: string,
  method: string,
  body: Record<string, unknown>,
  fetchFn: FetchLike,
): Promise<Record<string, unknown>> {
  const res = await fetchFn(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || json.ok === false) {
    throw new Error(`Telegram ${method} failed: ${res.status} ${String(json.description ?? '')}`);
  }
  return json;
}

function randomToken(): string {
  return createPrefixedId('tg', 32).replace(/^tg_/, '');
}

/**
 * Verifies the bot token, generates a webhook secret, registers the webhook and saves
 * everything encrypted. Without a chat_id the owner links their chat by pressing Start
 * on the returned pairing link.
 */
export async function connectTelegram(
  env: Env,
  db: RareDb,
  input: z.infer<typeof connectTelegramSchema>,
  baseUrl: string,
  fetchFn: FetchLike,
): Promise<TelegramStatus> {
  if (!env.ENCRYPTION_KEY) {
    throw new RareApiError(503, 'encryption_key_missing', 'Set the ENCRYPTION_KEY Worker secret first.');
  }
  const existing = await getTelegramConfig(env, db);
  const botToken = input.bot_token ?? existing?.botToken;
  if (!botToken) {
    throw new RareApiError(400, 'bot_token_required', 'Paste the bot token from @BotFather.');
  }

  let me: Record<string, unknown>;
  try {
    me = await telegramCall(botToken, 'getMe', {}, fetchFn);
  } catch {
    throw new RareApiError(422, 'telegram_token_invalid', 'Telegram rejected this bot token.');
  }
  const botUsername = String((me.result as { username?: string } | undefined)?.username ?? '');
  if (!botUsername) throw new RareApiError(422, 'telegram_token_invalid', 'Telegram rejected this bot token.');

  const sameBot = existing?.botToken === botToken;
  const chatId = input.chat_id ?? (sameBot ? existing?.chatId ?? null : null);
  const webhookSecret = randomToken();
  const webhookUrl = `${baseUrl}/webhooks/telegram`;
  try {
    await telegramCall(
      botToken,
      'setWebhook',
      { url: webhookUrl, secret_token: webhookSecret, allowed_updates: ['callback_query', 'message'] },
      fetchFn,
    );
  } catch (err) {
    throw new RareApiError(502, 'telegram_webhook_failed', err instanceof Error ? err.message : 'setWebhook failed.');
  }

  await writeStored(db, {
    bot_token_enc: await encryptSecret(botToken, env.ENCRYPTION_KEY),
    webhook_secret_enc: await encryptSecret(webhookSecret, env.ENCRYPTION_KEY),
    bot_username: botUsername,
    chat_id: chatId,
    pair_code: chatId ? null : randomToken(),
    webhook_url: webhookUrl,
    connected_at: new Date().toISOString(),
  });
  return getTelegramStatus(env, db);
}

export async function disconnectTelegram(env: Env, db: RareDb, fetchFn: FetchLike): Promise<TelegramStatus> {
  const config = await getTelegramConfig(env, db);
  if (config?.source === 'settings') {
    await telegramCall(config.botToken, 'deleteWebhook', {}, fetchFn).catch(() => undefined);
  }
  await db.delete(hubSettings).where(eq(hubSettings.key, SETTINGS_KEY));
  return getTelegramStatus(env, db);
}

interface TelegramMessageUpdate {
  message?: { chat: { id: number }; text?: string };
}

/** Links the chat that sends "/start <pair_code>". Other chats are told the bot is private. */
export async function handleTelegramMessage(
  env: Env,
  db: RareDb,
  config: TelegramConfig,
  update: TelegramMessageUpdate,
  fetchFn: FetchLike,
): Promise<void> {
  const msg = update.message;
  if (!msg?.text) return;
  const match = /^\/start(?:@\w+)?(?:\s+(\S+))?/.exec(msg.text.trim());
  if (!match) return;
  const chatId = String(msg.chat.id);
  const reply = (text: string) =>
    telegramCall(config.botToken, 'sendMessage', { chat_id: chatId, text }, fetchFn).catch(() => undefined);

  if (config.chatId === chatId) {
    await reply('This chat already receives transfer approvals from Rare.');
    return;
  }
  const code = match[1] ?? '';
  const stored = config.source === 'settings' ? await readStored(db) : null;
  if (!stored || config.chatId || !stored.pair_code || !timingSafeEqual(code, stored.pair_code)) {
    await reply('This bot is private.');
    return;
  }
  await writeStored(db, { ...stored, chat_id: chatId, pair_code: null });
  await reply('Connected. Transfer claims will appear here with Approve and Reject buttons.');
}
