import { and, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { RareDb } from '../db/client';
import { apps, hubSettings, payments, type AppRow, type PaymentRow } from '../db/schema';
import { RareApiError } from '../lib/errors';
import { createPrefixedId } from '../lib/id';
import type { FetchLike } from '../providers/types';
import type {
  BankAccount,
  CustomerInput,
  Env,
  MethodAvailabilityItem,
  NormalizedPayment,
  PaymentMode,
} from '../types/env';
import { applyProviderUpdate, serializePayment } from './payments';

const SETTINGS_KEY = 'manual_transfer';
const MAX_INSERT_ATTEMPTS = 4;

export const bankAccountSchema = z.object({
  bank: z.string().trim().min(2).max(24).toLowerCase(),
  bank_name: z.string().trim().min(2).max(60),
  account_number: z.string().trim().regex(/^[0-9 -]{4,32}$/, 'Account number may contain digits, spaces and hyphens.'),
  account_name: z.string().trim().min(2).max(80),
});

export const manualTransferSettingsSchema = z.object({
  enabled: z.boolean(),
  direction: z.enum(['subtract', 'add']),
  /** Unique codes are drawn at random from 1..max_code. */
  max_code: z.number().int().min(9).max(9999),
  /** Orders below this amount don't get Manual Transfer. */
  min_amount: z.number().int().min(1000),
  /** Seconds before an unpaid transfer expires and its unique amount is freed. */
  expires_in: z.number().int().min(900).max(86400),
  accounts: z.array(bankAccountSchema).max(5),
});

/** Per-project override: any field set here wins over the global settings. */
export const manualTransferOverrideSchema = manualTransferSettingsSchema.partial();

export type ManualTransferSettings = z.infer<typeof manualTransferSettingsSchema>;
export type ManualTransferOverride = z.infer<typeof manualTransferOverrideSchema>;

export const DEFAULT_MANUAL_TRANSFER_SETTINGS: ManualTransferSettings = {
  enabled: false,
  direction: 'subtract',
  max_code: 999,
  min_amount: 10_000,
  expires_in: 86_400,
  accounts: [],
};

function parseJson<T>(raw: string | null | undefined, schema: z.ZodType<T>): T | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function getManualTransferSettings(db: RareDb): Promise<ManualTransferSettings> {
  const row = await db.select().from(hubSettings).where(eq(hubSettings.key, SETTINGS_KEY)).get();
  return parseJson(row?.valueJson, manualTransferSettingsSchema) ?? DEFAULT_MANUAL_TRANSFER_SETTINGS;
}

export async function saveManualTransferSettings(
  db: RareDb,
  settings: ManualTransferSettings,
): Promise<ManualTransferSettings> {
  const now = new Date().toISOString();
  const valueJson = JSON.stringify(settings);
  await db
    .insert(hubSettings)
    .values({ key: SETTINGS_KEY, valueJson, updatedAt: now })
    .onConflictDoUpdate({ target: hubSettings.key, set: { valueJson, updatedAt: now } });
  return settings;
}

export function parseAppOverride(appRow: Pick<AppRow, 'manualTransferJson'>): ManualTransferOverride | null {
  return parseJson(appRow.manualTransferJson, manualTransferOverrideSchema);
}

export function resolveManualTransferConfig(
  global: ManualTransferSettings,
  override: ManualTransferOverride | null,
): ManualTransferSettings {
  if (!override) return global;
  return {
    ...global,
    ...Object.fromEntries(Object.entries(override).filter(([, v]) => v !== undefined)),
    accounts: override.accounts && override.accounts.length > 0 ? override.accounts : global.accounts,
  } as ManualTransferSettings;
}

export async function getAppManualTransferConfig(
  db: RareDb,
  appRow: Pick<AppRow, 'manualTransferJson'>,
): Promise<ManualTransferSettings> {
  return resolveManualTransferConfig(await getManualTransferSettings(db), parseAppOverride(appRow));
}

function unavailableReason(config: ManualTransferSettings, amount: number | null): string | null {
  if (!config.enabled) return 'disabled';
  if (config.accounts.length === 0) return 'no_bank_accounts';
  if (amount !== null && amount < config.min_amount) return 'below_minimum';
  if (amount !== null && config.direction === 'subtract' && amount <= config.max_code) {
    return 'below_minimum';
  }
  return null;
}

export function describeBankTransferMethod(
  config: ManualTransferSettings,
  amount: number | null,
): MethodAvailabilityItem & { accounts: BankAccount[] } {
  const reason = unavailableReason(config, amount);
  return {
    method: 'bank_transfer',
    code: 'bank_transfer',
    label: 'Bank Transfer',
    provider: 'manual',
    ux: 'native_manual_transfer',
    available: reason === null,
    unavailable_reason: reason,
    min_amount: Math.max(config.min_amount, config.direction === 'subtract' ? config.max_code + 1 : 0),
    max_amount: null,
    fee: 0,
    // The exact transfer amount depends on the unique code assigned at payment creation.
    total: null,
    net: null,
    fee_payer: 'merchant',
    accounts: reason === null ? config.accounts : [],
  };
}

function randomInt(maxExclusive: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]! % maxExclusive;
}

/**
 * Picks a random unique code in 1..max_code whose transfer amount is not already
 * held by another pending manual transfer in this mode.
 */
export function pickUniqueCode(
  amount: number,
  config: Pick<ManualTransferSettings, 'direction' | 'max_code'>,
  takenTotals: Set<number>,
): number | null {
  const sign = config.direction === 'subtract' ? -1 : 1;
  const free: number[] = [];
  for (let code = 1; code <= config.max_code; code += 1) {
    const total = amount + sign * code;
    if (total > 0 && !takenTotals.has(total)) free.push(code);
  }
  if (free.length === 0) return null;
  return free[randomInt(free.length)]!;
}

/** Marks overdue pending manual transfers as expired (firing payment.expired) so their amounts free up. */
export async function expireStaleManualTransfers(
  env: Env,
  db: RareDb,
  fetchFn: FetchLike = fetch,
): Promise<number> {
  const now = new Date().toISOString();
  const stale = await db
    .select()
    .from(payments)
    .where(
      and(eq(payments.provider, 'manual'), eq(payments.status, 'pending'), lt(payments.expiresAt, now)),
    );
  for (const row of stale) {
    await applyProviderUpdate(env, db, row, { status: 'expired' }, fetchFn, {
      inlineDelivery: !env.WEBHOOK_QUEUE,
    });
  }
  return stale.length;
}

function isUniqueViolation(err: unknown): boolean {
  const message = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? '')}` : String(err);
  return /UNIQUE constraint failed/i.test(message);
}

export interface CreateManualTransferCommand {
  app: AppRow;
  mode: PaymentMode;
  idempotencyKey: string;
  amount: number;
  reference: string;
  description?: string;
  customer?: CustomerInput;
  returnUrl?: string;
  expiresIn?: number;
  productId?: string;
  subscriptionId?: string;
  couponId?: string;
  discount?: number;
}

export async function createManualTransferPayment(
  env: Env,
  db: RareDb,
  cmd: CreateManualTransferCommand,
  fetchFn: FetchLike = fetch,
): Promise<PaymentRow> {
  const config = await getAppManualTransferConfig(db, cmd.app);
  const reason = unavailableReason(config, cmd.amount);
  if (reason) {
    const messages: Record<string, string> = {
      disabled: 'Manual bank transfer is turned off for this project.',
      no_bank_accounts: 'Manual bank transfer has no destination bank accounts configured.',
      below_minimum: `Manual bank transfer needs an amount of at least Rp${describeBankTransferMethod(config, null).min_amount.toLocaleString('id-ID')}.`,
    };
    throw new RareApiError(422, 'method_unavailable', messages[reason] ?? 'Manual bank transfer is unavailable.', {
      reason,
    });
  }

  await expireStaleManualTransfers(env, db, fetchFn);

  const expiresIn = Math.min(cmd.expiresIn ?? config.expires_in, config.expires_in);
  const sign = config.direction === 'subtract' ? -1 : 1;

  for (let attempt = 0; attempt < MAX_INSERT_ATTEMPTS; attempt += 1) {
    const pending = await db
      .select({ total: payments.total })
      .from(payments)
      .where(and(eq(payments.provider, 'manual'), eq(payments.status, 'pending'), eq(payments.mode, cmd.mode)));
    const code = pickUniqueCode(cmd.amount, config, new Set(pending.map((p) => p.total)));
    if (code === null) {
      throw new RareApiError(
        409,
        'unique_code_exhausted',
        'Every unique code for this amount is held by a pending transfer. Try again later or raise max_code.',
      );
    }

    const total = cmd.amount + sign * code;
    const now = new Date();
    const id = createPrefixedId('pay');
    try {
      await db.insert(payments).values({
        id,
        appId: cmd.app.id,
        mode: cmd.mode,
        provider: 'manual',
        providerPaymentId: id,
        idempotencyKey: cmd.idempotencyKey,
        reference: cmd.reference,
        method: 'bank_transfer',
        status: 'pending',
        currency: 'IDR',
        amount: cmd.amount,
        fee: 0,
        total,
        net: total,
        feePayer: 'merchant',
        description: cmd.description ?? null,
        customerJson: cmd.customer ? JSON.stringify(cmd.customer) : null,
        returnUrl: cmd.returnUrl ?? null,
        uniqueCode: code,
        transferJson: JSON.stringify({ direction: config.direction, accounts: config.accounts }),
        rawProviderJson: null,
        productId: cmd.productId ?? null,
        subscriptionId: cmd.subscriptionId ?? null,
        couponId: cmd.couponId ?? null,
        discount: cmd.discount ?? 0,
        expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    } catch (err) {
      // Another request grabbed the same amount between our read and insert; draw again.
      if (isUniqueViolation(err) && attempt < MAX_INSERT_ATTEMPTS - 1) continue;
      throw err;
    }

    const saved = await db.select().from(payments).where(eq(payments.id, id)).get();
    if (!saved) throw new RareApiError(500, 'db_write_failed', 'Failed to persist payment record.');
    return saved;
  }

  throw new RareApiError(503, 'unique_code_contention', 'Could not reserve a unique amount. Please retry.');
}

function assertManual(row: PaymentRow): void {
  if (row.provider !== 'manual') {
    throw new RareApiError(409, 'not_manual_transfer', 'Only manual bank transfers can be claimed or reviewed.');
  }
}

export interface ClaimInput {
  proofUrl?: string;
  payerNote?: string;
}

/** Buyer says "I've transferred". Records it and notifies the owner for 1-click approval. */
export async function claimManualTransfer(
  env: Env,
  db: RareDb,
  row: PaymentRow,
  input: ClaimInput,
  fetchFn: FetchLike = fetch,
): Promise<NormalizedPayment> {
  assertManual(row);
  if (row.status !== 'pending' && row.status !== 'expired') {
    throw new RareApiError(409, 'not_claimable', `Payment is already "${row.status}".`);
  }

  const firstClaim = !row.claimedAt;
  const now = new Date().toISOString();
  await db
    .update(payments)
    .set({
      claimedAt: row.claimedAt ?? now,
      proofUrl: input.proofUrl ?? row.proofUrl,
      payerNote: input.payerNote ?? row.payerNote,
      updatedAt: now,
    })
    .where(eq(payments.id, row.id));

  const updated = (await db.select().from(payments).where(eq(payments.id, row.id)).get())!;
  if (firstClaim) {
    const appRow = await db.select().from(apps).where(eq(apps.id, row.appId)).get();
    await notifyTelegramClaim(env, updated, appRow?.name ?? row.appId, fetchFn).catch((err) => {
      console.error('[rare-telegram] claim notification failed', err);
    });
  }
  return serializePayment(updated);
}

export type ReviewDecision = 'approve' | 'reject';

/** Owner approves (-> paid, fires payment.paid) or rejects (-> failed) a manual transfer. */
export async function reviewManualTransfer(
  env: Env,
  db: RareDb,
  row: PaymentRow,
  decision: ReviewDecision,
  reviewer: { by: string; note?: string },
  fetchFn: FetchLike = fetch,
): Promise<NormalizedPayment> {
  assertManual(row);
  if (row.status !== 'pending' && row.status !== 'expired') {
    throw new RareApiError(409, 'already_reviewed', `Payment is already "${row.status}".`);
  }

  const now = new Date().toISOString();
  await db
    .update(payments)
    .set({ reviewedAt: now, reviewedBy: reviewer.by, reviewNote: reviewer.note ?? null })
    .where(eq(payments.id, row.id));
  const withReview = (await db.select().from(payments).where(eq(payments.id, row.id)).get())!;

  const updated = await applyProviderUpdate(
    env,
    db,
    withReview,
    decision === 'approve' ? { status: 'paid', paidAt: now } : { status: 'failed' },
    fetchFn,
    { inlineDelivery: !env.WEBHOOK_QUEUE },
  );
  return serializePayment(updated);
}

// --- Telegram -----------------------------------------------------------------

function telegramConfigured(env: Env): boolean {
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
}

async function telegramCall(
  env: Env,
  method: string,
  body: Record<string, unknown>,
  fetchFn: FetchLike,
): Promise<Record<string, unknown>> {
  const res = await fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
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

const rupiah = (n: number) => `Rp${n.toLocaleString('id-ID')}`;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function claimMessage(row: PaymentRow, appName: string): string {
  const lines = [
    `<b>Transfer claimed${row.mode === 'test' ? ' (test)' : ''}</b>`,
    `Project: ${escapeHtml(appName)}`,
    `Reference: <code>${escapeHtml(row.reference)}</code>`,
    `Expect: <b>${rupiah(row.total)}</b> (order ${rupiah(row.amount)}, code ${row.uniqueCode ?? '-'})`,
  ];
  if (row.payerNote) lines.push(`Note: ${escapeHtml(row.payerNote)}`);
  if (row.proofUrl) lines.push(`Proof: ${escapeHtml(row.proofUrl)}`);
  lines.push('', 'Check your bank mutation for this exact amount before approving.');
  return lines.join('\n');
}

export async function notifyTelegramClaim(
  env: Env,
  row: PaymentRow,
  appName: string,
  fetchFn: FetchLike = fetch,
): Promise<void> {
  if (!telegramConfigured(env)) return;
  await telegramCall(
    env,
    'sendMessage',
    {
      chat_id: env.TELEGRAM_CHAT_ID,
      text: claimMessage(row, appName),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Approve', callback_data: `mt:approve:${row.id}` },
            { text: 'Reject', callback_data: `mt:reject:${row.id}` },
          ],
        ],
      },
    },
    fetchFn,
  );
}

export async function registerTelegramWebhook(
  env: Env,
  baseUrl: string,
  fetchFn: FetchLike = fetch,
): Promise<{ url: string }> {
  if (!telegramConfigured(env) || !env.TELEGRAM_WEBHOOK_SECRET) {
    throw new RareApiError(
      503,
      'telegram_not_configured',
      'Set TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and TELEGRAM_WEBHOOK_SECRET Worker secrets first.',
    );
  }
  const url = `${baseUrl}/webhooks/telegram`;
  await telegramCall(
    env,
    'setWebhook',
    { url, secret_token: env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['callback_query'] },
    fetchFn,
  );
  return { url };
}

interface TelegramCallbackUpdate {
  callback_query?: {
    id: string;
    data?: string;
    from?: { id: number; username?: string };
    message?: { message_id: number; chat: { id: number }; text?: string };
  };
}

/** Handles the Approve / Reject buttons. Only the configured chat may review. */
export async function handleTelegramUpdate(
  env: Env,
  db: RareDb,
  update: TelegramCallbackUpdate,
  fetchFn: FetchLike = fetch,
): Promise<void> {
  const cb = update.callback_query;
  if (!cb?.data || !cb.message) return;

  const match = /^mt:(approve|reject):(pay_[A-Za-z0-9_-]+)$/.exec(cb.data);
  if (!match) return;

  if (String(cb.message.chat.id) !== String(env.TELEGRAM_CHAT_ID)) {
    await telegramCall(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Not allowed.' }, fetchFn);
    return;
  }

  const decision = match[1] as ReviewDecision;
  const row = await db.select().from(payments).where(eq(payments.id, match[2]!)).get();
  let resultText: string;
  try {
    if (!row) throw new RareApiError(404, 'payment_not_found', 'Payment not found.');
    const reviewer = cb.from?.username ? `telegram:@${cb.from.username}` : `telegram:${cb.from?.id ?? 'unknown'}`;
    const reviewed = await reviewManualTransfer(env, db, row, decision, { by: reviewer }, fetchFn);
    resultText = reviewed.status === 'paid' ? 'Approved. payment.paid sent.' : 'Rejected.';
  } catch (err) {
    resultText = err instanceof RareApiError ? err.message : 'Review failed.';
  }

  await telegramCall(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: resultText }, fetchFn);
  await telegramCall(
    env,
    'editMessageText',
    {
      chat_id: cb.message.chat.id,
      message_id: cb.message.message_id,
      text: `${escapeHtml(cb.message.text ?? '')}\n\n<b>${escapeHtml(resultText)}</b>`,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    },
    fetchFn,
  ).catch(() => undefined);
}
