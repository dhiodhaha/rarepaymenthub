import { describe, expect, it } from 'vitest';
import { resolveProvider } from '../src/providers/router';

describe('provider router rules', () => {
  it('routes QRIS to project default provider', () => {
    expect(
      resolveProvider({
        app: { defaultProvider: 'piti', allowPitiVaFallback: true },
        method: 'qris',
      }),
    ).toBe('piti');

    expect(
      resolveProvider({
        app: { defaultProvider: 'sumopod', allowPitiVaFallback: false },
        method: 'qris',
      }),
    ).toBe('sumopod');
  });

  it('routes VA to Piti when default is Sumopod and allowPitiVaFallback is enabled', () => {
    expect(
      resolveProvider({
        app: { defaultProvider: 'sumopod', allowPitiVaFallback: true },
        method: 'va',
      }),
    ).toBe('piti');
  });

  it('rejects VA when default is Sumopod and allowPitiVaFallback is disabled', () => {
    expect(() =>
      resolveProvider({
        app: { defaultProvider: 'sumopod', allowPitiVaFallback: false },
        method: 'va',
      }),
    ).toThrow(/Virtual Account is disabled/i);
  });

  it('rejects explicit sumopod override for VA or card', () => {
    expect(() =>
      resolveProvider({
        app: { defaultProvider: 'piti', allowPitiVaFallback: true },
        method: 'va',
        requestedProvider: 'sumopod',
      }),
    ).toThrow(/does not support "va"/i);

    expect(() =>
      resolveProvider({
        app: { defaultProvider: 'piti', allowPitiVaFallback: true },
        method: 'card',
        requestedProvider: 'sumopod',
      }),
    ).toThrow(/does not support "card"/i);
  });
});
