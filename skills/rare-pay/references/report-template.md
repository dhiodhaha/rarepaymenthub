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
- `RARE_PAY_BASE_URL=https://api.buildwithrare.com`
- `RARE_PAY_API_KEY=<rare_test_... for dev, rare_live_... for prod>`
- `RARE_PAY_WEBHOOK_SECRET=<whsec_... from api.buildwithrare.com/admin>`

### 4. Endpoints Wired
- `GET <local methods endpoint>` → `GET /v1/methods`
- `POST <local create payment endpoint>` → `POST /v1/payments` (with `Idempotency-Key`)
- `GET <local status endpoint>` → `GET /v1/payments/:id`
- `POST <local refresh QRIS endpoint>` → `POST /v1/payments/:id/refresh-qris`
- `POST <local webhook endpoint>` → verifies `X-Rare-Signature`, deduplicates `event.id`, handles `paid` / `paid_late` / `expired` / `failed`

### 5. Verification Checklist
- [ ] `POST /v1/ping` connection handshake: <PASS / NOT RUN (reason)>
- [ ] `GET /v1/methods` dynamic method probe: <QRIS / VA banks / CC status observed>
- [ ] Sandbox payment create + QRIS/VA render: <PASS / NOT RUN>
- [ ] Sandbox `POST /v1/payments/:id/simulate` → `payment.paid`: <PASS / NOT RUN>
- [ ] `POST /v1/webhooks/test` signature verification: <HTTP status & latency / NOT RUN>
- [ ] Build & typecheck: <PASS / errors>

### 6. Next Steps for Production Cutover
1. Register webhook URL `<https://your-domain/api/webhooks/rare>` in `https://api.buildwithrare.com/admin`.
2. Switch `RARE_PAY_API_KEY` from `rare_test_...` to `rare_live_...` in production secrets.
3. Choose default provider (`Piti` or `Sumopod`) and VA fallback preference per project in `/admin`.
```
