const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function fromBase64(input: string): Uint8Array {
  const binary = atob(input);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return fromBase64(padded);
}

export function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i]! ^ bBytes[i]!;
  }
  return diff === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return toHex(digest);
}

async function deriveAesKey(masterKey: string): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.digest('SHA-256', encoder.encode(masterKey));
  return crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptSecret(plaintext: string, masterKey: string): Promise<string> {
  if (!masterKey) {
    throw new Error('ENCRYPTION_KEY is required to encrypt secrets at rest.');
  }
  const key = await deriveAesKey(masterKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext),
  );
  return `enc:v1:${toBase64(iv)}:${toBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(stored: string, masterKey: string): Promise<string> {
  if (!stored.startsWith('enc:v1:')) {
    throw new Error('Invalid encrypted secret format.');
  }
  if (!masterKey) {
    throw new Error('ENCRYPTION_KEY is required to decrypt secrets at rest.');
  }
  const parts = stored.split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted secret envelope.');
  }
  const iv = fromBase64(parts[2]!);
  const ciphertext = fromBase64(parts[3]!);
  const key = await deriveAesKey(masterKey);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    ciphertext.buffer as ArrayBuffer,
  );
  return decoder.decode(plainBuf);
}

async function hmacSha256(keyBytes: Uint8Array, message: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', key, encoder.encode(message));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const digest = await hmacSha256(encoder.encode(secret), message);
  return toHex(digest);
}

export async function signRareWebhook(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const sig = await hmacSha256Hex(secret, `${timestampSec}.${rawBody}`);
  return `t=${timestampSec},v1=${sig}`;
}

export async function verifyTimestampedHmacHeader(
  rawBody: string,
  header: string | null | undefined,
  secret: string,
  maxAgeSec = 300,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header
      .split(',')
      .map((segment) => segment.trim())
      .filter(Boolean)
      .map((segment) => {
        const idx = segment.indexOf('=');
        if (idx === -1) return [segment, ''];
        return [segment.slice(0, idx), segment.slice(idx + 1)];
      }),
  );

  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!v1 || !Number.isInteger(t)) return false;
  if (Math.abs(nowSec - t) > maxAgeSec) return false;

  const expected = await hmacSha256Hex(secret, `${t}.${rawBody}`);
  return timingSafeEqual(v1.toLowerCase(), expected.toLowerCase());
}

export const verifyRareWebhook = verifyTimestampedHmacHeader;
export const verifyPitiWebhook = verifyTimestampedHmacHeader;

export interface SumopodWebhookHeaders {
  webhookToken?: string | null;
  svixId?: string | null;
  svixTimestamp?: string | null;
  svixSignature?: string | null;
}

export async function verifySumopodWebhook(
  rawBody: string,
  headers: SumopodWebhookHeaders,
  expectedToken?: string,
  signingSecret?: string,
  maxAgeSec = 300,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (expectedToken && headers.webhookToken) {
    if (timingSafeEqual(headers.webhookToken.trim(), expectedToken.trim())) {
      return true;
    }
  }

  if (signingSecret && headers.svixId && headers.svixTimestamp && headers.svixSignature) {
    const ts = Number(headers.svixTimestamp);
    if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > maxAgeSec) {
      return false;
    }

    const rawSecret = signingSecret.startsWith('whsec_')
      ? signingSecret.slice('whsec_'.length)
      : signingSecret;

    let keyBytes: Uint8Array;
    try {
      keyBytes = fromBase64(rawSecret);
    } catch {
      keyBytes = encoder.encode(rawSecret);
    }

    const expectedSig = toBase64(
      new Uint8Array(
        await hmacSha256(keyBytes, `${headers.svixId}.${headers.svixTimestamp}.${rawBody}`),
      ),
    );

    const candidates = headers.svixSignature
      .split(/\s+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry.startsWith('v1,'))
      .map((entry) => entry.slice(3));

    return candidates.some((candidate) => timingSafeEqual(candidate, expectedSig));
  }

  return false;
}

interface CachedJwks {
  fetchedAt: number;
  keys: JsonWebKey[];
}

const jwksCache = new Map<string, CachedJwks>();

export interface VerifiedAccessClaims {
  email?: string;
  sub?: string;
  aud: string[];
  iss: string;
  exp: number;
}

export async function verifyCloudflareAccessJwt(
  jwt: string,
  teamDomain: string,
  expectedAud: string,
  fetchFn: typeof fetch = fetch,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<VerifiedAccessClaims | null> {
  const segments = jwt.split('.');
  if (segments.length !== 3) return null;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(decoder.decode(fromBase64Url(segments[0]!))) as {
      alg?: string;
      kid?: string;
    };
    payload = JSON.parse(decoder.decode(fromBase64Url(segments[1]!))) as Record<string, unknown>;
  } catch {
    return null;
  }

  if (header.alg !== 'RS256') return null;

  const cleanDomain = teamDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const fullHost = cleanDomain.includes('.')
    ? cleanDomain
    : `${cleanDomain}.cloudflareaccess.com`;
  const expectedIssuer = `https://${fullHost}`;

  if (payload.iss !== expectedIssuer) return null;

  const audList = Array.isArray(payload.aud)
    ? payload.aud.map(String)
    : typeof payload.aud === 'string'
      ? [payload.aud]
      : [];
  if (!audList.includes(expectedAud)) return null;

  const exp = Number(payload.exp ?? 0);
  const nbf = Number(payload.nbf ?? 0);
  if (!exp || nowSec >= exp) return null;
  if (nbf && nowSec < nbf - 60) return null;

  const certsUrl = `${expectedIssuer}/cdn-cgi/access/certs`;
  const cached = jwksCache.get(certsUrl);
  let keys: JsonWebKey[];

  if (cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
    keys = cached.keys;
  } else {
    const res = await fetchFn(certsUrl);
    if (!res.ok) return null;
    const body = (await res.json()) as { keys?: JsonWebKey[] };
    keys = Array.isArray(body.keys) ? body.keys : [];
    jwksCache.set(certsUrl, { fetchedAt: Date.now(), keys });
  }

  const candidates = header.kid
    ? keys.filter((k) => (k as { kid?: string }).kid === header.kid)
    : keys;

  const signingInput = encoder.encode(`${segments[0]}.${segments[1]}`);
  const signatureBytes = fromBase64Url(segments[2]!);

  for (const jwk of candidates) {
    try {
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      const ok = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        cryptoKey,
        signatureBytes.buffer as ArrayBuffer,
        signingInput,
      );
      if (ok) {
        return {
          email: typeof payload.email === 'string' ? payload.email : undefined,
          sub: typeof payload.sub === 'string' ? payload.sub : undefined,
          aud: audList,
          iss: expectedIssuer,
          exp,
        };
      }
    } catch {
      // try next candidate key
    }
  }

  return null;
}

export function clearJwksCacheForTests() {
  jwksCache.clear();
}
