export type PaymentMode = 'test' | 'live';
/** Gateway a project routes QRIS/VA/card through. */
export type ProviderName = 'piti' | 'sumopod';
/** Who processed a payment: a gateway, or the hub itself for manual bank transfers. */
/** 'rare' = completed by the hub itself (free checkout), no gateway involved. */
export type PaymentProvider = ProviderName | 'manual' | 'rare';
export type PaymentMethod = 'qris' | 'va' | 'card' | 'bank_transfer' | 'free';
export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'canceled';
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
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}

export interface CustomerInput {
  name?: string;
  email?: string;
  phone?: string;
}

export type PaymentDisplayMode = 'native_qr' | 'native_va' | 'native_manual_transfer' | 'redirect' | 'none';

export interface BankAccount {
  bank: string;
  bank_name: string;
  account_number: string;
  account_name: string;
}

export interface BankTransferDetails {
  direction: 'subtract' | 'add';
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

export interface NormalizedPayment {
  id: string;
  object: 'payment';
  app_id: string;
  mode: PaymentMode;
  provider: PaymentProvider;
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
  bank_transfer: BankTransferDetails | null;
  /** Set when the payment came from a product checkout or subscription renewal. */
  product_id: string | null;
  subscription_id: string | null;
  coupon_id: string | null;
  discount: number;
  /** When the app canceled this payment. A canceled payment can still turn paid if the buyer pays the old QR/VA. */
  canceled_at: string | null;
  /** Another payment for the same reference was already paid: do not fulfill again, refund this one. */
  duplicate_of: string | null;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MethodAvailabilityItem {
  method: PaymentMethod;
  code: string;
  label: string;
  provider: PaymentProvider;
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
    bank_transfer?: MethodAvailabilityItem & { accounts: BankAccount[] };
  };
}
