import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { signRareWebhook, verifyRareWebhook } from '../src/lib/crypto';
import type { Env } from '../src/types/env';
import { createTestD1 } from './helpers/mock-d1';

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

function makeTestHarness() {
  const captured: CapturedRequest[] = [];
  let pitiPaymentCounter = 0;
  let sumoPaymentCounter = 0;
  let webhookRespondStatus = 200;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    const headersObj: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        headersObj[k.toLowerCase()] = v;
      });
    }
    captured.push({ url, method, headers: headersObj, body });

    if (url.startsWith('https://pay.piti.id/v1/methods')) {
      return new Response(
        JSON.stringify({
          qris: { available: true, fee: 0, total: 50000, net: 50000 },
          va: [
            { bank: 'mandiri', bank_name: 'Bank Mandiri', available: true, fee: 4000, fee_payer: 'merchant' },
            { bank: 'bri', bank_name: 'BRI', available: true, fee: 3000, fee_payer: 'customer' },
            { bank: 'bni', bank_name: 'BNI', available: false, unavailable_reason: 'disabled' },
          ],
          card: { available: false, unavailable_reason: 'coming_soon' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://pay.piti.id/v1/payments' && method === 'POST') {
      pitiPaymentCounter += 1;
      const req = JSON.parse(body) as Record<string, unknown>;
      const id = `pay_piti_${pitiPaymentCounter}`;
      return new Response(
        JSON.stringify({
          id,
          status: 'pending',
          method: req.method,
          amount: req.amount,
          fee: req.method === 'va' ? 4000 : 0,
          total: req.amount,
          net: Number(req.amount) - (req.method === 'va' ? 4000 : 0),
          fee_payer: 'merchant',
          checkout_url: `https://pay.piti.id/pay/${id}`,
          qris:
            req.method === 'qris'
              ? { content: `000201_PITI_QR_${pitiPaymentCounter}`, expires_at: '2026-12-05T12:05:00Z' }
              : null,
          va:
            req.method === 'va'
              ? { bank: req.va_bank, bank_name: 'Bank Mandiri', number: '7001400002266271' }
              : null,
          expires_at: '2026-12-06T12:00:00Z',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/qris') && url.startsWith('https://pay.piti.id/v1/payments/')) {
      return new Response(
        JSON.stringify({
          id: 'pay_piti_1',
          status: 'pending',
          method: 'qris',
          amount: 75000,
          fee: 0,
          total: 75000,
          net: 75000,
          fee_payer: 'merchant',
          qris: { content: '000201_PITI_QR_REFRESHED', expires_at: '2026-12-05T12:15:00Z' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://api-pay-sandbox.sumopod.com/api/v1/payments' && method === 'POST') {
      sumoPaymentCounter += 1;
      const req = JSON.parse(body) as Record<string, unknown>;
      const amt = Number(req.amount);
      const fee = Math.round(amt * 0.007) + 300;
      return new Response(
        JSON.stringify({
          payment_id: `sp_pay_${sumoPaymentCounter}`,
          order_id: req.order_id,
          status: 'pending',
          amount: amt,
          fee,
          net_amount: amt - fee,
          payment_code: `000201_SUMOPOD_QR_${sumoPaymentCounter}`,
          payment_link_url: `https://pay-sandbox.sumopod.com/p/${sumoPaymentCounter}`,
          expires_at: '2026-12-06T12:00:00Z',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.startsWith('https://undanganku.test/api/webhooks/rare')) {
      return new Response(JSON.stringify({ received: webhookRespondStatus === 200 }), {
        status: webhookRespondStatus,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('Not found', { status: 404 });
  };

  const env: Env = {
    DB: createTestD1(),
    ADMIN_TOKEN: 'admin_secret_123',
    ENCRYPTION_KEY: 'test_master_encryption_key_32bytes',
    PUBLIC_BASE_URL: 'https://api.buildwithrare.com',
    PITI_BASE_URL: 'https://pay.piti.id',
    SUMOPOD_SANDBOX_URL: 'https://api-pay-sandbox.sumopod.com',
    PITI_TEST_API_KEY: 'lbp_test_key',
    PITI_TEST_WEBHOOK_SECRET: 'whsec_piti_test',
    SUMOPOD_SANDBOX_API_KEY: 'sumopod_sb_key',
    SUMOPOD_SANDBOX_WEBHOOK_TOKEN: 'whtok_sumo_sb',
  };

  const app = createApp(mockFetch);

  return {
    app,
    env,
    captured,
    setWebhookStatus(status: number) {
      webhookRespondStatus = status;
    },
    getPitiCreateCount: () => pitiPaymentCounter,
  };
}

describe('Rare Payment Hub end-to-end', () => {
  it('manages projects, dynamic methods, provider switching, idempotency, webhooks, and replay', async () => {
    const h = makeTestHarness();
    const adminHeaders = {
      Authorization: 'Bearer admin_secret_123',
      'Content-Type': 'application/json',
    };

    // 1. Admin creates a project
    const createAppRes = await h.app.request(
      '/admin/api/apps',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          name: 'Undangan Digital',
          app_url: 'https://undanganku.test',
          webhook_url: 'https://undanganku.test/api/webhooks/rare',
          default_provider: 'piti',
          allow_piti_va_fallback: true,
        }),
      },
      h.env,
    );
    expect(createAppRes.status).toBe(201);
    const createPayload = (await createAppRes.json()) as {
      data: Record<string, unknown>;
      one_time_secrets: { test_api_key: string; live_api_key: string; webhook_secret: string };
    };
    const createdApp = createPayload.data;
    const appId = String(createdApp.id);
    const testKey = createPayload.one_time_secrets.test_api_key;
    const webhookSecret = createPayload.one_time_secrets.webhook_secret;
    expect(testKey.startsWith('rare_test_')).toBe(true);
    expect(createdApp.connection_state).toBe('pending_setup');
    // Plaintext keys are never exposed in serialized app data or stored in plaintext in D1
    expect(createdApp.test_api_key).toBeUndefined();
    expect(createdApp.webhook_secret).toBeUndefined();
    const rawRow = (await h.env.DB.prepare('SELECT test_api_key_hash, webhook_secret_enc FROM apps WHERE id = ?')
      .bind(appId)
      .first()) as { test_api_key_hash: string; webhook_secret_enc: string };
    expect(rawRow.test_api_key_hash).not.toBe(testKey);
    expect(rawRow.webhook_secret_enc.startsWith('enc:v1:')).toBe(true);
    expect(rawRow.webhook_secret_enc).not.toContain(webhookSecret);

    const appHeaders = {
      Authorization: `Bearer ${testKey}`,
      'Content-Type': 'application/json',
      'X-Rare-Stack': 'astro+tailwind',
    };

    // 2. App calls /v1/ping → connection_state transitions to sandbox_ready
    const pingRes = await h.app.request(
      '/v1/ping',
      {
        method: 'POST',
        headers: appHeaders,
        body: JSON.stringify({ detected_stack: 'astro+tailwind' }),
      },
      h.env,
    );
    expect(pingRes.status).toBe(200);

    const appsAfterPing = (await (
      await h.app.request('/admin/api/apps', { headers: adminHeaders }, h.env)
    ).json()) as { data: Array<Record<string, unknown>> };
    expect(appsAfterPing.data[0]?.connection_state).toBe('sandbox_ready');
    expect(appsAfterPing.data[0]?.detected_stack).toBe('astro+tailwind');

    // 3. Dynamic GET /v1/methods checks Piti availability (QRIS + Mandiri/BRI VA + CC unavailable)
    const methodsPiti = (await (
      await h.app.request('/v1/methods?amount=50000', { headers: appHeaders }, h.env)
    ).json()) as {
      default_provider: string;
      methods: {
        qris: { available: boolean; provider: string; fee: number };
        va: { available: boolean; banks: Array<{ code: string; available: boolean }> };
        card: { available: boolean; unavailable_reason: string };
      };
    };
    expect(methodsPiti.default_provider).toBe('piti');
    expect(methodsPiti.methods.qris.available).toBe(true);
    expect(methodsPiti.methods.qris.fee).toBe(0);
    expect(methodsPiti.methods.va.available).toBe(true);
    expect(methodsPiti.methods.va.banks.find((b) => b.code === 'mandiri')?.available).toBe(true);
    expect(methodsPiti.methods.va.banks.find((b) => b.code === 'bni')?.available).toBe(false);
    expect(methodsPiti.methods.card.available).toBe(false);
    expect(methodsPiti.methods.card.unavailable_reason).toBe('coming_soon');

    // 4. Create QRIS payment on Piti with Idempotency-Key (replay returns 200 without duplicate upstream call)
    const createPay1 = await h.app.request(
      '/v1/payments',
      {
        method: 'POST',
        headers: { ...appHeaders, 'Idempotency-Key': 'ord-1001' },
        body: JSON.stringify({ amount: 75000, reference: 'INV-1001', method: 'qris' }),
      },
      h.env,
    );
    expect(createPay1.status).toBe(201);
    const pay1 = (await createPay1.json()) as Record<string, unknown>;
    expect(pay1.provider).toBe('piti');
    expect((pay1.qris as { content: string }).content).toBe('000201_PITI_QR_1');

    const createPay1Dup = await h.app.request(
      '/v1/payments',
      {
        method: 'POST',
        headers: { ...appHeaders, 'Idempotency-Key': 'ord-1001' },
        body: JSON.stringify({ amount: 75000, reference: 'INV-1001', method: 'qris' }),
      },
      h.env,
    );
    expect(createPay1Dup.status).toBe(200);
    expect(h.getPitiCreateCount()).toBe(1);

    // 5. Refresh Piti QRIS code
    const refreshedRes = await h.app.request(
      `/v1/payments/${pay1.id}/refresh-qris`,
      { method: 'POST', headers: appHeaders },
      h.env,
    );
    expect(refreshedRes.status).toBe(200);
    const refreshed = (await refreshedRes.json()) as { qris: { content: string } };
    expect(refreshed.qris.content).toBe('000201_PITI_QR_REFRESHED');

    // 6. Switch project to Sumopod in /admin (1 click, zero redeploy!)
    const switchRes = await h.app.request(
      `/admin/api/apps/${appId}`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ default_provider: 'sumopod', allow_piti_va_fallback: true }),
      },
      h.env,
    );
    expect(switchRes.status).toBe(200);

    // 7. New QRIS payment now routes to Sumopod, while VA falls back to Piti!
    const sumoPayRes = await h.app.request(
      '/v1/payments',
      {
        method: 'POST',
        headers: { ...appHeaders, 'Idempotency-Key': 'ord-1002' },
        body: JSON.stringify({ amount: 120000, reference: 'INV-1002', method: 'qris' }),
      },
      h.env,
    );
    expect(sumoPayRes.status).toBe(201);
    const sumoPay = (await sumoPayRes.json()) as Record<string, unknown>;
    expect(sumoPay.provider).toBe('sumopod');
    expect((sumoPay.qris as { content: string }).content).toBe('000201_SUMOPOD_QR_1');

    const vaFallbackRes = await h.app.request(
      '/v1/payments',
      {
        method: 'POST',
        headers: { ...appHeaders, 'Idempotency-Key': 'ord-1003' },
        body: JSON.stringify({
          amount: 250000,
          reference: 'INV-1003',
          method: 'va',
          va_bank: 'mandiri',
        }),
      },
      h.env,
    );
    expect(vaFallbackRes.status).toBe(201);
    const vaPay = (await vaFallbackRes.json()) as Record<string, unknown>;
    expect(vaPay.provider).toBe('piti');
    expect((vaPay.va as { number: string }).number).toBe('7001400002266271');

    // 8. Old pending Piti payment still settles cleanly via inbound Piti webhook (even after switching app to Sumopod!)
    const pitiWebhookBody = JSON.stringify({
      id: 'evt_piti_99',
      type: 'payment.paid',
      data: {
        id: 'pay_piti_1',
        status: 'paid',
        paid_at: '2026-12-05T12:03:00Z',
        amount: 75000,
        fee: 0,
        total: 75000,
        net: 75000,
      },
    });
    const pitiSig = await signRareWebhook(pitiWebhookBody, 'whsec_piti_test');
    const inPitiRes = await h.app.request(
      '/webhooks/piti/test',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'LayerbeatPay-Signature': pitiSig,
        },
        body: pitiWebhookBody,
      },
      h.env,
    );
    expect(inPitiRes.status).toBe(200);

    // Outbound webhook was delivered & signed with app's X-Rare-Signature!
    const outboundPiti = h.captured.find((r) =>
      r.url.startsWith('https://undanganku.test/api/webhooks/rare'),
    );
    expect(outboundPiti).toBeDefined();
    expect(outboundPiti?.headers['x-rare-event']).toBe('payment.paid');
    expect(
      await verifyRareWebhook(
        outboundPiti!.body,
        outboundPiti!.headers['x-rare-signature'],
        webhookSecret,
      ),
    ).toBe(true);

    // Duplicate inbound event is deduplicated
    const dupInPiti = await h.app.request(
      '/webhooks/piti/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'LayerbeatPay-Signature': pitiSig },
        body: pitiWebhookBody,
      },
      h.env,
    );
    expect(((await dupInPiti.json()) as { duplicate: boolean }).duplicate).toBe(true);

    // 9. Inbound Sumopod webhook settles Sumopod payment
    const sumoWebhookBody = JSON.stringify({
      event: 'payment.completed',
      data: {
        payment_id: 'sp_pay_1',
        order_id: 'INV-1002',
        status: 'completed',
        amount: 120000,
        fee: 1140,
        net_amount: 118860,
        paid_at: '2026-12-05T12:04:00Z',
      },
    });
    const inSumoRes = await h.app.request(
      '/webhooks/sumopod/sandbox',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Token': 'whtok_sumo_sb',
        },
        body: sumoWebhookBody,
      },
      h.env,
    );
    expect(inSumoRes.status).toBe(200);

    const sumoAfter = (await (
      await h.app.request(`/v1/payments/${sumoPay.id}`, { headers: appHeaders }, h.env)
    ).json()) as { status: string };
    expect(sumoAfter.status).toBe('paid');

    // 10. Sandbox simulate + failed webhook delivery + admin manual replay
    h.setWebhookStatus(500);
    const simRes = await h.app.request(
      `/v1/payments/${vaPay.id}/simulate`,
      {
        method: 'POST',
        headers: appHeaders,
        body: JSON.stringify({ outcome: 'paid' }),
      },
      h.env,
    );
    expect(simRes.status).toBe(200);
    expect(((await simRes.json()) as { status: string }).status).toBe('paid');

    const deliveriesFail = (await (
      await h.app.request('/admin/api/deliveries?mode=test&errors_only=1', { headers: adminHeaders }, h.env)
    ).json()) as { data: Array<{ id: string; status: string; http_status: number }> };
    expect(deliveriesFail.data.length).toBe(1);
    expect(deliveriesFail.data[0]?.http_status).toBe(500);

    // Endpoint recovers → Admin clicks Replay
    h.setWebhookStatus(200);
    const replayRes = await h.app.request(
      `/admin/api/deliveries/${deliveriesFail.data[0]!.id}/replay`,
      { method: 'POST', headers: adminHeaders },
      h.env,
    );
    expect(replayRes.status).toBe(200);
    expect(((await replayRes.json()) as { data: { status: string; http_status: number } }).data).toMatchObject({
      status: 'succeeded',
      http_status: 200,
    });
  });
});
