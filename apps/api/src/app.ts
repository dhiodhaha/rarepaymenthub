import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { errorPayload, RareApiError } from './lib/errors';
import { PAYMENT_SAFETY_RULES } from './lib/payment-safety';
import type { FetchLike } from './providers/types';
import { createAdminRouter } from './routes/admin';
import { createMcpRouter } from './routes/mcp';
import { createV1Router } from './routes/v1';
import { createWebhooksRouter } from './routes/webhooks';
import type { Env } from './types/env';
import { publicBaseUrl } from './lib/base-url';

export function createApp(fetchFn: FetchLike = fetch) {
  const app = new Hono<{ Bindings: Env }>();

  app.use(
    '/admin/api/*',
    cors({
      origin: '*',
      allowHeaders: ['Authorization', 'Content-Type', 'X-Admin-Token'],
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  app.use(
    '/v1/*',
    cors({
      origin: '*',
      allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Api-Key', 'X-Rare-Stack'],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
    }),
  );

  app.get('/health', (c) =>
    c.json({
      ok: true,
      service: 'rare-payment-hub',
      timestamp: new Date().toISOString(),
    }),
  );

  app.get('/llms.txt', (c) => {
    const base = publicBaseUrl(c.env, c.req.url);
    const txt = [
      `# Rare Payment Hub (${new URL(base).host})`,
      '',
      '> Unified Indonesian payment gateway router (Piti.id QRIS/VA/Card + Sumopod QRIS) with normalized HMAC webhooks, per-project provider switching, and a Remote Streamable HTTP MCP server.',
      '',
      '## MCP Server (Streamable HTTP JSON-RPC 2025-03-26)',
      `- Endpoint: ${base}/mcp`,
      '- Auth: Authorization: Bearer <ADMIN_TOKEN> (or Cloudflare Access JWT)',
      '- Claude Code install:',
      `  claude mcp add --transport http rare-pay ${base}/mcp --header "Authorization: Bearer YOUR_ADMIN_TOKEN"`,
      '',
      '### MCP Tools',
      '- rare_list_projects: List connected projects, connection_state, active provider, VA fallback, webhook health.',
      '- rare_create_project: Register a project and return one-time rare_test_, rare_live_, whsec_, and .env block.',
      '- rare_switch_provider: Instantly switch a project between piti and sumopod (+ allow_piti_va_fallback, webhook_url).',
      '- rare_check_methods: Probe live availability, ux mode (native_qr/native_va/redirect), and fees for QRIS, VA 8 banks, and Credit Card.',
      '- rare_get_checkout_blueprint: Get a dynamic, brand-agnostic checkout wireframe blueprint tailored to active methods & display modes.',
      '- rare_test_webhook: Send a signed webhook.test event and inspect HTTP status + latency.',
      '- rare_list_payments: List recent sandbox/live payments.',
      '- rare_simulate_payment: Simulate paid/expired/failed in sandbox and trigger signed outbound webhook.',
      '- rare_list_deliveries: Inspect outbound webhook delivery logs (supports errors_only).',
      '- rare_replay_delivery: Replay a webhook delivery by ID.',
      '- rare_review_manual_transfer: Approve or reject a manual bank transfer (list them with rare_list_payments status=awaiting_review).',
      '- rare_manual_transfer_settings: Read or replace the global manual bank transfer settings.',
      '- rare_list_products / rare_upsert_product: Manage a project catalog (one_time, month, year) by lookup_key.',
      '- rare_create_coupon: Create percent_off (1-100) or amount_off coupon codes (duration once | forever). 100% = free checkout.',
      '- rare_list_subscriptions: List subscriptions by status or customer_ref.',
      '',
      '## App Payment API (/v1/*)',
      '- Auth: Authorization: Bearer rare_test_... (sandbox) or rare_live_... (live)',
      `- POST ${base}/v1/ping — Connection handshake (optional: app_url, detected_stack, webhook_url)`,
      `- GET  ${base}/v1/methods?amount=150000 — Dynamic availability, ux mode (native_qr | native_va | native_manual_transfer | redirect), & fees. methods.bank_transfer lists destination accounts when manual transfer is enabled.`,
      `- POST ${base}/v1/payments — Create payment (Header: Idempotency-Key required). Always branch UI by display_mode: "native_qr" -> render qris.content; "native_va" -> render va.number; "redirect" -> open/redirect checkout_url (used by Sumopod QRIS & Piti Card); "native_manual_transfer" -> show bank_transfer.transfer_amount (exact, includes the unique code) and bank_transfer.accounts. method: "bank_transfer" creates a manual transfer.`,
      `- GET  ${base}/v1/payments/:id — Read normalized payment status`,
      `- POST ${base}/v1/payments/:id/check — Active upstream status sync`,
      `- POST ${base}/v1/payments/:id/refresh-qris — Refresh short-lived Piti QRIS code`,
      `- POST ${base}/v1/payments/:id/cancel — Cancel an open payment (status "canceled", sends payment.canceled). 409 already_paid if it was paid first.`,
      `- POST ${base}/v1/payments/:id/claim — Manual transfer: buyer pressed "I've transferred" (optional proof_url, payer_note). The owner then approves; payment.paid follows.`,
      `- POST ${base}/v1/payments/:id/simulate — Sandbox only: simulate paid/expired/failed`,
      `- POST ${base}/v1/webhooks/test — Send signed webhook.test to project webhook_url`,
      '',
      '## Products, Coupons & Subscriptions (/v1/*)',
      `- GET  ${base}/v1/products — Active products of this project (price in IDR, interval one_time | month | year)`,
      `- POST ${base}/v1/checkouts — { product: "<id or lookup_key>", coupon_code?, customer_ref?, customer?, method, va_bank? } + Idempotency-Key. Returns { payment, subscription, pricing }. Render payment exactly like POST /v1/payments.`,
      `- GET  ${base}/v1/subscriptions?customer_ref=... and GET /v1/subscriptions/:id`,
      `- POST ${base}/v1/subscriptions/:id/renew — { method, va_bank? } + Idempotency-Key (use "renew-<sub_id>-<current_period_end>"). QRIS/VA cannot auto-debit, so the customer pays each period; paying early or within the grace period keeps the billing date.`,
      `- POST ${base}/v1/subscriptions/:id/cancel — { at_period_end: true } (default) or false for immediate`,
      '- Lifecycle: incomplete -> active -> (due reminder 3 days before) -> past_due at period end -> expired 3 days later. Grant access while status is active or past_due.',
      '- Free checkouts: when a coupon brings the price to Rp0, the response already has payment.status "paid" (provider "rare", method "free", display_mode "none") and the subscription is active. Skip the payment screen; payment.paid and subscription.activated still arrive by webhook. A forever 100% coupon renews by itself (subscription.renewed, no due reminder). Prices between Rp1 and Rp999 are rejected with amount_too_low.',
      '',
      '## Payment Safety (one order, one charge)',
      ...PAYMENT_SAFETY_RULES.map((rule) => `- ${rule}`),
      '',
      '## Outbound Webhooks',
      '- Header: X-Rare-Signature: t=<unix_sec>,v1=<hmac_sha256_hex(t + "." + rawBody, webhook_secret)>',
      '- Events: payment.paid (handle paid_late: true and duplicate_of), payment.expired, payment.canceled, payment.failed, payment.refunded, webhook.test',
      '- Subscription events (data = subscription): subscription.activated, subscription.renewed, subscription.due (ask the customer to renew), subscription.past_due, subscription.expired (revoke access), subscription.canceled, subscription.updated',
      '- Always verify against raw request body and deduplicate by event.id.',
      '',
      '## Inbound Provider Webhook URLs',
      `- Piti Test: ${base}/webhooks/piti/test`,
      `- Piti Live: ${base}/webhooks/piti/live`,
      `- Sumopod Sandbox: ${base}/webhooks/sumopod/sandbox`,
      `- Sumopod Live: ${base}/webhooks/sumopod/live`,
    ].join('\n');
    return c.text(txt, 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  });

  app.route('/v1', createV1Router(fetchFn));
  app.route('/webhooks', createWebhooksRouter(fetchFn));
  app.route('/admin/api', createAdminRouter(fetchFn));
  app.route('/mcp', createMcpRouter(fetchFn));

  app.get('/', (c) => c.redirect('/admin'));

  app.all('*', async (c) => {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.json(
      errorPayload(new RareApiError(404, 'not_found', `Route "${c.req.path}" not found.`)),
      404,
    );
  });

  app.onError((err, c) => {
    if (err instanceof RareApiError) {
      return c.json(errorPayload(err), err.status);
    }
    console.error('[rare-payment-hub]', err);
    return c.json(
      errorPayload(new RareApiError(500, 'internal_error', 'Unexpected internal error.')),
      500,
    );
  });

  return app;
}
