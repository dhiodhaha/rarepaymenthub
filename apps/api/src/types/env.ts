export type PaymentMode = 'test' | 'live';
export type ProviderName = 'piti' | 'sumopod';
export type PaymentMethod = 'qris' | 'va' | 'card';
export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'refunded';
export type FeePayer = 'merchant' | 'customer';

export const VA_BANKS = [
  'mandiri',
  'bri',
  'bni',
  'bsi',
  'cimb',
  'permata',
  'maybank',
  'danamon',
] as const;

export type VaBank = (typeof VA_BANKS)[number];

export interface WebhookQueueMessage {
  deliveryId: string;
}

export interface Env {
  DB: D1Database;
  WEBHOOK_QUEUE?: Queue<WebhookQueueMessage>;
  ASSETS?: Fetcher;
  PUBLIC_BASE_URL?: string;
  PITI_BASE_URL?: string;
  SUMOPOD_SANDBOX_URL?: string;
  SUMOPOD_LIVE_URL?: string;
  ADMIN_TOKEN?: string;
  ENCRYPTION_KEY?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  ADMIN_ALLOWED_EMAILS?: string;
  PITI_TEST_API_KEY?: string;
  PITI_LIVE_API_KEY?: string;
  PITI_TEST_WEBHOOK_SECRET?: string;
  PITI_LIVE_WEBHOOK_SECRET?: string;
  SUMOPOD_SANDBOX_API_KEY?: string;
  SUMOPOD_LIVE_API_KEY?: string;
  SUMOPOD_SANDBOX_WEBHOOK_TOKEN?: string;
  SUMOPOD_LIVE_WEBHOOK_TOKEN?: string;
  SUMOPOD_SANDBOX_WEBHOOK_SECRET?: string;
  SUMOPOD_LIVE_WEBHOOK_SECRET?: string;
}

export interface CustomerInput {
  name?: string;
  email?: string;
  phone?: string;
}

export type PaymentDisplayMode = 'native_qr' | 'native_va' | 'redirect';

export interface NormalizedPayment {
  id: string;
  object: 'payment';
  app_id: string;
  mode: PaymentMode;
  provider: ProviderName;
  provider_payment_id: string;
  reference: string;
  method: PaymentMethod;
  display_mode: PaymentDisplayMode;
  checkout_url: string | null;
  status: PaymentStatus;
  paid_late: boolean;
  currency: 'IDR';
  amount: number;
  fee: number;
  total: number;
  net: number;
  fee_payer: FeePayer;
  description: string | null;
  customer: CustomerInput | null;
  return_url: string | null;
  qris: {
    content: string;
    expires_at: string | null;
    refreshable: boolean;
  } | null;
  va: {
    bank: string;
    bank_name: string;
    number: string;
  } | null;
  card: {
    checkout_url: string;
  } | null;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MethodAvailabilityItem {
  method: PaymentMethod;
  code: string;
  label: string;
  provider: ProviderName;
  ux: PaymentDisplayMode;
  available: boolean;
  unavailable_reason: string | null;
  min_amount: number;
  max_amount: number | null;
  fee: number | null;
  total: number | null;
  net: number | null;
  fee_payer: FeePayer;
}

export interface NormalizedMethodsResponse {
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
  };
}
