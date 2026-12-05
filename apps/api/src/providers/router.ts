import { RareApiError } from '../lib/errors';
import type {
  Env,
  NormalizedMethodsResponse,
  PaymentMethod,
  PaymentMode,
  ProviderName,
} from '../types/env';
import { pitiAdapter } from './piti';
import { sumopodAdapter } from './sumopod';
import type { FetchLike, ProviderAdapter } from './types';

export interface RoutingAppConfig {
  defaultProvider: ProviderName;
  allowPitiVaFallback: boolean;
}

export function getAdapter(provider: ProviderName): ProviderAdapter {
  return provider === 'piti' ? pitiAdapter : sumopodAdapter;
}

export function resolveProvider(params: {
  app: RoutingAppConfig;
  method: PaymentMethod;
  requestedProvider?: ProviderName;
}): ProviderName {
  const { app, method, requestedProvider } = params;

  if (requestedProvider) {
    if (requestedProvider === 'sumopod' && method !== 'qris') {
      throw new RareApiError(
        422,
        'method_not_supported_by_provider',
        `Provider "sumopod" does not support "${method}". Use "piti" or omit provider to allow routing.`,
      );
    }
    return requestedProvider;
  }

  if (method === 'qris') {
    return app.defaultProvider;
  }

  if (method === 'va') {
    if (app.defaultProvider === 'piti') return 'piti';
    if (app.allowPitiVaFallback) return 'piti';
    throw new RareApiError(
      422,
      'method_not_supported_by_provider',
      'Virtual Account is disabled because this project uses Sumopod with Piti VA fallback turned off.',
    );
  }

  if (app.defaultProvider === 'piti') {
    return 'piti';
  }
  throw new RareApiError(
    422,
    'method_not_supported_by_provider',
    'Credit Card is only available when the project provider is set to Piti.',
  );
}

export async function resolveAvailableMethods(params: {
  env: Env;
  app: RoutingAppConfig;
  mode: PaymentMode;
  amount: number | null;
  requestedProvider?: ProviderName;
  fetchFn?: FetchLike;
}): Promise<NormalizedMethodsResponse> {
  const { env, app, mode, amount, requestedProvider, fetchFn = fetch } = params;
  const primaryProvider = requestedProvider ?? app.defaultProvider;

  if (primaryProvider === 'piti') {
    const snap = await pitiAdapter.getMethods(env, mode, amount, fetchFn);
    const anyVaAvailable = snap.vaBanks.some((b) => b.available);
    return {
      mode,
      amount,
      default_provider: primaryProvider,
      allow_piti_va_fallback: app.allowPitiVaFallback,
      methods: {
        qris: snap.qris,
        va: {
          available: anyVaAvailable,
          unavailable_reason: anyVaAvailable
            ? null
            : (snap.vaBanks[0]?.unavailable_reason ?? 'disabled'),
          provider: 'piti',
          banks: snap.vaBanks,
        },
        card: snap.card,
      },
    };
  }

  const sumoSnap = await sumopodAdapter.getMethods(env, mode, amount, fetchFn);

  if (!requestedProvider && app.allowPitiVaFallback) {
    const pitiSnap = await pitiAdapter.getMethods(env, mode, amount, fetchFn);
    const anyVaAvailable = pitiSnap.vaBanks.some((b) => b.available);
    return {
      mode,
      amount,
      default_provider: primaryProvider,
      allow_piti_va_fallback: true,
      methods: {
        qris: sumoSnap.qris,
        va: {
          available: anyVaAvailable,
          unavailable_reason: anyVaAvailable
            ? null
            : (pitiSnap.vaBanks[0]?.unavailable_reason ?? 'disabled'),
          provider: 'piti',
          banks: pitiSnap.vaBanks,
        },
        card: sumoSnap.card,
      },
    };
  }

  return {
    mode,
    amount,
    default_provider: primaryProvider,
    allow_piti_va_fallback: app.allowPitiVaFallback,
    methods: {
      qris: sumoSnap.qris,
      va: {
        available: false,
        unavailable_reason: 'provider_unsupported',
        provider: 'sumopod',
        banks: sumoSnap.vaBanks,
      },
      card: sumoSnap.card,
    },
  };
}
