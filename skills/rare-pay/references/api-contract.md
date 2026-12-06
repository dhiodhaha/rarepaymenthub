# Rare Payment Hub API Contract (`<your-hub>`)

Base URL: `process.env.RARE_PAY_BASE_URL` (production: `https://<your-hub>`).

## Required Server Environment Variables

```env
RARE_PAY_BASE_URL=https://<your-hub>
RARE_PAY_API_KEY=rare_test_...       # Switch to rare_live_... for production
RARE_PAY_WEBHOOK_SECRET=whsec_...    # Shared signing secret for X-Rare-Signature
```

Never prefix any of these with `NEXT_PUBLIC_`, `VITE_`, or `PUBLIC_`.

## Common Headers

- `Authorization: Bearer ${RARE_PAY_API_KEY}`
- `Content-Type: application/json`
- `X-Rare-Stack: <framework>+<ui>` (optional telemetry shown in `/admin`, e.g. `tanstack-start+shadcn`)
- `Idempotency-Key: <unique-key-per-attempt>` (required on `POST /v1/payments`)

---

## Endpoints

### 1. Handshake / Connection Telemetry
`POST /v1/ping`

```json
{
  "app_url": "https://myapp.example.com",
  "detected_stack": "astro+tailwind",
  "webhook_url": "https://myapp.example.com/api/webhooks/rare"
}
```

Response `200`:
```json
{
  "ok": true,
  "mode": "test",
  "app": {
    "id": "app_...",
    "slug": "myapp",
    "name": "My App",
    "default_provider": "piti",
    "allow_piti_va_fallback": true,
    "webhook_configured": true
  }
}
```

### 2. Dynamic Method Availability
`GET /v1/methods?amount=150000` (optional `&provider=piti|sumopod`)

Always query this before rendering checkout tabs so the UI reflects real-time availability (QRIS limits, enabled VA banks, Credit Card status, and live fee payer).

Response `200`:
```json
{
  "mode": "test",
  "amount": 150000,
  "default_provider": "piti",
  "allow_piti_va_fallback": true,
  "methods": {
    "qris": {
      "method": "qris",
      "code": "qris",
      "label": "QRIS",
      "provider": "piti",
      "available": true,
      "unavailable_reason": null,
      "min_amount": 1000,
      "max_amount": 10000000,
      "fee": 1050,
      "total": 150000,
      "net": 148950,
      "fee_payer": "merchant"
    },
    "va": {
      "available": true,
      "unavailable_reason": null,
      "provider": "piti",
      "banks": [
        {
          "method": "va",
          "code": "mandiri",
          "label": "Bank Mandiri",
          "provider": "piti",
          "available": true,
          "unavailable_reason": null,
          "min_amount": 10000,
          "max_amount": 100000000,
          "fee": 4000,
          "total": 150000,
          "net": 146000,
          "fee_payer": "merchant"
        }
      ]
    },
    "card": {
      "method": "card",
      "code": "card",
      "label": "Kartu Kredit",
      "provider": "piti",
      "available": false,
      "unavailable_reason": "disabled",
      "min_amount": 10000,
      "max_amount": null,
      "fee": 6700,
      "total": 150000,
      "net": 143300,
      "fee_payer": "merchant"
    }
  }
}
```

### 3. Create Payment
`POST /v1/payments` (Header `Idempotency-Key` required)

```json
{
  "amount": 150000,
  "reference": "ORD-2026-0042",
  "method": "qris",
  "va_bank": "mandiri",
  "description": "Undangan Premium — Paket Gold",
  "return_url": "https://myapp.example.com/orders/ORD-2026-0042",
  "expires_in": 3600,
  "customer": {
    "name": "Budi Santoso",
    "email": "budi@example.com",
    "phone": "081234567890"
  }
}
```

- `va_bank` is required only when `method: "va"` (`mandiri | bri | bni | bsi | cimb | permata | maybank | danamon`).
- `provider` is optional — omit it so switching `Piti ↔ Sumopod` from `<your-hub>/admin` works with zero code changes!

Response `201` (or `200` on idempotent replay):
```json
{
  "id": "pay_...",
  "object": "payment",
  "app_id": "app_...",
  "mode": "test",
  "provider": "piti",
  "provider_payment_id": "pay_8Fq2...",
  "reference": "ORD-2026-0042",
  "method": "qris",
  "status": "pending",
  "paid_late": false,
  "currency": "IDR",
  "amount": 150000,
  "fee": 1050,
  "total": 150000,
  "net": 148950,
  "fee_payer": "merchant",
  "description": "Undangan Premium — Paket Gold",
  "qris": {
    "content": "00020101021226...",
    "expires_at": "2026-12-05T12:08:00Z",
    "refreshable": true
  },
  "va": null,
  "card": null,
  "expires_at": "2026-12-05T13:00:00Z",
  "paid_at": null,
  "created_at": "2026-12-05T12:00:00Z",
  "updated_at": "2026-12-05T12:00:00Z"
}
```

**One order, one payment.** `reference` identifies the order:
- Same `reference` + same method and amount while a payment is still open → `200` with that open payment (no new QR/VA).
- Same `reference`, different method/amount/bank while one is open → `409 reference_has_pending_payment` (`error.details.payment_id`). Send `"replace_pending": true` to cancel the open one and create the new one.
- `reference` already paid → `409 reference_already_paid` (`error.details.payment_id`). Use a new reference for a new order.

Extra response fields: `canceled_at` (set after a cancel) and `duplicate_of` (set when another payment for this reference was paid first: refund this one, never fulfill again).

### 3b. Manual Bank Transfer (`method: "bank_transfer"`)

Available when the hub owner enabled it in `/admin` → Providers and `methods.bank_transfer.available` is `true`. No gateway fee.

```json
// POST /v1/payments  { "amount": 99000, "reference": "order-123", "method": "bank_transfer" }
{
  "id": "pay_...",
  "provider": "manual",
  "method": "bank_transfer",
  "display_mode": "native_manual_transfer",
  "status": "pending",
  "amount": 99000,
  "total": 98653,
  "fee": 0,
  "bank_transfer": {
    "direction": "subtract",
    "unique_code": 347,
    "transfer_amount": 98653,
    "accounts": [{ "bank": "bca", "bank_name": "BCA", "account_number": "1234567890", "account_name": "PT Contoh" }],
    "claimed_at": null,
    "proof_url": null,
    "payer_note": null,
    "reviewed_at": null,
    "review_note": null
  },
  "expires_at": "2026-12-06T10:00:00.000Z"
}
```

- Show `bank_transfer.transfer_amount` **exactly**, digits included. The unique code is how the owner matches the transfer in their bank mutation.
- After the buyer transfers, call `POST /v1/payments/:id/claim` with optional `{ "proof_url": "...", "payer_note": "..." }`. The owner gets a Telegram/`/admin` approval request.
- Approval sends the normal `payment.paid` webhook; rejection sends `payment.failed`. Confirmation is manual, so tell the buyer it can take a while outside business hours.
- `409 unique_code_exhausted` means too many pending transfers share this amount; offer another method or retry later.

### 3c. Products, Coupons & Subscriptions

When the project sells plans, don't hardcode prices in the app. The owner manages the catalog in `/admin` or via MCP (`rare_upsert_product`, `rare_create_coupon`), and the app reads it:

- `GET /v1/products` lists active products: `{ id, lookup_key, name, price, interval: "one_time" | "month" | "year", interval_count }`.
- `POST /v1/checkouts` with `Idempotency-Key` and `{ "product": "pro_monthly", "coupon_code": "LAUNCH20", "customer_ref": "<your user id>", "method": "qris" }` returns `{ payment, subscription, pricing }`. Render `payment` exactly like section 3. `pricing` has `list_price`, `discount`, `amount` for the summary.
- Subscriptions start `incomplete` and become `active` when the first payment is paid (`subscription.activated`).
- QRIS and VA can't auto-debit. Rare sends `subscription.due` 3 days before `current_period_end`; the app then asks the customer to pay `POST /v1/subscriptions/:id/renew` (Idempotency-Key `renew-<sub_id>-<current_period_end>`). Paying early or late within the grace period keeps the billing date (`subscription.renewed`).
- Unpaid at period end: `subscription.past_due`; still unpaid 3 days later: `subscription.expired`. Grant access while `status` is `active` or `past_due`; revoke on `expired` or `canceled`.
- `POST /v1/subscriptions/:id/cancel` with `{ "at_period_end": true }` keeps access until the period ends.
- **Free checkouts.** When a coupon (up to 100%) brings the price to Rp0, no gateway is called. The checkout response already has `payment.status: "paid"`, `provider: "rare"`, `method: "free"`, `display_mode: "none"`, and an `active` subscription. Skip the payment screen and show success; the `payment.paid` and `subscription.activated` webhooks still arrive, so the same grant-access code path works. A `forever` 100% coupon renews by itself each period (`subscription.renewed`, no `subscription.due`). A price between Rp1 and Rp999 fails with `amount_too_low`.
- Free access that isn't a purchase (staff, invited or grandfathered users) belongs in the app itself, not in Rare.
- Look up a user's plan with `GET /v1/subscriptions?customer_ref=<your user id>`, but treat webhooks as the source of truth for granting access.

### 4. Get / Check / Refresh QRIS / Simulate
- `GET /v1/payments/:id` — current normalized payment object.
- `POST /v1/payments/:id/check` — force upstream status sync.
- `POST /v1/payments/:id/cancel` — cancels an open payment: `status: "canceled"`, sends `payment.canceled`, idempotent. `409 already_paid` if it was paid before the cancel landed (the body carries the paid payment), `409 not_cancelable` for expired/failed, `409 transfer_claimed` for a manual transfer the buyer already claimed. Piti and Sumopod cannot void the QR/VA, so a canceled payment can still turn `paid` (with `paid_late: true`).
- `POST /v1/payments/:id/refresh-qris` — refreshes short-lived Piti QRIS codes (`qris.refreshable === true`). Safe to call repeatedly; returns updated `qris.content` & `qris.expires_at`.
- `POST /v1/payments/:id/simulate` — **test mode only**, body `{ "outcome": "paid" | "expired" | "failed" }`. Updates payment and dispatches a real signed webhook to your app.
- `POST /v1/webhooks/test` — sends a signed `webhook.test` event immediately and returns HTTP status + latency.

---

## Outbound Webhook Verification (`X-Rare-Signature`)

Headers sent by `<your-hub>`:
- `X-Rare-Signature: t=<unix_seconds>,v1=<hex_hmac_sha256>`
- `X-Rare-Event: payment.paid | payment.expired | payment.canceled | payment.failed | payment.refunded | webhook.test`
- `X-Rare-Delivery: del_...`

Web Crypto verifier (works in Cloudflare Workers, Edge, Node 18+, Bun, Deno):

```ts
export async function verifyRareSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  maxAgeSec = 300,
): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(',').map((s) => {
      const i = s.indexOf('=');
      return i === -1 ? [s.trim(), ''] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isInteger(t)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > maxAgeSec) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${rawBody}`));
  const expected = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (expected.length !== parts.v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  }
  return diff === 0;
}
```

### Mandatory Webhook Rules
1. Always verify against the **raw request body string** (`await request.text()`), never `JSON.stringify(parsed)`.
2. Deduplicate by `event.id` (`evt_...`) so retries never double-fulfill an order.
3. Always handle `payment.paid` even if the local record was already marked `expired` or `canceled` (`data.paid_late === true`). Fulfill if the order is still open, otherwise refund or credit.
4. If `data.duplicate_of` is set, the order was already paid: never fulfill again; refund or credit it.
5. Before fulfilling, check `data.reference`, `data.amount` and `data.mode` against the order, and fulfill each order at most once (conditional update or transaction).
6. Respond `200 OK` within 10 seconds.
