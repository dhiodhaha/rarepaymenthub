export type PaymentMode = 'test' | 'live';
/** Gateway a project routes QRIS/VA/card through. */
export type ProviderName = 'piti' | 'sumopod';
/** Who processed a payment: a gateway, or the hub itself for manual bank transfers. */
/** 'rare' = completed by the hub itself (free checkout), no gateway involved. */
export type PaymentProvider = ProviderName | 'manual' | 'rare';
export type PaymentMethod = 'qris' | 'va' | 'card' | 'bank_transfer' | 'free';
export type PaymentDisplayMode = 'native_qr' | 'native_va' | 'native_manual_transfer' | 'redirect' | 'none';
export type TransferDirection = 'subtract' | 'add';

export interface BankAccount {
  bank: string;
  bank_name: string;
  account_number: string;
  account_name: string;
}

export interface BankTransferDetails {
  direction: TransferDirection;
  unique_code: number;
  /** Exact amount the buyer must transfer (amount -/+ unique_code). */
  transfer_amount: number;
  accounts: BankAccount[];
  claimed_at: string | null;
  proof_url: string | null;
  payer_note: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface ManualTransferSettings {
  enabled: boolean;
  direction: TransferDirection;
  max_code: number;
  min_amount: number;
  /** Seconds before an unpaid transfer expires. */
  expires_in: number;
  accounts: BankAccount[];
}

export type ManualTransferOverride = Partial<ManualTransferSettings>;

export interface TelegramStatus {
  /** settings = connected from this page; env = legacy Worker secrets; null = off. */
  source: 'settings' | 'env' | null;
  bot_username: string | null;
  chat_linked: boolean;
  pairing_link: string | null;
  webhook_url: string | null;
}

export const MANUAL_TRANSFER_LIMITS = {
  max_code: { min: 9, max: 9999 },
  min_amount: { min: 1000 },
  expires_in: { min: 900, max: 86400 },
  accounts: { max: 5 },
} as const;
export type ConnectionState =
  | 'connected_live'
  | 'sandbox_ready'
  | 'webhook_error'
  | 'pending_setup';

export interface AdminSession {
  authenticated: boolean;
  method: 'cf_access' | 'admin_token';
  email: string | null;
  encryption_enabled: boolean;
  cf_access_enabled: boolean;
}

export interface OneTimeSecrets {
  test_api_key?: string;
  live_api_key?: string;
  webhook_secret?: string;
}

export interface AdminApp {
  id: string;
  slug: string;
  name: string;
  app_url: string | null;
  detected_stack: string | null;
  default_provider: ProviderName;
  allow_piti_va_fallback: boolean;
  webhook_url: string | null;
  /** Per-project override of the global manual transfer settings, or null to follow them. */
  manual_transfer: ManualTransferOverride | null;
  enabled: boolean;
  connection_state: ConnectionState;
  test_api_key_hint: string;
  live_api_key_hint: string;
  webhook_secret_hint: string;
  last_api_call_at: string | null;
  last_mode_seen: PaymentMode | null;
  last_webhook_ok_at: string | null;
  last_webhook_status: number | null;
  last_webhook_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminPayment {
  id: string;
  app_id: string;
  app_name: string;
  app_slug: string;
  mode: PaymentMode;
  provider: PaymentProvider;
  provider_payment_id: string;
  reference: string;
  method: PaymentMethod;
  display_mode?: PaymentDisplayMode;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'canceled';
  paid_late: boolean;
  /** Canceled by the app; if it is paid anyway, refund it. */
  canceled_at?: string | null;
  /** The order was already paid by this payment: refund this one. */
  duplicate_of?: string | null;
  amount: number;
  fee: number;
  total: number;
  net: number;
  fee_payer: 'merchant' | 'customer';
  description: string | null;
  customer: { name?: string; email?: string; phone?: string } | null;
  qris: { content: string; expires_at: string | null; refreshable: boolean } | null;
  va: { bank: string; bank_name: string; number: string } | null;
  card: { checkout_url: string } | null;
  bank_transfer?: BankTransferDetails | null;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface AdminDelivery {
  id: string;
  app_id: string;
  app_name: string;
  payment_id: string | null;
  mode: PaymentMode;
  event_id: string;
  event_type: string;
  target_url: string;
  payload_json: string;
  status: 'queued' | 'succeeded' | 'failed';
  attempts: number;
  http_status: number | null;
  response_body: string | null;
  error_message: string | null;
  duration_ms: number | null;
  created_at: string;
  last_attempt_at: string | null;
  delivered_at: string | null;
}

export interface AdminOverview {
  mode: PaymentMode;
  stats: {
    total_apps: number;
    connected_apps: number;
    volume_idr: number;
    net_idr: number;
    failed_deliveries: number;
    payments: {
      all: number;
      paid: number;
      pending: number;
      expired: number;
      failed: number;
      refunded: number;
      canceled: number;
    };
  };
  analytics?: {
    series: Array<{ date: string; label: string; count: number; volume_idr: number }>;
    hourly_events: number[];
    by_project: Array<{
      id: string;
      name: string;
      slug: string;
      provider: ProviderName;
      count: number;
      volume_idr: number;
      paid_count: number;
    }>;
    by_provider: Array<{ code: string; label: string; count: number; volume_idr: number }>;
    by_method: Array<{ code: string; label: string; count: number; volume_idr: number }>;
  };
  providers: {
    piti: {
      test_configured: boolean;
      live_configured: boolean;
      test_webhook_secret_configured: boolean;
      live_webhook_secret_configured: boolean;
      inbound_webhook_test: string;
      inbound_webhook_live: string;
    };
    sumopod: {
      sandbox_configured: boolean;
      live_configured: boolean;
      sandbox_webhook_configured: boolean;
      live_webhook_configured: boolean;
      inbound_webhook_sandbox: string;
      inbound_webhook_live: string;
    };
  };
}

export interface PaymentCounts {
  all: number;
  paid: number;
  pending: number;
  expired: number;
  failed: number;
  refunded: number;
  canceled: number;
  /** Manual transfers waiting on the owner. Older hubs leave it out. */
  awaiting_review?: number;
}

export interface MethodAvailabilityItem {
  method: PaymentMethod;
  code: string;
  label: string;
  provider: PaymentProvider;
  ux?: PaymentDisplayMode;
  available: boolean;
  unavailable_reason: string | null;
  min_amount: number;
  max_amount: number | null;
  fee: number | null;
  total: number | null;
  net: number | null;
  fee_payer: 'merchant' | 'customer';
}

export interface ProviderMethodsCheck {
  mode: PaymentMode;
  amount: number | null;
  default_provider: ProviderName;
  allow_piti_va_fallback: boolean;
  methods: {
    qris: MethodAvailabilityItem;
    va: {
      available: boolean;
      unavailable_reason: string | null;
      provider: ProviderName;
      banks: MethodAvailabilityItem[];
    };
    card: MethodAvailabilityItem;
    bank_transfer?: MethodAvailabilityItem & { accounts: BankAccount[] };
  };
}

export type ProductInterval = 'one_time' | 'month' | 'year';

export interface AdminProduct {
  id: string;
  object: 'product';
  app_id: string;
  lookup_key: string;
  name: string;
  description: string | null;
  price: number;
  currency: 'IDR';
  interval: ProductInterval;
  interval_count: number;
  active: boolean;
  metadata: Record<string, string> | null;
  created_at: string;
  updated_at: string;
}

export interface ProductInput {
  lookup_key: string;
  name: string;
  description?: string | null;
  price: number;
  interval: ProductInterval;
  interval_count: number;
  active?: boolean;
}

/** Interval and lookup_key can't change after creation. */
export type ProductUpdate = Partial<{
  name: string;
  description: string | null;
  price: number;
  active: boolean;
  metadata: Record<string, string> | null;
}>;

export type CouponDuration = 'once' | 'forever';

export interface AdminCoupon {
  id: string;
  object: 'coupon';
  app_id: string;
  code: string;
  percent_off: number | null;
  amount_off: number | null;
  duration: CouponDuration;
  product_ids: string[] | null;
  max_redemptions: number | null;
  redeemed_count: number;
  expires_at: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CouponInput {
  code: string;
  percent_off?: number | null;
  amount_off?: number | null;
  duration: CouponDuration;
  product_ids?: string[] | null;
  max_redemptions?: number | null;
  expires_at?: string | null;
  active?: boolean;
}

export type CouponUpdate = Partial<{
  active: boolean;
  max_redemptions: number | null;
  expires_at: string | null;
}>;

export type SubscriptionStatus = 'incomplete' | 'active' | 'past_due' | 'canceled' | 'expired';

export interface Subscription {
  id: string;
  object: 'subscription';
  app_id: string;
  mode: PaymentMode;
  status: SubscriptionStatus;
  product_id: string;
  product: AdminProduct | null;
  customer_ref: string | null;
  customer: { name?: string; email?: string; phone?: string } | null;
  coupon_id: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  canceled_at: string | null;
  latest_payment_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminSubscription extends Subscription {
  app_name: string;
}

export interface MaintenanceReport {
  due: number;
  past_due: number;
  expired: number;
  canceled: number;
  abandoned: number;
}

const STORAGE_KEY = 'rare_pay_admin_token';

export function getStoredAdminToken(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredAdminToken(token: string) {
  try {
    if (token) localStorage.setItem(STORAGE_KEY, token);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export class AdminClient {
  constructor(private readonly token: string = '') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((init?.headers as Record<string, string> | undefined) ?? {}),
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const res = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj =
        json.error && typeof json.error === 'object'
          ? (json.error as Record<string, unknown>)
          : {};
      const message = String(errObj.message ?? `Request failed (${res.status})`);
      throw new Error(message);
    }
    return json as T;
  }

  getSession() {
    return this.request<AdminSession>('/admin/api/session');
  }

  getOverview(mode: PaymentMode) {
    return this.request<AdminOverview>(`/admin/api/overview?mode=${mode}`);
  }

  listApps() {
    return this.request<{ data: AdminApp[] }>('/admin/api/apps');
  }

  createApp(payload: {
    name: string;
    slug?: string;
    app_url?: string;
    webhook_url?: string;
    default_provider: ProviderName;
    allow_piti_va_fallback: boolean;
  }) {
    return this.request<{ data: AdminApp; one_time_secrets: OneTimeSecrets }>('/admin/api/apps', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateApp(
    id: string,
    payload: Partial<{
      name: string;
      app_url: string | null;
      webhook_url: string | null;
      default_provider: ProviderName;
      allow_piti_va_fallback: boolean;
      enabled: boolean;
      manual_transfer: ManualTransferOverride | null;
    }>,
  ) {
    return this.request<{ data: AdminApp }>(`/admin/api/apps/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  rotateAppKey(id: string, target: 'test' | 'live' | 'webhook') {
    return this.request<{ data: AdminApp; one_time_secrets: OneTimeSecrets }>(
      `/admin/api/apps/${id}/rotate-keys`,
      {
        method: 'POST',
        body: JSON.stringify({ target }),
      },
    );
  }

  testAppWebhook(id: string, mode: PaymentMode) {
    return this.request<{ data: AdminDelivery }>(
      `/admin/api/apps/${id}/test-webhook?mode=${mode}`,
      { method: 'POST' },
    );
  }

  deleteApp(id: string) {
    return this.request<{ deleted: boolean }>(`/admin/api/apps/${id}`, {
      method: 'DELETE',
    });
  }

  listPayments(params: {
    mode: PaymentMode;
    status?: string;
    app_id?: string;
    provider?: string;
    q?: string;
  }) {
    const qs = new URLSearchParams({ mode: params.mode });
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.app_id) qs.set('app_id', params.app_id);
    if (params.provider) qs.set('provider', params.provider);
    if (params.q) qs.set('q', params.q);
    return this.request<{
      counts: PaymentCounts;
      data: AdminPayment[];
    }>(`/admin/api/payments?${qs.toString()}`);
  }

  simulatePayment(id: string, outcome: 'paid' | 'expired' | 'failed' = 'paid') {
    return this.request<{ data: AdminPayment }>(`/admin/api/payments/${id}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ outcome }),
    });
  }

  reviewPayment(id: string, decision: 'approve' | 'reject', note?: string) {
    return this.request<{ data: AdminPayment }>(
      `/admin/api/payments/${id}/review?decision=${decision}`,
      {
        method: 'POST',
        body: JSON.stringify(note ? { note } : {}),
      },
    );
  }

  getManualTransferSettings() {
    return this.request<{ data: ManualTransferSettings; telegram: TelegramStatus }>(
      '/admin/api/settings/manual-transfer',
    );
  }

  saveManualTransferSettings(settings: ManualTransferSettings) {
    return this.request<{ data: ManualTransferSettings }>('/admin/api/settings/manual-transfer', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  }

  getTelegramSettings() {
    return this.request<{ data: TelegramStatus }>('/admin/api/settings/telegram');
  }

  connectTelegram(body: { bot_token?: string; chat_id?: string }) {
    return this.request<{ data: TelegramStatus }>('/admin/api/settings/telegram', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  disconnectTelegram() {
    return this.request<{ data: TelegramStatus }>('/admin/api/settings/telegram', { method: 'DELETE' });
  }

  listProducts(appId: string) {
    return this.request<{ data: AdminProduct[] }>(`/admin/api/apps/${appId}/products`);
  }

  createProduct(appId: string, payload: ProductInput) {
    return this.request<{ data: AdminProduct }>(`/admin/api/apps/${appId}/products`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateProduct(id: string, payload: ProductUpdate) {
    return this.request<{ data: AdminProduct }>(`/admin/api/products/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  listCoupons(appId: string) {
    return this.request<{ data: AdminCoupon[] }>(`/admin/api/apps/${appId}/coupons`);
  }

  createCoupon(appId: string, payload: CouponInput) {
    return this.request<{ data: AdminCoupon }>(`/admin/api/apps/${appId}/coupons`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateCoupon(id: string, payload: CouponUpdate) {
    return this.request<{ data: AdminCoupon }>(`/admin/api/coupons/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  listSubscriptions(params: { mode: PaymentMode; app_id?: string; status?: string }) {
    const qs = new URLSearchParams({ mode: params.mode });
    if (params.app_id) qs.set('app_id', params.app_id);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    return this.request<{ data: AdminSubscription[] }>(`/admin/api/subscriptions?${qs.toString()}`);
  }

  cancelSubscription(id: string, atPeriodEnd: boolean) {
    return this.request<{ data: Subscription }>(`/admin/api/subscriptions/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ at_period_end: atPeriodEnd }),
    });
  }

  runSubscriptionMaintenance() {
    return this.request<{ data: MaintenanceReport }>('/admin/api/subscriptions/maintenance', {
      method: 'POST',
    });
  }

  listDeliveries(params: { mode: PaymentMode; app_id?: string; errors_only?: boolean }) {
    const qs = new URLSearchParams({ mode: params.mode });
    if (params.app_id) qs.set('app_id', params.app_id);
    if (params.errors_only) qs.set('errors_only', '1');
    return this.request<{ data: AdminDelivery[] }>(`/admin/api/deliveries?${qs.toString()}`);
  }

  replayDelivery(id: string) {
    return this.request<{ data: AdminDelivery }>(`/admin/api/deliveries/${id}/replay`, {
      method: 'POST',
    });
  }

  checkProviderMethods(params: {
    mode: PaymentMode;
    provider: ProviderName;
    amount: number;
    allow_va_fallback: boolean;
  }) {
    const qs = new URLSearchParams({
      mode: params.mode,
      provider: params.provider,
      amount: String(params.amount),
      allow_va_fallback: params.allow_va_fallback ? '1' : '0',
    });
    return this.request<ProviderMethodsCheck>(`/admin/api/providers/methods?${qs.toString()}`);
  }
}

/** The admin UI is served by the hub itself, so its own origin is the hub's public URL. */
export const HUB_ORIGIN = window.location.origin;
export const HUB_HOST = window.location.host;
