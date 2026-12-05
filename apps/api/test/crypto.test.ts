import { describe, expect, it } from 'vitest';
import {
  clearJwksCacheForTests,
  decryptSecret,
  encryptSecret,
  sha256Hex,
  signRareWebhook,
  verifyCloudflareAccessJwt,
  verifyPitiWebhook,
  verifyRareWebhook,
  verifySumopodWebhook,
} from '../src/lib/crypto';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

describe('webhook crypto, secret encryption & Cloudflare Access JWT', () => {
  it('signs and verifies Rare & Piti timestamped HMAC-SHA256 headers', async () => {
    const rawBody = JSON.stringify({ id: 'evt_1', type: 'payment.paid' });
    const secret = 'whsec_test_secret_123';
    const now = 1_760_000_000;

    const sig = await signRareWebhook(rawBody, secret, now);
    expect(await verifyRareWebhook(rawBody, sig, secret, 300, now + 10)).toBe(true);
    expect(await verifyPitiWebhook(rawBody, sig, secret, 300, now + 10)).toBe(true);
    expect(await verifyRareWebhook(rawBody + ' ', sig, secret, 300, now + 10)).toBe(false);
    expect(await verifyRareWebhook(rawBody, sig, 'whsec_wrong', 300, now + 10)).toBe(false);
    expect(await verifyRareWebhook(rawBody, sig, secret, 300, now + 301)).toBe(false);
  });

  it('verifies Sumopod webhook via X-Webhook-Token and via Svix HMAC', async () => {
    const rawBody = JSON.stringify({ event: 'payment.completed', payment_id: 'sp_1' });

    expect(
      await verifySumopodWebhook(rawBody, { webhookToken: 'whtok_abc123' }, 'whtok_abc123'),
    ).toBe(true);
    expect(
      await verifySumopodWebhook(rawBody, { webhookToken: 'whtok_wrong' }, 'whtok_abc123'),
    ).toBe(false);

    const rawSecretBytes = new TextEncoder().encode('super-secret-svix-key');
    const b64Secret = btoa(String.fromCharCode(...rawSecretBytes));
    const svixId = 'msg_01';
    const svixTimestamp = '1760000000';
    const key = await crypto.subtle.importKey(
      'raw',
      rawSecretBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${svixId}.${svixTimestamp}.${rawBody}`),
    );
    const expectedB64 = btoa(String.fromCharCode(...new Uint8Array(mac)));

    expect(
      await verifySumopodWebhook(
        rawBody,
        { svixId, svixTimestamp, svixSignature: `v1,${expectedB64}` },
        undefined,
        `whsec_${b64Secret}`,
        300,
        1_760_000_050,
      ),
    ).toBe(true);
  });

  it('encrypts and decrypts webhook secrets with AES-256-GCM and hashes API keys with SHA-256', async () => {
    const master = 'master_encryption_key_32_bytes_minimum';
    const secret = 'whsec_super_sensitive_value_12345';

    const c1 = await encryptSecret(secret, master);
    const c2 = await encryptSecret(secret, master);
    expect(c1.startsWith('enc:v1:')).toBe(true);
    expect(c1).not.toBe(c2); // random IV per encryption
    expect(c1).not.toContain(secret);
    expect(await decryptSecret(c1, master)).toBe(secret);
    await expect(decryptSecret(c1, 'wrong_master_key')).rejects.toThrow();

    const h1 = await sha256Hex('rare_live_abc');
    const h2 = await sha256Hex('rare_live_abc');
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
  });

  it('verifies Cloudflare Access RS256 JWT against JWKS certs', async () => {
    clearJwksCacheForTests();
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );

    const publicJwk = {
      ...(await crypto.subtle.exportKey('jwk', pair.publicKey)),
      kid: 'cf-key-1',
    };

    const now = 1_760_000_000;
    const headerB64 = toBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid: 'cf-key-1' })),
    );
    const payloadB64 = toBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          iss: 'https://rareteam.cloudflareaccess.com',
          aud: ['aud-tag-123'],
          email: 'owner@buildwithrare.com',
          sub: 'user-1',
          exp: now + 600,
        }),
      ),
    );
    const sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      pair.privateKey,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`),
    );
    const jwt = `${headerB64}.${payloadB64}.${toBase64Url(new Uint8Array(sigBuf))}`;

    const mockFetch: typeof fetch = async (url) => {
      expect(String(url)).toBe('https://rareteam.cloudflareaccess.com/cdn-cgi/access/certs');
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const claims = await verifyCloudflareAccessJwt(jwt, 'rareteam', 'aud-tag-123', mockFetch, now);
    expect(claims?.email).toBe('owner@buildwithrare.com');

    // Wrong audience must fail
    const badAud = await verifyCloudflareAccessJwt(jwt, 'rareteam', 'wrong-aud', mockFetch, now);
    expect(badAud).toBeNull();

    // Expired JWT must fail
    const expired = await verifyCloudflareAccessJwt(
      jwt,
      'rareteam',
      'aud-tag-123',
      mockFetch,
      now + 700,
    );
    expect(expired).toBeNull();
  });
});
