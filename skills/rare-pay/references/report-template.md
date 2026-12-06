# AI Integration Report Template

At the end of every `rare-pay` integration, output this exact structured report (with real observed values — never fabricate test results).

```markdown
## Rare Pay Integration Report

### 1. Detected Project Profile
- **Framework & Router:** <e.g. TanStack Start / Astro / Next.js App Router>
- **Styling & UI Kit:** <e.g. Tailwind CSS v4 + shadcn/ui>
- **Brand Tokens Used:** <primary color, background, font family, radius>
- **Checkout Surface:** <Native Modal/Sheet | Dedicated Route | Both>
- **Receipt Mode:** <Payment History Only | Project-Domain Email | Cloudflare Fallback Email>
- **NMID Disclosure Copy:** `Pembayaran <App Name> · diproses oleh <Legal Entity>`

### 2. Files Added / Modified
- `<path>` — <purpose>

### 3. Environment Variables Required
- `RARE_PAY_BASE_URL=https://<your-hub>`
- `RARE_PAY_API_KEY=<rare_test_... for dev, rare_live_... for prod>`
- `RARE_PAY_WEBHOOK_SECRET=<whsec_... from <your-hub>/admin>`

### 4. Endpoints Wired
- `GET <local methods endpoint>` → `GET /v1/methods`
- `POST <local create payment endpoint>` → `POST /v1/payments` (with `Idempotency-Key`)
- `GET <local status endpoint>` → `GET /v1/payments/:id`
- `POST <local refresh QRIS endpoint>` → `POST /v1/payments/:id/refresh-qris`
- `POST <local cancel endpoint>` → `POST /v1/payments/:id/cancel`
- `POST <local webhook endpoint>` → verifies `X-Rare-Signature`, deduplicates `event.id`, handles `paid` / `paid_late` / `duplicate_of` / `expired` / `canceled` / `failed`

### 4a. Payment Safety
- [ ] One `reference` per order, never reused: <where the order id comes from>
- [ ] Method switch sends `replace_pending: true` or cancels first; `409 reference_has_pending_payment` keeps showing the open payment
- [ ] Fulfillment runs only on the server (webhook or server-side status check), never from a redirect
- [ ] Reference, amount and mode are checked; the order is fulfilled at most once (<transaction / conditional update used>)
- [ ] `paid_late` payments are fulfilled if the order is open, otherwise refunded or credited
- [ ] `duplicate_of` payments are never fulfilled and are surfaced for refund

### 5. Verification Checklist
- [ ] `POST /v1/ping` connection handshake: <PASS / NOT RUN (reason)>
- [ ] `GET /v1/methods` dynamic method probe: <QRIS / VA banks / CC status observed>
- [ ] Sandbox payment create + QRIS/VA render: <PASS / NOT RUN>
- [ ] Sandbox `POST /v1/payments/:id/simulate` → `payment.paid`: <PASS / NOT RUN>
- [ ] Sandbox double-payment check: pay, then create again with the same reference → `409 reference_already_paid`: <PASS / NOT RUN>
- [ ] `POST /v1/webhooks/test` signature verification: <HTTP status & latency / NOT RUN>
- [ ] Build & typecheck: <PASS / errors>

### 6. Next Steps for Production Cutover
1. Register webhook URL `<https://your-domain/api/webhooks/rare>` in `https://<your-hub>/admin`.
2. Switch `RARE_PAY_API_KEY` from `rare_test_...` to `rare_live_...` in production secrets.
3. Choose default provider (`Piti` or `Sumopod`) and VA fallback preference per project in `/admin`.
```
