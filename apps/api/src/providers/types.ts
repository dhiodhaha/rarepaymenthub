import type {
  CustomerInput,
  Env,
  FeePayer,
  MethodAvailabilityItem,
  PaymentMethod,
  PaymentMode,
  PaymentStatus,
  ProviderName,
  VaBank,
} from '../types/env';

export interface ProviderCreatePaymentInput {
  mode: PaymentMode;
  idempotencyKey: string;
  reference: string;
  method: PaymentMethod;
  vaBank?: VaBank;
  amount: number;
  description?: string;
  customer?: CustomerInput;
  returnUrl?: string;
  expiresIn?: number;
}

export interface ProviderPaymentResult {
  provider: ProviderName;
  providerPaymentId: string;
  status: PaymentStatus;
  paidLate?: boolean;
  amount: number;
  fee: number;
  total: number;
  net: number;
  feePayer: FeePayer;
  qris?: {
    content: string;
    expiresAt: string | null;
  } | null;
  va?: {
    bank: string;
    bankName: string;
    number: string;
  } | null;
  card?: {
    checkoutUrl: string;
  } | null;
  providerCheckoutUrl?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  raw: Record<string, unknown>;
}

export interface ProviderMethodsSnapshot {
  qris: MethodAvailabilityItem;
  vaBanks: MethodAvailabilityItem[];
  card: MethodAvailabilityItem;
}

export type FetchLike = typeof fetch;

export interface ProviderAdapter {
  readonly name: ProviderName;
  isConfigured(env: Env, mode: PaymentMode): boolean;
  getMethods(
    env: Env,
    mode: PaymentMode,
    amount: number | null,
    fetchFn?: FetchLike,
  ): Promise<ProviderMethodsSnapshot>;
  createPayment(
    env: Env,
    input: ProviderCreatePaymentInput,
    fetchFn?: FetchLike,
  ): Promise<ProviderPaymentResult>;
  getPayment(
    env: Env,
    mode: PaymentMode,
    providerPaymentId: string,
    fetchFn?: FetchLike,
  ): Promise<ProviderPaymentResult>;
  checkPayment?(
    env: Env,
    mode: PaymentMode,
    providerPaymentId: string,
    fetchFn?: FetchLike,
  ): Promise<ProviderPaymentResult>;
  refreshQris?(
    env: Env,
    mode: PaymentMode,
    providerPaymentId: string,
    fetchFn?: FetchLike,
  ): Promise<ProviderPaymentResult>;
  simulatePayment?(
    env: Env,
    mode: PaymentMode,
    providerPaymentId: string,
    fetchFn?: FetchLike,
  ): Promise<ProviderPaymentResult>;
}
