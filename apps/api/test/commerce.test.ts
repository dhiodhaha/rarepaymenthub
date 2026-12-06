import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { addInterval } from '../src/services/commerce';
import type { Env } from '../src/types/env';
import { createTestD1 } from './helpers/mock-d1';

const DAY = 86_400_000;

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
    const appId = String(created.json.data.id);
    const appHeaders = {
      Authorization: `Bearer ${created.json.one_time_secrets.test_api_key}`,
      'Content-Type': 'application/json',
    };
    const product = async (body: Record<string, unknown>) =>
      (await call(`/admin/api/apps/${appId}/products`, { method: 'POST', headers: admin, body: JSON.stringify(body) })).json
        .data;
    const pro = await product({ lookup_key: 'pro_monthly', name: 'Pro', price: 99_000, interval: 'month' });
    const ebook = await product({ lookup_key: 'ebook', name: 'Ebook', price: 50_000 });
    return { appId, appHeaders, pro, ebook };
  }

  const checkout = (headers: Record<string, string>, key: string, body: Record<string, unknown>) =>
    call('/v1/checkouts', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: JSON.stringify({ method: 'bank_transfer', ...body }),
    });

  const approve = (paymentId: string) =>
    call(`/admin/api/payments/${paymentId}/review?decision=approve`, { method: 'POST', headers: admin });

  const maintenance = () => call('/admin/api/subscriptions/maintenance', { method: 'POST', headers: admin });

  const setPeriodEnd = (subId: string, iso: string) =>
    env.DB.prepare('UPDATE subscriptions SET current_period_end = ? WHERE id = ?').bind(iso, subId).run();

  return { app, env, events, admin, call, setup, checkout, approve, maintenance, setPeriodEnd };
}

describe('addInterval', () => {
  it('clamps to month end and adds years', () => {
    expect(addInterval('2026-01-31T10:00:00.000Z', 'month', 1)).toBe('2026-02-28T10:00:00.000Z');
    expect(addInterval('2028-01-31T10:00:00.000Z', 'month', 1)).toBe('2028-02-29T10:00:00.000Z');
    expect(addInterval('2026-03-15T00:00:00.000Z', 'year', 1)).toBe('2027-03-15T00:00:00.000Z');
    expect(addInterval('2026-11-30T00:00:00.000Z', 'month', 3)).toBe('2027-02-28T00:00:00.000Z');
  });
});

describe('Products, coupons and subscriptions', () => {
  it('sells a one-time product with a coupon and redeems it only once paid', async () => {
    const h = harness();
    const { appId, appHeaders, ebook } = await h.setup();
    const coupon = await h.call(`/admin/api/apps/${appId}/coupons`, {
      method: 'POST',
      headers: h.admin,
      body: JSON.stringify({ code: 'launch20', percent_off: 20, max_redemptions: 1 }),
    });
    expect(coupon.json.data.code).toBe('LAUNCH20');

    const listed = await h.call('/v1/products', { headers: appHeaders });
    expect(listed.json.data.map((p: any) => p.lookup_key)).toEqual(['ebook', 'pro_monthly']);

    const res = await h.checkout(appHeaders, 'c1', { product: 'ebook', coupon_code: 'launch20' });
    expect(res.status).toBe(201);
    expect(res.json.pricing).toMatchObject({ list_price: 50_000, discount: 10_000, amount: 40_000 });
    expect(res.json.subscription).toBeNull();
    expect(res.json.payment).toMatchObject({ amount: 40_000, product_id: ebook.id, discount: 10_000 });

    // Not redeemed yet: a second buyer can still start a checkout with it.
    const second = await h.checkout(appHeaders, 'c2', { product: 'ebook', coupon_code: 'LAUNCH20' });
    expect(second.status).toBe(201);

    await h.approve(res.json.payment.id);
    const coupons = await h.call(`/admin/api/apps/${appId}/coupons`, { headers: h.admin });
    expect(coupons.json.data[0].redeemed_count).toBe(1);

    const third = await h.checkout(appHeaders, 'c3', { product: 'ebook', coupon_code: 'LAUNCH20' });
    expect(third.status).toBe(422);
    expect(third.json.error.code).toBe('coupon_invalid');
  });

  it('rejects coupons for other products and discounts below the minimum', async () => {
    const h = harness();
    const { appId, appHeaders, pro } = await h.setup();
    await h.call(`/admin/api/apps/${appId}/coupons`, {
      method: 'POST',
      headers: h.admin,
      body: JSON.stringify({ code: 'PROONLY', amount_off: 10_000, product_ids: [pro.id] }),
    });
    await h.call(`/admin/api/apps/${appId}/coupons`, {
      method: 'POST',
      headers: h.admin,
      body: JSON.stringify({ code: 'HUGE', amount_off: 49_500 }),
    });
    expect((await h.checkout(appHeaders, 'x1', { product: 'ebook', coupon_code: 'PROONLY' })).json.error.code).toBe(
      'coupon_invalid',
    );
    expect((await h.checkout(appHeaders, 'x2', { product: 'ebook', coupon_code: 'HUGE' })).json.error.code).toBe(
      'amount_too_low',
    );
    expect((await h.checkout(appHeaders, 'x3', { product: 'nope' })).status).toBe(404);
  });

  it('activates, renews from the old period end, and replays checkouts idempotently', async () => {
    const h = harness();
    const { appHeaders } = await h.setup();

    const first = await h.checkout(appHeaders, 'sub-1', { product: 'pro_monthly', customer_ref: 'user_42' });
    expect(first.json.subscription.status).toBe('incomplete');
    const subId = first.json.subscription.id;

    const replay = await h.checkout(appHeaders, 'sub-1', { product: 'pro_monthly', customer_ref: 'user_42' });
    expect(replay.status).toBe(200);
    expect(replay.json.subscription.id).toBe(subId);

    await h.approve(first.json.payment.id);
    let sub = (await h.call(`/v1/subscriptions/${subId}`, { headers: appHeaders })).json;
    expect(sub.status).toBe('active');
    expect(sub.current_period_end).toBe(addInterval(sub.current_period_start, 'month', 1));
    expect(h.events.map((e) => e.type)).toContain('subscription.activated');
    const firstEnd = sub.current_period_end;

    const renewal = await h.call(`/v1/subscriptions/${subId}/renew`, {
      method: 'POST',
      headers: { ...appHeaders, 'Idempotency-Key': `renew-${firstEnd}` },
      body: JSON.stringify({ method: 'bank_transfer' }),
    });
    expect(renewal.status).toBe(201);
    expect(renewal.json.payment.subscription_id).toBe(subId);
    await h.approve(renewal.json.payment.id);

    sub = (await h.call(`/v1/subscriptions/${subId}`, { headers: appHeaders })).json;
    expect(sub.current_period_start).toBe(firstEnd);
    expect(sub.current_period_end).toBe(addInterval(firstEnd, 'month', 1));
    expect(h.events.map((e) => e.type)).toContain('subscription.renewed');

    const mine = await h.call('/v1/subscriptions?customer_ref=user_42', { headers: appHeaders });
    expect(mine.json.data).toHaveLength(1);
  });

  it('sends due once, then past_due, then expired after the grace period', async () => {
    const h = harness();
    const { appHeaders } = await h.setup();
    const first = await h.checkout(appHeaders, 'life-1', { product: 'pro_monthly' });
    await h.approve(first.json.payment.id);
    const subId = first.json.subscription.id;
    const count = (type: string) => h.events.filter((e) => e.type === type).length;

    await h.setPeriodEnd(subId, new Date(Date.now() + 2 * DAY).toISOString());
    await h.maintenance();
    await h.maintenance();
    expect(count('subscription.due')).toBe(1);

    await h.setPeriodEnd(subId, new Date(Date.now() - DAY).toISOString());
    await h.maintenance();
    expect(count('subscription.past_due')).toBe(1);

    await h.setPeriodEnd(subId, new Date(Date.now() - 10 * DAY).toISOString());
    await h.maintenance();
    expect(count('subscription.expired')).toBe(1);
    const sub = (await h.call(`/v1/subscriptions/${subId}`, { headers: appHeaders })).json;
    expect(sub.status).toBe('expired');
  });

  it('cancels at period end without sending reminders', async () => {
    const h = harness();
    const { appHeaders } = await h.setup();
    const first = await h.checkout(appHeaders, 'cancel-1', { product: 'pro_monthly' });
    await h.approve(first.json.payment.id);
    const subId = first.json.subscription.id;

    const canceled = await h.call(`/v1/subscriptions/${subId}/cancel`, {
      method: 'POST',
      headers: appHeaders,
      body: JSON.stringify({ at_period_end: true }),
    });
    expect(canceled.json).toMatchObject({ status: 'active', cancel_at_period_end: true });

    const renew = await h.call(`/v1/subscriptions/${subId}/renew`, {
      method: 'POST',
      headers: { ...appHeaders, 'Idempotency-Key': 'r1' },
      body: JSON.stringify({ method: 'bank_transfer' }),
    });
    expect(renew.status).toBe(409);

    await h.setPeriodEnd(subId, new Date(Date.now() + DAY).toISOString());
    await h.maintenance();
    expect(h.events.some((e) => e.type === 'subscription.due')).toBe(false);

    await h.setPeriodEnd(subId, new Date(Date.now() - 1000).toISOString());
    await h.maintenance();
    const sub = (await h.call(`/v1/subscriptions/${subId}`, { headers: appHeaders })).json;
    expect(sub.status).toBe('canceled');
    expect(h.events.some((e) => e.type === 'subscription.canceled')).toBe(true);
  });

  it('completes a 100% coupon checkout without a gateway and renews it for free', async () => {
    const h = harness();
    const { appId, appHeaders, ebook } = await h.setup();
    const coupon = (body: Record<string, unknown>) =>
      h.call(`/admin/api/apps/${appId}/coupons`, { method: 'POST', headers: h.admin, body: JSON.stringify(body) });
    expect((await coupon({ code: 'FREEPRO', percent_off: 100, duration: 'forever' })).status).toBe(201);
    expect((await coupon({ code: 'EBOOKFREE', amount_off: 50_000, product_ids: [ebook.id] })).status).toBe(201);

    // Method is ignored: nothing to pay, so the hub never touches a gateway.
    const res = await h.checkout(appHeaders, 'free-1', { product: 'pro_monthly', coupon_code: 'freepro', method: 'qris' });
    expect(res.status).toBe(201);
    expect(res.json.pricing).toMatchObject({ list_price: 99_000, discount: 99_000, amount: 0 });
    expect(res.json.payment).toMatchObject({
      status: 'paid',
      provider: 'rare',
      method: 'free',
      display_mode: 'none',
      amount: 0,
      total: 0,
    });
    expect(res.json.subscription.status).toBe('active');
    expect(h.events.map((e) => e.type).sort()).toEqual(['payment.paid', 'subscription.activated']);

    const replay = await h.checkout(appHeaders, 'free-1', { product: 'pro_monthly', coupon_code: 'freepro' });
    expect(replay.status).toBe(200);
    expect(replay.json.payment.id).toBe(res.json.payment.id);

    const ebookFree = await h.checkout(appHeaders, 'free-2', { product: 'ebook', coupon_code: 'EBOOKFREE' });
    expect(ebookFree.json.payment).toMatchObject({ status: 'paid', amount: 0 });

    // Forever 100%: the cron renews it instead of asking the customer to pay.
    const subId = res.json.subscription.id;
    const soon = new Date(Date.now() + DAY).toISOString();
    await h.setPeriodEnd(subId, soon);
    const report = await h.maintenance();
    expect(report.json.data.renewed_free).toBe(1);
    expect(h.events.some((e) => e.type === 'subscription.due')).toBe(false);
    expect(h.events.map((e) => e.type)).toContain('subscription.renewed');
    const sub = (await h.call(`/v1/subscriptions/${subId}`, { headers: appHeaders })).json;
    expect(sub.status).toBe('active');
    expect(sub.current_period_start).toBe(soon);
    expect(sub.current_period_end).toBe(addInterval(soon, 'month', 1));

    // Running again changes nothing: the new period is a month away.
    await h.maintenance();
    expect(h.events.filter((e) => e.type === 'subscription.renewed')).toHaveLength(1);
  });
});

