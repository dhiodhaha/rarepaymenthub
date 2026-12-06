import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { pickUniqueCode } from '../src/services/manual-transfer';
import type { Env, NormalizedPayment } from '../src/types/env';
import { createTestD1 } from './helpers/mock-d1';

interface Captured {
  url: string;
  body: string;
}

const ACCOUNTS = [
  { bank: 'bca', bank_name: 'BCA', account_number: '1234567890', account_name: 'PT Rare' },
];

function harness(opts: { envTelegram?: boolean } = {}) {
  const captured: Captured[] = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = typeof init?.body === 'string' ? init.body : '';
    captured.push({ url, body });
    if (url.startsWith('https://api.telegram.org/bot000:')) {
      return Response.json({ ok: false, description: 'Unauthorized' }, { status: 401 });
    }
    if (url.startsWith('https://api.telegram.org/')) {
      return Response.json({ ok: true, result: url.endsWith('/getMe') ? { username: 'rare_test_bot' } : {} });
    }
    if (url.startsWith('https://shop.test/webhooks/rare')) {
      return Response.json({ received: true });
    }
    return new Response('Not found', { status: 404 });
  };

  const env: Env = {
    DB: createTestD1(),
    ADMIN_TOKEN: 'admin_secret_123',
    ENCRYPTION_KEY: 'test_master_encryption_key_32bytes',
    PUBLIC_BASE_URL: 'https://pay.example.com',
    ...(opts.envTelegram === false
      ? {}
      : { TELEGRAM_BOT_TOKEN: 'bot123:abc', TELEGRAM_CHAT_ID: '777', TELEGRAM_WEBHOOK_SECRET: 'tg_secret' }),
  };
  const app = createApp(mockFetch);
  const admin = { Authorization: 'Bearer admin_secret_123', 'Content-Type': 'application/json' };

  async function call(path: string, init: RequestInit = {}) {
    const res = await app.request(path, init, env);
    return { status: res.status, json: (await res.json()) as any };
  }

  async function setup(settings: Record<string, unknown> = {}) {
    const saved = await call('/admin/api/settings/manual-transfer', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({
        enabled: true,
        direction: 'subtract',
        max_code: 999,
        min_amount: 10_000,
        expires_in: 86_400,
        accounts: ACCOUNTS,
        ...settings,
      }),
    });
    expect(saved.status).toBe(200);
    const created = await call('/admin/api/apps', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ name: 'Shop', webhook_url: 'https://shop.test/webhooks/rare' }),
    });
    expect(created.status).toBe(201);
    return {
      appId: String(created.json.data.id),
      appHeaders: {
        Authorization: `Bearer ${created.json.one_time_secrets.test_api_key}`,
        'Content-Type': 'application/json',
      },
    };
  }

  async function createTransfer(headers: Record<string, string>, key: string, amount = 99_000) {
    return call('/v1/payments', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: JSON.stringify({ amount, reference: `order-${key}`, method: 'bank_transfer' }),
    });
  }

  return { app, env, captured, admin, call, setup, createTransfer };
}

describe('pickUniqueCode', () => {
  it('only returns codes whose transfer amount is free', () => {
    const taken = new Set([99_000 - 1, 99_000 - 2]);
    for (let i = 0; i < 50; i += 1) {
      const code = pickUniqueCode(99_000, { direction: 'subtract', max_code: 3 }, taken);
      expect(code).toBe(3);
    }
    expect(pickUniqueCode(99_000, { direction: 'add', max_code: 2 }, new Set([99_001, 99_002]))).toBeNull();
  });
});

describe('Manual bank transfer', () => {
  it('refuses to enable without bank accounts', async () => {
    const h = harness();
    const res = await h.call('/admin/api/settings/manual-transfer', {
      method: 'PUT',
      headers: h.admin,
      body: JSON.stringify({
        enabled: true,
        direction: 'subtract',
        max_code: 999,
        min_amount: 10_000,
        expires_in: 86_400,
        accounts: [],
      }),
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe('no_bank_accounts');
  });

  it('advertises bank_transfer in /v1/methods and respects the minimum', async () => {
    const h = harness();
    const { appHeaders } = await h.setup();

    const ok = await h.call('/v1/methods?amount=99000', { headers: appHeaders });
    expect(ok.json.methods.bank_transfer).toMatchObject({
      available: true,
      provider: 'manual',
      ux: 'native_manual_transfer',
      fee: 0,
      accounts: ACCOUNTS,
    });

    const low = await h.call('/v1/methods?amount=5000', { headers: appHeaders });
    expect(low.json.methods.bank_transfer.available).toBe(false);
    expect(low.json.methods.bank_transfer.unavailable_reason).toBe('below_minimum');
  });

  it('assigns a random subtracted unique code and never reuses a pending amount', async () => {
    const h = harness();
    const { appHeaders } = await h.setup({ max_code: 9 });

    const totals = new Set<number>();
    for (let i = 0; i < 9; i += 1) {
      const res = await h.createTransfer(appHeaders, `k${i}`);
      expect(res.status).toBe(201);
      const p = res.json as NormalizedPayment;
      expect(p.provider).toBe('manual');
      expect(p.display_mode).toBe('native_manual_transfer');
      expect(p.bank_transfer!.unique_code).toBeGreaterThanOrEqual(1);
      expect(p.bank_transfer!.unique_code).toBeLessThanOrEqual(9);
      expect(p.total).toBe(99_000 - p.bank_transfer!.unique_code);
      expect(p.bank_transfer!.transfer_amount).toBe(p.total);
      expect(p.fee).toBe(0);
      totals.add(p.total);
    }
    expect(totals.size).toBe(9);

    // Same idempotency key returns the same payment instead of burning another code.
    const again = await h.createTransfer(appHeaders, 'k0');
    expect(again.status).toBe(200);

    const exhausted = await h.createTransfer(appHeaders, 'k-overflow');
    expect(exhausted.status).toBe(409);
    expect(exhausted.json.error.code).toBe('unique_code_exhausted');

    // Once a pending transfer expires, its amount is free again.
    await h.env.DB.prepare(`UPDATE payments SET expires_at = '2000-01-01T00:00:00.000Z' WHERE idempotency_key = 'k3'`).run();
    const reused = await h.createTransfer(appHeaders, 'k-after-expiry');
    expect(reused.status).toBe(201);
    const expired = await h.env.DB.prepare(`SELECT status FROM payments WHERE idempotency_key = 'k3'`).first<{ status: string }>();
    expect(expired?.status).toBe('expired');
  });

  it('uses a per-project override to add the code instead', async () => {
    const h = harness();
    const { appId, appHeaders } = await h.setup();
    const patched = await h.call(`/admin/api/apps/${appId}`, {
      method: 'PATCH',
      headers: h.admin,
      body: JSON.stringify({ manual_transfer: { direction: 'add', max_code: 99 } }),
    });
    expect(patched.json.data.manual_transfer).toEqual({ direction: 'add', max_code: 99 });

    const res = await h.createTransfer(appHeaders, 'add-1');
    const p = res.json as NormalizedPayment;
    expect(p.bank_transfer!.direction).toBe('add');
    expect(p.total).toBeGreaterThan(99_000);
    expect(p.total).toBeLessThanOrEqual(99_099);
    expect(p.bank_transfer!.accounts).toEqual(ACCOUNTS);
  });

  it('claims, then approves from Telegram and sends payment.paid', async () => {
    const h = harness();
    const { appHeaders } = await h.setup();
    const created = (await h.createTransfer(appHeaders, 'tg-1')).json as NormalizedPayment;

    const claimed = await h.call(`/v1/payments/${created.id}/claim`, {
      method: 'POST',
      headers: appHeaders,
      body: JSON.stringify({ payer_note: 'BCA a.n. Budi', proof_url: 'https://shop.test/proof.jpg' }),
    });
    expect(claimed.status).toBe(200);
    expect(claimed.json.bank_transfer.claimed_at).toBeTruthy();
    expect(claimed.json.status).toBe('pending');

    const sent = h.captured.find((c) => c.url.endsWith('/sendMessage'));
    expect(sent).toBeDefined();
    const message = JSON.parse(sent!.body);
    expect(message.chat_id).toBe('777');
    expect(message.reply_markup.inline_keyboard[0][0].callback_data).toBe(`mt:approve:${created.id}`);

    // Awaiting review shows up in admin.
    const queue = await h.call('/admin/api/payments?mode=test&status=awaiting_review', { headers: h.admin });
    expect(queue.json.counts.awaiting_review).toBe(1);
    expect(queue.json.data[0].id).toBe(created.id);

    const callback = (secret: string, chatId: number) =>
      h.app.request(
        '/webhooks/telegram',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
          body: JSON.stringify({
            callback_query: {
              id: 'cb1',
              data: `mt:approve:${created.id}`,
              from: { id: 1, username: 'owner' },
              message: { message_id: 5, chat: { id: chatId }, text: 'Transfer claimed' },
            },
          }),
        },
        h.env,
      );

    expect((await callback('wrong', 777)).status).toBe(401);
    await callback('tg_secret', 999); // someone else's chat
    let current = await h.call(`/v1/payments/${created.id}`, { headers: appHeaders });
    expect(current.json.status).toBe('pending');

    expect((await callback('tg_secret', 777)).status).toBe(200);
    current = await h.call(`/v1/payments/${created.id}`, { headers: appHeaders });
    expect(current.json.status).toBe('paid');
    expect(current.json.bank_transfer.reviewed_at).toBeTruthy();

    const webhook = h.captured.find((c) => c.url.startsWith('https://shop.test/webhooks/rare'));
    expect(JSON.parse(webhook!.body).type).toBe('payment.paid');
  });

  it('rejects from admin and blocks a second review', async () => {
    const h = harness();
    const { appHeaders } = await h.setup();
    const created = (await h.createTransfer(appHeaders, 'rej-1')).json as NormalizedPayment;

    const rejected = await h.call(`/admin/api/payments/${created.id}/review?decision=reject`, {
      method: 'POST',
      headers: h.admin,
      body: JSON.stringify({ note: 'No matching mutation' }),
    });
    expect(rejected.json.data.status).toBe('failed');
    expect(rejected.json.data.bank_transfer.review_note).toBe('No matching mutation');

    const again = await h.call(`/admin/api/payments/${created.id}/review?decision=approve`, {
      method: 'POST',
      headers: h.admin,
    });
    expect(again.status).toBe(409);
  });

  it('connects Telegram from admin, pairs the chat with /start, then approves', async () => {
    const h = harness({ envTelegram: false });
    const { appHeaders } = await h.setup();
    const token = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ';

    const bad = await h.call('/admin/api/settings/telegram', {
      method: 'PUT',
      headers: h.admin,
      body: JSON.stringify({ bot_token: '000:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ' }),
    });
    expect(bad.status).toBe(400);

    const connected = await h.call('/admin/api/settings/telegram', {
      method: 'PUT',
      headers: h.admin,
      body: JSON.stringify({ bot_token: token }),
    });
    expect(connected.status).toBe(200);
    expect(connected.json.data).toMatchObject({ source: 'settings', bot_username: 'rare_test_bot', chat_linked: false });
    const link: string = connected.json.data.pairing_link;
    expect(link).toMatch(/^https:\/\/t\.me\/rare_test_bot\?start=/);
    const pairCode = link.split('start=')[1]!;

    const setWebhook = JSON.parse(h.captured.find((c) => c.url.endsWith('/setWebhook'))!.body);
    expect(setWebhook.url).toBe('https://pay.example.com/webhooks/telegram');
    const secret: string = setWebhook.secret_token;

    // Stored encrypted, never in plain text.
    const raw = await h.env.DB.prepare("SELECT value_json FROM hub_settings WHERE key = 'telegram'").first<{
      value_json: string;
    }>();
    expect(raw!.value_json).not.toContain(token);
    expect(raw!.value_json).not.toContain(secret);

    const send = (body: Record<string, unknown>, s = secret) =>
      h.app.request(
        '/webhooks/telegram',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': s },
          body: JSON.stringify(body),
        },
        h.env,
      );

    expect((await send({ message: { chat: { id: 42 }, text: '/start' } }, 'tg_secret')).status).toBe(401);
    await send({ message: { chat: { id: 666 }, text: '/start wrongcode' } });
    let status = await h.call('/admin/api/settings/telegram', { headers: h.admin });
    expect(status.json.data.chat_linked).toBe(false);

    await send({ message: { chat: { id: 42 }, text: `/start ${pairCode}` } });
    status = await h.call('/admin/api/settings/telegram', { headers: h.admin });
    expect(status.json.data).toMatchObject({ chat_linked: true, pairing_link: null });

    const created = (await h.createTransfer(appHeaders, 'pair-1')).json as NormalizedPayment;
    await h.call(`/v1/payments/${created.id}/claim`, { method: 'POST', headers: appHeaders, body: '{}' });
    const notice = h.captured.filter((c) => c.url.endsWith('/sendMessage')).pop()!;
    expect(notice.url).toContain(`/bot${token}/`);
    expect(JSON.parse(notice.body).chat_id).toBe('42');

    await send({
      callback_query: {
        id: 'cb',
        data: `mt:approve:${created.id}`,
        from: { id: 1 },
        message: { message_id: 1, chat: { id: 42 }, text: 'Transfer claimed' },
      },
    });
    const paid = await h.call(`/v1/payments/${created.id}`, { headers: appHeaders });
    expect(paid.json.status).toBe('paid');

    const off = await h.call('/admin/api/settings/telegram', { method: 'DELETE', headers: h.admin });
    expect(off.json.data.source).toBeNull();
  });
});
