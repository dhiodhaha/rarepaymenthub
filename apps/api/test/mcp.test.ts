import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Env } from '../src/types/env';
import { createTestD1 } from './helpers/mock-d1';

describe('Rare Payment Hub Remote MCP Server (/mcp)', () => {
  it('handles initialize, tools/list, project creation, provider switch, and method probe', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('https://pay.piti.id/v1/methods')) {
        return new Response(
          JSON.stringify({
            qris: { available: true, fee: 0, total: 50000, net: 50000 },
            va: [{ bank: 'mandiri', bank_name: 'Bank Mandiri', available: true, fee: 4000 }],
            card: { available: false, unavailable_reason: 'disabled' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://api-pay-sandbox.sumopod.com/api/v1/payments')) {
        return new Response(
          JSON.stringify({
            payment_id: 'sumo-uuid-1',
            order_id: 'ORD-SUMO-1',
            amount: 99000,
            fee: 993,
            net_amount: 98007,
            currency: 'IDR',
            payment_link_url: 'https://sumo.sandbox.pymnt.global/payment-links/demo-123',
            status: 'pending',
            expires_at: '2026-12-06T10:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('ok', { status: 200 });
    };

    const env: Env = {
      DB: createTestD1(),
      ADMIN_TOKEN: 'mcp_admin_secret',
      ENCRYPTION_KEY: 'mcp_master_encryption_key_32bytes',
      PUBLIC_BASE_URL: 'https://api.buildwithrare.com',
      PITI_TEST_API_KEY: 'lbp_test_mcp',
      SUMOPOD_SANDBOX_API_KEY: 'sumo_sb_mcp',
    };

    const app = createApp(mockFetch);
    const headers = {
      Authorization: 'Bearer mcp_admin_secret',
      'Content-Type': 'application/json',
    };

    const callMcp = async (method: string, params?: Record<string, unknown>) => {
      const res = await app.request(
        '/mcp',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        },
        env,
      );
      expect(res.status).toBe(200);
      return (await res.json()) as {
        result: {
          serverInfo?: { name: string };
          tools?: Array<{ name: string }>;
          structuredContent?: Record<string, unknown>;
          isError?: boolean;
        };
      };
    };

    const init = await callMcp('initialize');
    expect(init.result.serverInfo?.name).toBe('rare-payment-hub');

    const listed = await callMcp('tools/list');
    expect(listed.result.tools?.map((t) => t.name)).toContain('rare_switch_provider');
    expect(listed.result.tools?.map((t) => t.name)).toContain('rare_get_checkout_blueprint');
    expect(listed.result.tools?.length).toBe(10);

    const created = await callMcp('tools/call', {
      name: 'rare_create_project',
      arguments: { name: 'Invitasi App', default_provider: 'piti' },
    });
    expect(created.result.isError).toBe(false);
    const createdData = created.result.structuredContent as {
      slug: string;
      one_time_secrets: { test_api_key: string };
    };
    expect(createdData.slug).toBe('invitasi-app');
    expect(createdData.one_time_secrets.test_api_key.startsWith('rare_test_')).toBe(true);

    const switched = await callMcp('tools/call', {
      name: 'rare_switch_provider',
      arguments: {
        app_id_or_slug: 'invitasi-app',
        default_provider: 'sumopod',
        allow_piti_va_fallback: true,
      },
    });
    expect(switched.result.structuredContent?.default_provider).toBe('sumopod');

    const methods = await callMcp('tools/call', {
      name: 'rare_check_methods',
      arguments: { app_id_or_slug: 'invitasi-app', mode: 'test', amount: 50000 },
    });
    const m = methods.result.structuredContent as {
      methods: { qris: { provider: string; ux: string }; va: { available: boolean; provider: string } };
    };
    expect(m.methods.qris.provider).toBe('sumopod');
    expect(m.methods.qris.ux).toBe('redirect');
    expect(m.methods.va.available).toBe(true);
    expect(m.methods.va.provider).toBe('piti');

    const blueprint = await callMcp('tools/call', {
      name: 'rare_get_checkout_blueprint',
      arguments: { app_id_or_slug: 'invitasi-app', mode: 'test', amount: 99000 },
    });
    const bp = blueprint.result.structuredContent as {
      enabled_methods: Array<{ method: string; ux: string }>;
      wireframe: { states: Array<{ id: string }> };
    };
    expect(bp.enabled_methods.some((x) => x.method === 'qris' && x.ux === 'redirect')).toBe(true);
    expect(bp.wireframe.states.some((s) => s.id === 'pay_redirect')).toBe(true);

    // Sumopod QRIS payment must expose checkout_url + display_mode: "redirect"
    const payRes = await app.request(
      '/v1/payments',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${createdData.one_time_secrets.test_api_key}`,
          'Idempotency-Key': 'idem-sumo-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ amount: 99000, reference: 'ORD-SUMO-1', method: 'qris' }),
      },
      env,
    );
    expect(payRes.status).toBe(201);
    const payJson = (await payRes.json()) as {
      display_mode: string;
      checkout_url: string | null;
    };
    expect(payJson.display_mode).toBe('redirect');
    expect(payJson.checkout_url).toBe('https://sumo.sandbox.pymnt.global/payment-links/demo-123');
  });
});
