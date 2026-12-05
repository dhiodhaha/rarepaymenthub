import { RareApiError } from '../lib/errors';
import {
  VA_BANKS,
  type Env,
  type FeePayer,
  type MethodAvailabilityItem,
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
  const key = mode === 'live' ? env.PITI_LIVE_API_KEY : env.PITI_TEST_API_KEY;
  return key?.trim() || undefined;
}

function getBaseUrl(env: Env): string {
  return (env.PITI_BASE_URL ?? 'https://pay.piti.id').replace(/\/$/, '');
}

function mapPitiStatus(status: unknown): PaymentStatus {
  switch (String(status ?? '').toLowerCase()) {
    case 'paid':
    case 'completed':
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

function mapPitiPayment(raw: Record<string, unknown>): ProviderPaymentResult {
  const amount = Number(raw.amount ?? 0);
  const fee = Number(raw.fee ?? 0);
  const total = Number(raw.total ?? amount);
  const net = Number(raw.net ?? total - fee);
  const feePayer: FeePayer = raw.fee_payer === 'customer' ? 'customer' : 'merchant';

  const qrisObj =
    raw.qris && typeof raw.qris === 'object' ? (raw.qris as Record<string, unknown>) : null;
  const vaObj =
    raw.va && typeof raw.va === 'object' ? (raw.va as Record<string, unknown>) : null;
  const cardObj =
    raw.card && typeof raw.card === 'object' ? (raw.card as Record<string, unknown>) : null;

  const checkoutUrl = typeof raw.checkout_url === 'string' ? raw.checkout_url : null;
  const method = String(raw.method ?? '').toLowerCase();

  return {
    provider: 'piti',
    providerPaymentId: String(raw.id ?? ''),
    status: mapPitiStatus(raw.status),
    paidLate: Boolean(raw.paid_late),
    amount,
    fee,
    total,
    net,
    feePayer,
    qris:
      qrisObj && typeof qrisObj.content === 'string'
        ? {
            content: qrisObj.content,
            expiresAt: typeof qrisObj.expires_at === 'string' ? qrisObj.expires_at : null,
          }
        : null,
    va:
      vaObj && typeof vaObj.number === 'string'
        ? {
            bank: String(vaObj.bank ?? ''),
            bankName: String(vaObj.bank_name ?? vaObj.bank ?? ''),
            number: vaObj.number,
          }
        : null,
    card:
      method === 'card' && (typeof cardObj?.url === 'string' || checkoutUrl)
        ? {
            checkoutUrl:
              typeof cardObj?.url === 'string' ? cardObj.url : (checkoutUrl ?? ''),
          }
        : null,
    providerCheckoutUrl: checkoutUrl,
    expiresAt: typeof raw.expires_at === 'string' ? raw.expires_at : null,
    paidAt: typeof raw.paid_at === 'string' ? raw.paid_at : null,
    raw,
  };
}

async function pitiRequest(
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
      `Piti ${mode} API key is not configured on api.buildwithrare.com.`,
    );
  }

  const res = await fetchFn(`${getBaseUrl(env)}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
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
    const errObj =
      json.error && typeof json.error === 'object'
        ? (json.error as Record<string, unknown>)
        : json;
    const upstreamCode = String(errObj.code ?? json.code ?? 'piti_upstream_error');
    const upstreamMsg = String(
      errObj.message ?? json.message ?? `Piti request failed with HTTP ${res.status}`,
    );
    const mappedStatus = res.status >= 400 && res.status < 500 ? (res.status as 400) : 502;
    throw new RareApiError(mappedStatus, upstreamCode, upstreamMsg, {
      provider: 'piti',
      upstream_status: res.status,
    });
  }

  return json;
}

function unconfiguredSnapshot(reason: string): ProviderMethodsSnapshot {
  return {
    qris: {
      method: 'qris',
      code: 'qris',
      label: 'QRIS',
      provider: 'piti',
      ux: 'native_qr',
      available: false,
      unavailable_reason: reason,
      min_amount: 1000,
      max_amount: 10_000_000,
      fee: null,
      total: null,
      net: null,
      fee_payer: 'merchant',
    },
    vaBanks: VA_BANKS.map((bank) => ({
      method: 'va',
      code: bank,
      label: VA_BANK_LABELS[bank],
      provider: 'piti',
      ux: 'native_va',
      available: false,
      unavailable_reason: reason,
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
      provider: 'piti',
      ux: 'redirect',
      available: false,
      unavailable_reason: reason,
      min_amount: 10_000,
      max_amount: null,
      fee: null,
      total: null,
      net: null,
      fee_payer: 'merchant',
    },
  };
}

function parsePitiMethodsResponse(
  raw: Record<string, unknown>,
  amount: number | null,
): ProviderMethodsSnapshot {
  const defaultQrisFee = amount !== null ? (amount <= 100_000 ? 0 : Math.round(amount * 0.007)) : null;

  const list: Array<Record<string, unknown>> = Array.isArray(raw.methods)
    ? (raw.methods as Array<Record<string, unknown>>)
    : Array.isArray(raw.data)
      ? (raw.data as Array<Record<string, unknown>>)
      : [];

  const qrisEntry =
    (raw.qris && typeof raw.qris === 'object' ? (raw.qris as Record<string, unknown>) : null) ??
    list.find((m) => String(m.method ?? m.type ?? m.code ?? '').toLowerCase() === 'qris') ??
    null;

  const cardEntry =
    (raw.card && typeof raw.card === 'object' ? (raw.card as Record<string, unknown>) : null) ??
    list.find((m) => String(m.method ?? m.type ?? m.code ?? '').toLowerCase() === 'card') ??
    null;

  const rawVaList: Array<Record<string, unknown>> = Array.isArray(raw.va)
    ? (raw.va as Array<Record<string, unknown>>)
    : raw.va && typeof raw.va === 'object' && Array.isArray((raw.va as Record<string, unknown>).banks)
      ? ((raw.va as Record<string, unknown>).banks as Array<Record<string, unknown>>)
      : list.filter((m) => String(m.method ?? m.type ?? '').toLowerCase() === 'va');

  const qrisAvailable = qrisEntry ? Boolean(qrisEntry.available ?? true) : true;
  const qrisOutOfRange = amount !== null && (amount < 1000 || amount > 10_000_000);
  const qrisFee =
    typeof qrisEntry?.fee === 'number' ? qrisEntry.fee : defaultQrisFee;

  const qris: MethodAvailabilityItem = {
    method: 'qris',
    code: 'qris',
    label: 'QRIS',
    provider: 'piti',
    ux: 'native_qr',
    available: qrisAvailable && !qrisOutOfRange,
    unavailable_reason: qrisOutOfRange
      ? 'amount_out_of_range'
      : qrisAvailable
        ? null
        : String(qrisEntry?.unavailable_reason ?? 'disabled'),
    min_amount: Number(qrisEntry?.min_amount ?? 1000),
    max_amount: Number(qrisEntry?.max_amount ?? 10_000_000),
    fee: qrisFee,
    total: typeof qrisEntry?.total === 'number' ? qrisEntry.total : amount,
    net:
      typeof qrisEntry?.net === 'number'
        ? qrisEntry.net
        : amount !== null && qrisFee !== null
          ? amount - qrisFee
          : null,
    fee_payer: 'merchant',
  };

  const vaBanks: MethodAvailabilityItem[] = VA_BANKS.map((bank) => {
    const entry = rawVaList.find(
      (b) => String(b.bank ?? b.va_bank ?? b.code ?? '').toLowerCase() === bank,
    );
    const baseAvailable = entry ? Boolean(entry.available ?? false) : false;
    const fee =
      typeof entry?.fee === 'number'
        ? entry.fee
        : bank === 'mandiri' || bank === 'bsi'
          ? 4000
          : 3000;
    const feePayer: FeePayer = entry?.fee_payer === 'customer' ? 'customer' : 'merchant';
    const total =
      typeof entry?.total === 'number'
        ? entry.total
        : amount !== null
          ? feePayer === 'customer'
            ? amount + fee
            : amount
          : null;
    const outOfRange = total !== null && (total < 10_000 || total > 100_000_000);

    return {
      method: 'va',
      code: bank,
      label: String(entry?.bank_name ?? entry?.name ?? VA_BANK_LABELS[bank]),
      provider: 'piti',
      ux: 'native_va',
      available: baseAvailable && !outOfRange,
      unavailable_reason: outOfRange
        ? 'amount_out_of_range'
        : baseAvailable
          ? null
          : String(entry?.unavailable_reason ?? 'disabled'),
      min_amount: Number(entry?.min_amount ?? 10_000),
      max_amount: Number(entry?.max_amount ?? 100_000_000),
      fee,
      total,
      net:
        typeof entry?.net === 'number'
          ? entry.net
          : amount !== null
            ? feePayer === 'customer'
              ? amount
              : amount - fee
            : null,
      fee_payer: feePayer,
    };
  });

  const cardBaseAvailable = cardEntry ? Boolean(cardEntry.available ?? false) : false;
  const cardFee =
    typeof cardEntry?.fee === 'number'
      ? cardEntry.fee
      : amount !== null
        ? Math.round(amount * 0.028) + 2500
        : null;
  const cardFeePayer: FeePayer = cardEntry?.fee_payer === 'customer' ? 'customer' : 'merchant';
  const cardOutOfRange = amount !== null && amount < 10_000;

  const card: MethodAvailabilityItem = {
    method: 'card',
    code: 'card',
    label: 'Kartu Kredit',
    provider: 'piti',
    ux: 'redirect',
    available: cardBaseAvailable && !cardOutOfRange,
    unavailable_reason: cardOutOfRange
      ? 'amount_out_of_range'
      : cardBaseAvailable
        ? null
        : String(cardEntry?.unavailable_reason ?? 'disabled'),
    min_amount: Number(cardEntry?.min_amount ?? 10_000),
    max_amount: typeof cardEntry?.max_amount === 'number' ? cardEntry.max_amount : null,
    fee: cardFee,
    total:
      typeof cardEntry?.total === 'number'
        ? cardEntry.total
        : amount !== null && cardFee !== null
          ? cardFeePayer === 'customer'
            ? amount + cardFee
            : amount
          : null,
    net:
      typeof cardEntry?.net === 'number'
        ? cardEntry.net
        : amount !== null && cardFee !== null
          ? cardFeePayer === 'customer'
            ? amount
            : amount - cardFee
          : null,
    fee_payer: cardFeePayer,
  };

  return { qris, vaBanks, card };
}

export const pitiAdapter: ProviderAdapter = {
  name: 'piti',

  isConfigured(env, mode) {
    return Boolean(getApiKey(env, mode));
  },

  async getMethods(env, mode, amount, fetchFn = fetch) {
    if (!getApiKey(env, mode)) {
      return unconfiguredSnapshot('provider_not_configured');
    }
    const qs = amount !== null ? `?amount=${encodeURIComponent(String(amount))}` : '';
    try {
      const raw = await pitiRequest(env, mode, `/v1/methods${qs}`, { method: 'GET' }, fetchFn);
      return parsePitiMethodsResponse(raw, amount);
    } catch {
      return unconfiguredSnapshot('provider_unreachable');
    }
  },

  async createPayment(env, input: ProviderCreatePaymentInput, fetchFn = fetch) {
    const body: Record<string, unknown> = {
      amount: input.amount,
      reference: input.reference,
      method: input.method,
    };
    if (input.method === 'va') {
      if (!input.vaBank) {
        throw new RareApiError(400, 'invalid_request', 'va_bank is required when method is va.');
      }
      body.va_bank = input.vaBank;
    }
    if (input.description) body.description = input.description;
    if (input.returnUrl) body.return_url = input.returnUrl;
    if (input.expiresIn) body.expires_in = input.expiresIn;
    if (input.customer) body.customer = input.customer;

    const raw = await pitiRequest(
      env,
      input.mode,
      '/v1/payments',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': input.idempotencyKey },
        body: JSON.stringify(body),
      },
      fetchFn,
    );
    return mapPitiPayment(raw);
  },

  async getPayment(env, mode, providerPaymentId, fetchFn = fetch) {
    const raw = await pitiRequest(
      env,
      mode,
      `/v1/payments/${encodeURIComponent(providerPaymentId)}`,
      { method: 'GET' },
      fetchFn,
    );
    return mapPitiPayment(raw);
  },

  async checkPayment(env, mode, providerPaymentId, fetchFn = fetch) {
    const raw = await pitiRequest(
      env,
      mode,
      `/v1/payments/${encodeURIComponent(providerPaymentId)}/check`,
      { method: 'POST' },
      fetchFn,
    );
    return mapPitiPayment(raw);
  },

  async refreshQris(env, mode, providerPaymentId, fetchFn = fetch) {
    const raw = await pitiRequest(
      env,
      mode,
      `/v1/payments/${encodeURIComponent(providerPaymentId)}/qris`,
      { method: 'POST' },
      fetchFn,
    );
    return mapPitiPayment(raw);
  },

  async simulatePayment(env, mode, providerPaymentId, fetchFn = fetch) {
    if (mode !== 'test') {
      throw new RareApiError(400, 'test_mode_only', 'Payment simulation is only allowed in test mode.');
    }
    const raw = await pitiRequest(
      env,
      mode,
      `/v1/payments/${encodeURIComponent(providerPaymentId)}/simulate`,
      { method: 'POST' },
      fetchFn,
    );
    return mapPitiPayment(raw);
  },
};
