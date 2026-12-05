const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function randomString(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return out;
}

export function createPrefixedId(prefix: string, length = 18): string {
  return `${prefix}_${randomString(length)}`;
}

export function createAppKeys() {
  return {
    testApiKey: `rare_test_${randomString(28)}`,
    liveApiKey: `rare_live_${randomString(28)}`,
    webhookSecret: `whsec_${randomString(32)}`,
  };
}

export function maskSecret(value: string, visiblePrefix = 12): string {
  if (value.length <= visiblePrefix + 4) return '••••';
  return `${value.slice(0, visiblePrefix)}••••••••${value.slice(-4)}`;
}
