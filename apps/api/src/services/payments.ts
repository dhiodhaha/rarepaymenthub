import { and, asc, desc, eq, ne } from 'drizzle-orm';
import type { RareDb } from '../db/client';
import { apps, payments, type AppRow, type PaymentRow } from '../db/schema';
import { RareApiError } from '../lib/errors';
import { createPrefixedId } from '../lib/id';
import { getAdapter, resolveProvider } from '../providers/router';
import type { FetchLike, ProviderPaymentResult } from '../providers/types';
import type {
  BankAccount,
  BankTransferDetails,
  CustomerInput,
  Env,
  NormalizedPayment,
  PaymentMethod,
  PaymentMode,
  PaymentStatus,
  ProviderName,
  VaBank,
} from '../types/env';
import { onCommercePaymentPaid } from './commerce';
import { createManualTransferPayment, expireStaleManualTransfers } from './manual-transfer';
import { enqueueAppWebhook } from './webhooks';

export function serializePayment(row: PaymentRow): NormalizedPayment {
  let customer: CustomerInput | null = null;
  if (row.customerJson) {
    try {
      customer = JSON.parse(row.customerJson) as CustomerInput;
    } catch {
      customer = null;
    }
  }

  const checkoutUrl = row.providerCheckoutUrl ?? row.cardUrl ?? null;
  const displayMode =
    row.provider === 'rare'
      ? 'none'
      : row.provider === 'manual'
      ? 'native_manual_transfer'
      : row.qrisContent
        ? 'native_qr'
        : row.vaNumber
          ? 'native_va'
          : 'redirect';

  return {
    id: row.id,
    object: 'payment',
    app_id: row.appId,
    mode: row.mode,
    provider: row.provider,
    provider_payment_id: row.providerPaymentId,
    reference: row.reference,
    method: row.method,
    display_mode: displayMode,
    checkout_url: checkoutUrl,
    status: row.status,
    paid_late: Boolean(row.paidLate),
    currency: 'IDR',
    amount: row.amount,
    fee: row.fee,
    total: row.total,
    net: row.net,
    fee_payer: row.feePayer,
    description: row.description,
    customer,
    return_url: row.returnUrl,
    qris: row.qrisContent
      ? {
          content: row.qrisContent,
          expires_at: row.qrisExpiresAt,
          refreshable: row.provider === 'piti',
        }
      : null,
    va: row.vaNumber
      ? {
          bank: row.vaBank ?? '',
          bank_name: row.vaBankName ?? row.vaBank ?? '',
          number: row.vaNumber,
        }
      : null,
    card: row.cardUrl
      ? {
          checkout_url: row.cardUrl,
        }
      : null,
    bank_transfer: row.provider === 'manual' ? serializeBankTransfer(row) : null,
    product_id: row.productId,
    subscription_id: row.subscriptionId,
    coupon_id: row.couponId,
    discount: row.discount,
    canceled_at: row.canceledAt,
    duplicate_of: row.duplicateOf,
    expires_at: row.expiresAt,
    paid_at: row.paidAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

function serializeBankTransfer(row: PaymentRow): BankTransferDetails {
  let snapshot: { direction?: 'subtract' | 'add'; accounts?: BankAccount[] } = {};
  try {
    snapshot = row.transferJson ? JSON.parse(row.transferJson) : {};
  } catch {
    snapshot = {};
  }
  return {
    direction: snapshot.direction ?? (row.total <= row.amount ? 'subtract' : 'add'),
    unique_code: row.uniqueCode ?? Math.abs(row.amount - row.total),
    transfer_amount: row.total,
    accounts: snapshot.accounts ?? [],
    claimed_at: row.claimedAt,
    proof_url: row.proofUrl,
    payer_note: row.payerNote,
    reviewed_at: row.reviewedAt,
    review_note: row.reviewNote,
  };
}

export interface CreatePaymentCommand {
  app: AppRow;
  mode: PaymentMode;
  idempotencyKey: string;
  amount: number;
  reference: string;
  method: PaymentMethod;
  vaBank?: VaBank;
  provider?: ProviderName;
  description?: string;
  customer?: CustomerInput;
  returnUrl?: string;
  expiresIn?: number;
  /** Commerce linkage, set by checkouts and subscription renewals. */
  productId?: string;
  subscriptionId?: string;
  couponId?: string;
  discount?: number;
  /**
   * Treat `reference` as one order: refuse a second payment once it is paid, and reuse or
   * replace an open one instead of opening a parallel QR/VA. Set by POST /v1/payments.
   */
  guardReference?: boolean;
  /** Cancel open payments for this reference before creating the new one. */
  replacePending?: boolean;
}

function isStillOpen(row: PaymentRow, nowMs = Date.now()): boolean {
  if (row.status !== 'pending') return false;
  if (!row.expiresAt) return true;
  const expiresMs = Date.parse(row.expiresAt);
  return Number.isNaN(expiresMs) || expiresMs > nowMs;
}

/**
 * One order, one payment. Returns an open payment the app can keep showing, throws when the
 * order is already paid or has an open payment for a different method, and cancels open
 * payments first when the app asked to replace them.
 */
async function guardOrderReference(
  env: Env,
  db: RareDb,
  cmd: CreatePaymentCommand,
  fetchFn: FetchLike,
): Promise<PaymentRow | null> {
  const rows = await db
    .select()
    .from(payments)
    .where(and(eq(payments.appId, cmd.app.id), eq(payments.mode, cmd.mode), eq(payments.reference, cmd.reference)))
    .orderBy(desc(payments.createdAt));

  const paid = rows.find((row) => row.status === 'paid' && !row.duplicateOf);
  if (paid) {
    throw new RareApiError(
      409,
      'reference_already_paid',
      `Order "${cmd.reference}" is already paid by ${paid.id}. Use a new reference for a new order.`,
      { payment_id: paid.id },
    );
  }

  const open = rows.filter((row) => isStillOpen(row));
  if (open.length === 0) return null;

  if (!cmd.replacePending) {
    const same = open.find(
      (row) =>
        row.method === cmd.method &&
        row.amount === cmd.amount &&
        (cmd.method !== 'va' || !cmd.vaBank || row.vaBank === cmd.vaBank),
    );
    if (same) return same;
    const other = open[0]!;
    throw new RareApiError(
      409,
      'reference_has_pending_payment',
      `Order "${cmd.reference}" already has an open ${other.method} payment (${other.id}). ` +
        'Keep showing it, cancel it first, or send "replace_pending": true.',
      { payment_id: other.id, method: other.method },
    );
  }

  for (const row of open) {
    const result = await cancelPayment(env, db, row, fetchFn);
    if (result.status === 'paid') {
      throw new RareApiError(
        409,
        'reference_already_paid',
        `Order "${cmd.reference}" was just paid by ${row.id}. Use a new reference for a new order.`,
        { payment_id: row.id },
      );
    }
  }
  return null;
}

/**
 * Stops the app from offering this payment again. Piti and Sumopod have no cancel call, so the
 * old QR/VA may still be paid until it expires: that payment then turns paid with paid_late and
 * canceled_at set, and the app should refund or credit it.
 */
export async function cancelPayment(
  env: Env,
  db: RareDb,
  row: PaymentRow,
  fetchFn: FetchLike = fetch,
): Promise<PaymentRow> {
  if (row.status === 'canceled') return row;
  if (row.status !== 'pending') {
    throw new RareApiError(409, 'not_cancelable', `Payment is already "${row.status}".`, {
      status: row.status,
    });
  }
  if (row.provider === 'manual' && row.claimedAt) {
    throw new RareApiError(
      409,
      'transfer_claimed',
      'The buyer already said they transferred. Approve or reject the transfer instead.',
    );
  }

  let current = row;
  if (row.provider === 'piti' || row.provider === 'sumopod') {
    // Catch a payment that landed before the cancel did.
    try {
      await syncPaymentFromProvider(env, db, row, 'check', fetchFn);
      current = (await db.select().from(payments).where(eq(payments.id, row.id)).get()) ?? row;
    } catch {
      current = row;
    }
    if (current.status !== 'pending') return current;
  }

  return applyProviderUpdate(env, db, current, { status: 'canceled' }, fetchFn, {
    inlineDelivery: !env.WEBHOOK_QUEUE,
  });
}

export async function createPayment(
  env: Env,
  db: RareDb,
  cmd: CreatePaymentCommand,
  fetchFn: FetchLike = fetch,
): Promise<{ payment: NormalizedPayment; created: boolean }> {
  const existing = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.appId, cmd.app.id),
        eq(payments.mode, cmd.mode),
        eq(payments.idempotencyKey, cmd.idempotencyKey),
      ),
    )
    .get();

  if (existing) {
    return { payment: serializePayment(existing), created: false };
  }

  if (cmd.guardReference) {
    const reusable = await guardOrderReference(env, db, cmd, fetchFn);
    if (reusable) return { payment: serializePayment(reusable), created: false };
  }

  if (cmd.method === 'bank_transfer') {
    const saved = await createManualTransferPayment(env, db, cmd, fetchFn);
    return { payment: serializePayment(saved), created: true };
  }

  const chosenProvider = resolveProvider({
    app: {
      defaultProvider: cmd.app.defaultProvider,
      allowPitiVaFallback: Boolean(cmd.app.allowPitiVaFallback),
    },
    method: cmd.method,
    requestedProvider: cmd.provider,
  });

  const adapter = getAdapter(chosenProvider);
  const providerResult = await adapter.createPayment(
    env,
    {
      mode: cmd.mode,
      idempotencyKey: `${cmd.app.slug}:${cmd.mode}:${cmd.idempotencyKey}`,
      reference: cmd.reference,
      method: cmd.method,
      vaBank: cmd.vaBank,
      amount: cmd.amount,
      description: cmd.description,
      customer: cmd.customer,
      returnUrl: cmd.returnUrl,
      expiresIn: cmd.expiresIn,
    },
    fetchFn,
  );

  const now = new Date().toISOString();
  const id = createPrefixedId('pay');

  const row: typeof payments.$inferInsert = {
    id,
    appId: cmd.app.id,
    mode: cmd.mode,
    provider: chosenProvider,
    providerPaymentId: providerResult.providerPaymentId || id,
    idempotencyKey: cmd.idempotencyKey,
    reference: cmd.reference,
    method: cmd.method,
    vaBank: cmd.vaBank ?? providerResult.va?.bank ?? null,
    status: providerResult.status,
    paidLate: providerResult.paidLate ? 1 : 0,
    currency: 'IDR',
    amount: providerResult.amount || cmd.amount,
    fee: providerResult.fee,
    total: providerResult.total || cmd.amount,
    net: providerResult.net,
    feePayer: providerResult.feePayer,
    description: cmd.description ?? null,
    customerJson: cmd.customer ? JSON.stringify(cmd.customer) : null,
    returnUrl: cmd.returnUrl ?? null,
    qrisContent: providerResult.qris?.content ?? null,
    qrisExpiresAt: providerResult.qris?.expiresAt ?? null,
    vaBankName: providerResult.va?.bankName ?? null,
    vaNumber: providerResult.va?.number ?? null,
    cardUrl: providerResult.card?.checkoutUrl ?? null,
    providerCheckoutUrl: providerResult.providerCheckoutUrl ?? null,
    rawProviderJson: JSON.stringify(providerResult.raw),
    expiresAt: providerResult.expiresAt ?? null,
    paidAt: providerResult.paidAt ?? null,
    productId: cmd.productId ?? null,
    subscriptionId: cmd.subscriptionId ?? null,
    couponId: cmd.couponId ?? null,
    discount: cmd.discount ?? 0,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(payments).values(row);

  const saved = await db.select().from(payments).where(eq(payments.id, id)).get();
  if (!saved) {
    throw new RareApiError(500, 'db_write_failed', 'Failed to persist payment record.');
  }

  return { payment: serializePayment(saved), created: true };
}

export async function getAppPayment(
  db: RareDb,
  appId: string,
  mode: PaymentMode,
  paymentId: string,
): Promise<PaymentRow> {
  const row = await db
    .select()
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.appId, appId), eq(payments.mode, mode)))
    .get();

  if (!row) {
    throw new RareApiError(404, 'payment_not_found', `Payment "${paymentId}" was not found.`);
  }
  return row;
}

export async function syncPaymentFromProvider(
  env: Env,
  db: RareDb,
  row: PaymentRow,
  action: 'check' | 'refresh_qris',
  fetchFn: FetchLike = fetch,
): Promise<NormalizedPayment> {
  if (row.provider === 'rare') {
    if (action === 'refresh_qris') {
      throw new RareApiError(409, 'not_qris', 'Only QRIS payments can refresh QR codes.');
    }
    return serializePayment(row);
  }

  if (row.provider === 'manual') {
    if (action === 'refresh_qris') {
      throw new RareApiError(409, 'not_qris', 'Only QRIS payments can refresh QR codes.');
    }
    // No upstream to poll: status changes come from owner review or expiry.
    if (row.status === 'pending') await expireStaleManualTransfers(env, db, fetchFn);
    const fresh = await db.select().from(payments).where(eq(payments.id, row.id)).get();
    return serializePayment(fresh ?? row);
  }

  if (action === 'refresh_qris') {
    if (row.method !== 'qris') {
      throw new RareApiError(409, 'not_qris', 'Only QRIS payments can refresh QR codes.');
    }
    if (row.status !== 'pending') {
      throw new RareApiError(409, 'not_payable', `Payment is already "${row.status}".`);
    }
    if (row.provider !== 'piti') {
      return serializePayment(row);
    }
  }

  const adapter = getAdapter(row.provider);
  let updatedResult: ProviderPaymentResult;

  if (action === 'refresh_qris' && adapter.refreshQris) {
    updatedResult = await adapter.refreshQris(env, row.mode, row.providerPaymentId, fetchFn);
  } else if (action === 'check' && adapter.checkPayment) {
    updatedResult = await adapter.checkPayment(env, row.mode, row.providerPaymentId, fetchFn);
  } else {
    updatedResult = await adapter.getPayment(env, row.mode, row.providerPaymentId, fetchFn);
  }

  const updated = await applyProviderUpdate(env, db, row, updatedResult, fetchFn);
  return serializePayment(updated);
}

export async function applyProviderUpdate(
  env: Env,
  db: RareDb,
  existing: PaymentRow,
  update: Partial<ProviderPaymentResult> & { status: PaymentStatus },
  fetchFn: FetchLike = fetch,
  options?: { dispatchWebhook?: boolean; inlineDelivery?: boolean },
): Promise<PaymentRow> {
  const prevStatus = existing.status;
  let nextStatus = update.status;

  if (prevStatus === 'paid' && nextStatus !== 'refunded') {
    nextStatus = 'paid';
  }
  // A canceled payment only moves again if the buyer pays it anyway.
  if (prevStatus === 'canceled' && nextStatus !== 'paid') {
    nextStatus = 'canceled';
  }

  const paidLate =
    Boolean(existing.paidLate) ||
    Boolean(update.paidLate) ||
    ((prevStatus === 'expired' || prevStatus === 'canceled') && nextStatus === 'paid');

  const now = new Date().toISOString();
  const paidAt =
    nextStatus === 'paid' ? (update.paidAt ?? existing.paidAt ?? now) : existing.paidAt;
  const closesCheckout = nextStatus === 'paid' || nextStatus === 'canceled';

  // Renewals reuse the subscription id as reference, so only one-off orders are compared.
  let duplicateOf = existing.duplicateOf;
  if (prevStatus !== 'paid' && nextStatus === 'paid' && !existing.subscriptionId && !duplicateOf) {
    const firstPaid = await db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.appId, existing.appId),
          eq(payments.mode, existing.mode),
          eq(payments.reference, existing.reference),
          eq(payments.status, 'paid'),
          ne(payments.id, existing.id),
        ),
      )
      .orderBy(asc(payments.paidAt))
      .get();
    duplicateOf = firstPaid?.id ?? null;
  }

  await db
    .update(payments)
    .set({
      status: nextStatus,
      paidLate: paidLate ? 1 : 0,
      canceledAt: nextStatus === 'canceled' && prevStatus !== 'canceled' ? now : existing.canceledAt,
      duplicateOf,
      fee: update.fee ?? existing.fee,
      total: update.total ?? existing.total,
      net: update.net ?? existing.net,
      qrisContent:
        closesCheckout
          ? null
          : update.qris !== undefined
            ? (update.qris?.content ?? null)
            : existing.qrisContent,
      qrisExpiresAt:
        closesCheckout
          ? null
          : update.qris !== undefined
            ? (update.qris?.expiresAt ?? null)
            : existing.qrisExpiresAt,
      expiresAt: update.expiresAt !== undefined ? update.expiresAt : existing.expiresAt,
      paidAt,
      rawProviderJson: update.raw ? JSON.stringify(update.raw) : existing.rawProviderJson,
      updatedAt: now,
    })
    .where(eq(payments.id, existing.id));

  const refreshed = await db.select().from(payments).where(eq(payments.id, existing.id)).get();
  if (!refreshed) {
    throw new RareApiError(500, 'db_read_failed', 'Failed to reload updated payment.');
  }

  if (
    prevStatus !== 'paid' &&
    nextStatus === 'paid' &&
    !refreshed.duplicateOf &&
    (refreshed.subscriptionId || refreshed.couponId)
  ) {
    await onCommercePaymentPaid(env, db, refreshed, fetchFn);
  }

  const shouldNotify =
    options?.dispatchWebhook !== false &&
    prevStatus !== nextStatus &&
    ['paid', 'expired', 'failed', 'refunded', 'canceled'].includes(nextStatus);

  if (shouldNotify) {
    const appRow = await db.select().from(apps).where(eq(apps.id, refreshed.appId)).get();
    if (appRow && appRow.webhookUrl) {
      await enqueueAppWebhook(
        env,
        db,
        {
          app: appRow,
          mode: refreshed.mode,
          eventType: `payment.${nextStatus}`,
          payment: serializePayment(refreshed),
        },
        { inline: options?.inlineDelivery, fetchFn },
      );
    }
  }

  return refreshed;
}

export async function simulatePaymentOutcome(
  env: Env,
  db: RareDb,
  row: PaymentRow,
  outcome: 'paid' | 'expired' | 'failed',
  fetchFn: FetchLike = fetch,
): Promise<NormalizedPayment> {
  if (row.mode !== 'test') {
    throw new RareApiError(400, 'test_mode_only', 'Simulation is only available in test mode.');
  }
  if (row.status === 'paid' && outcome !== 'paid') {
    throw new RareApiError(409, 'already_paid', 'A paid payment cannot transition to another state.');
  }

  const adapter = row.provider === 'piti' ? getAdapter('piti') : null;
  if (adapter && outcome === 'paid' && adapter.simulatePayment && adapter.isConfigured(env, 'test')) {
    try {
      const upstream = await adapter.simulatePayment(env, 'test', row.providerPaymentId, fetchFn);
      const updated = await applyProviderUpdate(env, db, row, upstream, fetchFn, {
        inlineDelivery: !env.WEBHOOK_QUEUE,
      });
      return serializePayment(updated);
    } catch {
      // Fallback to local sandbox state transition when Piti sandbox is offline or unreachable
    }
  }

  const updated = await applyProviderUpdate(
    env,
    db,
    row,
    {
      status: outcome,
      paidAt: outcome === 'paid' ? new Date().toISOString() : null,
    },
    fetchFn,
    { inlineDelivery: !env.WEBHOOK_QUEUE },
  );

  return serializePayment(updated);
}

export async function listAppPayments(
  db: RareDb,
  appId: string,
  mode: PaymentMode,
  limit = 50,
): Promise<NormalizedPayment[]> {
  const rows = await db
    .select()
    .from(payments)
    .where(and(eq(payments.appId, appId), eq(payments.mode, mode)))
    .orderBy(desc(payments.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));

  return rows.map(serializePayment);
}
