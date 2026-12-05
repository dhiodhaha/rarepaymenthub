import { RareApiError } from '../lib/errors';
import {
  VA_BANKS,
  type Env,
  type PaymentMode,
  type PaymentStatus,
  type VaBank,
} from '../types/env';
import type {
  FetchLike,
  ProviderAdapter,
  ProviderCreatePaymentInput,
  ProviderMethodsSnapshot,
  ProviderPaymentResult,
} from './types';

const VA_BANK_LABELS: Record<VaBank, string> = {
  mandiri: 'Bank Mandiri',
  bri: 'BRI',
  bni: 'BNI',
  bsi: 'BSI',
  cimb: 'CIMB Niaga',
  permata: 'Permata',
  maybank: 'Maybank',
  danamon: 'Danamon',
};

function getApiKey(env: Env, mode: PaymentMode): string | undefined {
  const key = mode === 'live' ? env.SUMOPOD_LIVE_API_KEY : env.SUMOPOD_SANDBOX_API_KEY;
  return key?.trim() || undefined;
}

function getBaseUrl(env: Env, mode: PaymentMode): string {
  const raw =
    mode === 'live'
      ? (env.SUMOPOD_LIVE_URL ?? 'https://api-pay.sumopod.com')
      : (env.SUMOPOD_SANDBOX_URL ?? 'https://api-pay-sandbox.sumopod.com');
  return raw.replace(/\/$/, '');
}

function mapSumopodStatus(status: unknown): PaymentStatus {
  switch (String(status ?? '').toLowerCase()) {
    case 'completed':
    case 'paid':
    case 'succeeded':
    case 'settled':
      return 'paid';
    case 'expired':
      return 'expired';
    case 'failed':
    case 'cancelled':
    case 'canceled':
      return 'failed';
    case 'refunded':
      return 'refunded';
    default:
      return 'pending';
  }
}

function unwrapPayload(json: Record<string, unknown>): Record<string, unknown> {
  if (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
    return json.data as Record<string, unknown>;
  }
  return json;
}

function mapSumopodPayment(raw: Record<string, unknown>, fallbackAmount = 0): ProviderPaymentResult {
  const data = unwrapPayload(raw);
  const amount = Number(data.amount ?? fallbackAmount);
  const computedFee = Math.round(amount * 0.007) + 300;
  const fee = typeof data.fee === 'number' ? data.fee : computedFee;
  const total = typeof data.total_amount === 'number' ? data.total_amount : amount;
  const net = typeof data.net_amount === 'number' ? data.net_amount : total - fee;

  const paymentCode =
    typeof data.payment_code === 'string'
      ? data.payment_code
      : typeof data.qr_string === 'string'
        ? data.qr_string
        : null;

  const linkUrl =
    typeof data.payment_link_url === 'string'
      ? data.payment_link_url
      : typeof data.checkout_url === 'string'
        ? data.checkout_url
        : null;

  const expiresAt =
    typeof data.expires_at === 'string'
      ? data.expires_at
      : typeof data.expired_at === 'string'
        ? data.expired_at
        : null;

  return {
    provider: 'sumopod',
    providerPaymentId: String(data.payment_id ?? data.id ?? ''),
    status: mapSumopodStatus(data.status),
    amount,
    fee,
    total,
    net,
    feePayer: 'merchant',
    qris: paymentCode
      ? {
          content: paymentCode,
          expiresAt,
        }
      : null,
    va: null,
    card: null,
    providerCheckoutUrl: linkUrl,
    expiresAt,
    paidAt: typeof data.paid_at === 'string' ? data.paid_at : null,
    raw: data,
  };
}

async function sumopodRequest(
  env: Env,
  mode: PaymentMode,
  path: string,
  init: RequestInit,
  fetchFn: FetchLike = fetch,
): Promise<Record<string, unknown>> {
  const apiKey = getApiKey(env, mode);
  if (!apiKey) {
    throw new RareApiError(
      503,
      'provider_not_configured',
      `Sumopod ${mode} API key is not configured on api.buildwithrare.com.`,
    );
  }

  const res = await fetchFn(`${getBaseUrl(env, mode)}${path}`, {
    ...init,
    headers: {
      'X-Api-Key': apiKey,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { raw: text };
    }
  }

  if (!res.ok) {
    const msg = String(
      json.message ??
        (json.error && typeof json.error === 'object'
          ? (json.error as Record<string, unknown>).message
          : json.error) ??
        `Sumopod request failed with HTTP ${res.status}`,
    );
    const mappedStatus = res.status >= 400 && res.status < 500 ? (res.status as 400) : 502;
    throw new RareApiError(mappedStatus, 'sumopod_upstream_error', msg, {
      provider: 'sumopod',
      upstream_status: res.status,
    });
  }

  return json;
}

export const sumopodAdapter: ProviderAdapter = {
  name: 'sumopod',

  isConfigured(env, mode) {
    return Boolean(getApiKey(env, mode));
  },

  async getMethods(env, mode, amount): Promise<ProviderMethodsSnapshot> {
    const configured = Boolean(getApiKey(env, mode));
    const outOfRange = amount !== null && (amount < 1000 || amount > 10_000_000);
    const fee = amount !== null ? Math.round(amount * 0.007) + 300 : null;

    return {
      qris: {
        method: 'qris',
        code: 'qris',
        label: 'QRIS',
        provider: 'sumopod',
        ux: 'redirect',
        available: configured && !outOfRange,
        unavailable_reason: !configured
          ? 'provider_not_configured'
          : outOfRange
            ? 'amount_out_of_range'
            : null,
        min_amount: 1000,
        max_amount: 10_000_000,
        fee,
        total: amount,
        net: amount !== null && fee !== null ? amount - fee : null,
        fee_payer: 'merchant',
      },
      vaBanks: VA_BANKS.map((bank) => ({
        method: 'va',
        code: bank,
        label: VA_BANK_LABELS[bank],
        provider: 'sumopod',
        ux: 'native_va',
        available: false,
        unavailable_reason: 'provider_unsupported',
        min_amount: 10_000,
        max_amount: 100_000_000,
        fee: null,
        total: null,
        net: null,
        fee_payer: 'merchant',
      })),
      card: {
        method: 'card',
        code: 'card',
        label: 'Kartu Kredit',
        provider: 'sumopod',
        ux: 'redirect',
        available: false,
        unavailable_reason: 'provider_unsupported',
        min_amount: 10_000,
        max_amount: null,
        fee: null,
        total: null,
        net: null,
        fee_payer: 'merchant',
      },
    };
  },

  async createPayment(env, input: ProviderCreatePaymentInput, fetchFn = fetch) {
    if (input.method !== 'qris') {
      throw new RareApiError(
        422,
        'method_not_supported_by_provider',
        `Sumopod Managed Payment currently supports QRIS only (requested: ${input.method}).`,
      );
    }

    const body: Record<string, unknown> = {
      order_id: input.reference,
      amount: input.amount,
      currency: 'IDR',
      payment_method_type_code: 'QRIS',
    };
    if (input.description) body.description = input.description;
    if (input.returnUrl) {
      body.success_return_url = input.returnUrl;
      body.cancel_return_url = input.returnUrl;
    }

    const raw = await sumopodRequest(
      env,
      input.mode,
      '/api/v1/payments',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      fetchFn,
    );
    return mapSumopodPayment(raw, input.amount);
  },

  async getPayment(env, mode, providerPaymentId, fetchFn = fetch) {
    const raw = await sumopodRequest(
      env,
      mode,
      `/api/v1/payments/${encodeURIComponent(providerPaymentId)}`,
      { method: 'GET' },
      fetchFn,
    );
    return mapSumopodPayment(raw);
  },
};
