import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Env } from '../src/types/env';
import { createTestD1 } from './helpers/mock-d1';

function harness() {
  const events: Array<{ type: string; data: any }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://shop.test/webhooks/rare')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      events.push({ type: body.type, data: body.data });
      return Response.json({ received: true });
    }
    return new Response('Not found', { status: 404 });
  };
  const env: Env = {
    DB: createTestD1(),
    ADMIN_TOKEN: 'admin_secret_123',
    ENCRYPTION_KEY: 'test_master_encryption_key_32bytes',
    PUBLIC_BASE_URL: 'https://pay.example.com',
  };
  const app = createApp(mockFetch);
  const admin = { Authorization: 'Bearer admin_secret_123', 'Content-Type': 'application/json' };

  async function call(path: string, init: RequestInit = {}) {
    const res = await app.request(path, init, env);
    return { status: res.status, json: (await res.json()) as any };
  }

  async function setup() {
    await call('/admin/api/settings/manual-transfer', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({
        enabled: true,
        direction: 'subtract',
        max_code: 999,
        min_amount: 1000,
        expires_in: 86_400,
        accounts: [{ bank: 'bca', bank_name: 'BCA', account_number: '123456', account_name: 'Rare' }],
      }),
    });
    const created = await call('/admin/api/apps', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ name: 'Shop', webhook_url: 'https://shop.test/webhooks/rare' }),
    });
    return {
      Authorization: `Bearer ${created.json.one_time_secrets.test_api_key}`,
      'Content-Type': 'application/json',
    };
  }

  return { events, call, setup };
}

describe('double-payment safety', () => {
  it('keeps one open payment per order, cancels on request and flags a second paid payment', async () => {
    const { events, call, setup } = harness();
    const headers = await setup();
    const pay = (key: string, body: Record<string, unknown>) =>
      call('/v1/payments', {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': key },
        body: JSON.stringify({ reference: 'ORD-1', method: 'bank_transfer', ...body }),
      });
    const post = (path: string, body?: Record<string, unknown>) =>
      call(path, { method: 'POST', headers, body: body ? JSON.stringify(body) : undefined });

    const first = await pay('k1', { amount: 50_000 });
    expect(first.status).toBe(201);
    const a = first.json.id as string;

    // A retry with a new key but the same order and method reuses the open payment.
    const again = await pay('k2', { amount: 50_000 });
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(a);

    // A different payment for the same open order is refused unless the app replaces it.
    const conflict = await pay('k3', { amount: 60_000 });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error.code).toBe('reference_has_pending_payment');

    const replaced = await pay('k4', { amount: 60_000, replace_pending: true });
    expect(replaced.status).toBe(201);
    const b = replaced.json.id as string;
    expect(b).not.toBe(a);
    const oldOne = await call(`/v1/payments/${a}`, { headers });
    expect(oldOne.json.status).toBe('canceled');
    expect(oldOne.json.canceled_at).toBeTruthy();
    expect(events.map((e) => e.type)).toContain('payment.canceled');

    // Cancel is idempotent.
    expect((await post(`/v1/payments/${b}/cancel`)).json.status).toBe('canceled');
    expect((await post(`/v1/payments/${b}/cancel`)).status).toBe(200);

    // The buyer pays the canceled one anyway: it still counts, marked late.
    const lateA = await post(`/v1/payments/${a}/simulate`, { outcome: 'paid' });
    expect(lateA.json.status).toBe('paid');
    expect(lateA.json.paid_late).toBe(true);
    expect(lateA.json.duplicate_of).toBeNull();

    // The order is closed now.
    const afterPaid = await pay('k5', { amount: 50_000 });
    expect(afterPaid.status).toBe(409);
    expect(afterPaid.json.error.code).toBe('reference_already_paid');

    // A second payment for the same order is flagged for refund.
    const lateB = await post(`/v1/payments/${b}/simulate`, { outcome: 'paid' });
    expect(lateB.json.status).toBe('paid');
    expect(lateB.json.duplicate_of).toBe(a);
    const dupEvent = events.filter((e) => e.type === 'payment.paid').at(-1);
    expect(dupEvent?.data.duplicate_of ?? dupEvent?.data.payment?.duplicate_of).toBe(a);

    // A paid payment cannot be canceled.
    const cancelPaid = await post(`/v1/payments/${a}/cancel`);
    expect(cancelPaid.status).toBe(409);
    expect(cancelPaid.json.error.code).toBe('not_cancelable');
  });
});
