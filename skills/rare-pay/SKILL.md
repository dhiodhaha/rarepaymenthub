---
name: rare-pay
description: Integrate a self-hosted Rare Payment Hub (base URL in RARE_PAY_BASE_URL) into any web app with a native, zero-context-switching payment page or modal matching 99.99% of Indonesian payment gateway features (dynamic QRIS, VA 8 banks, optional Credit Card, auto QR refresh, live status, HMAC webhooks, and sandbox testing). Use when adding payments, checkout, QRIS, Virtual Account, Piti, Sumopod, or Rare Pay to a project.
---

# Rare Pay Integration Skill

Wire `<your-hub>` into any repository while keeping the payment UI **100% native to the target app's Brand Hub, design tokens, and framework** so customers never feel they left the app or wonder why a parent company name appeared unexpectedly.

## Workflow

Execute these steps in order. Do not skip detection or verification.

### 1. Inspect the Target Repository First
Never assume Next.js or a fixed UI kit. Read `package.json`, layout/root CSS, and existing components to identify:
- **Framework & router** (Next.js App/Pages, TanStack Start/Router, Astro, SvelteKit, Nuxt, Vite+React, Hono, etc.)
- **Styling & UI primitives** (shadcn/ui, `@ui-sdk/react`, Radix, Base UI, Tailwind tokens, CSS variables, Brand Hub / `DESIGN.md`, dark/light theme)
- **Database / payment history table** (Drizzle, Prisma, Supabase, D1, Convex, or none yet)
- **Rare MCP Server (`https://<your-hub>/mcp`):** If connected in the agent's MCP tools, call `rare_list_projects` / `rare_create_project` to register the project and retrieve one-time credentials automatically, `rare_check_methods` to inspect enabled methods, and `rare_test_webhook` / `rare_simulate_payment` during verification.

See [references/stack-adapters.md](references/stack-adapters.md) for stack detection and Brand Hub adaptation rules.

### 2. Ask Only the 3 Project Decisions Before Coding
Ask the user concisely (with defaults) before generating files:
1. **Checkout surface:** Native **Modal / Sheet** over the current page (recommended for zero context switching) or a **Dedicated `/checkout/:id` route** (or both).
2. **Payment receipt / email behavior:**
   - **History only (default, no email)** — store in the project's own payment history UI/DB.
   - **Project-domain email** — send branded receipt on `payment.paid` via the project's own email provider.
   - **Optional Rare/Cloudflare email fallback** — if the project has no email provider.
   See [references/email-options.md](references/email-options.md).
3. **Parent entity microcopy:** Confirm the legal/merchant name shown on QRIS m-banking apps (e.g., `"PT Rare Studio"`) so the checkout renders calm disclosure copy: *"Pembayaran [Nama Aplikasi] · diproses oleh [Nama Perusahaan]"*.

### 3. Wire Backend Routes & Signed Webhooks
Never expose `RARE_PAY_API_KEY` or `RARE_PAY_WEBHOOK_SECRET` to the browser. Implement thin server routes in the target framework's native server layer:
- `GET /api/payments/methods?amount=...` → proxies `GET /v1/methods` (dynamically knows whether QRIS, VA banks, or Credit Card are available right now).
- `POST /api/payments` → proxies `POST /v1/payments` with a deterministic `Idempotency-Key`.
- `GET /api/payments/:id` & `POST /api/payments/:id/refresh-qris` → status polling & automatic Piti QRIS refresh.
- `POST /api/payments/:id/cancel` → proxies `POST /v1/payments/:id/cancel` when the buyer abandons or switches method.
- `POST /api/payments/:id/simulate` → enabled **only** when using `rare_test_` key for sandbox testing.
- `POST /api/webhooks/rare` → verifies `X-Rare-Signature` (`t=<unix>,v1=<hex>`) against the **raw body**, deduplicates by `event.id`, handles `payment.paid` (including `paid_late: true` and `duplicate_of`), `payment.expired`, `payment.canceled`, and `payment.failed`, and updates the app's order + payment history.

See [references/api-contract.md](references/api-contract.md) for exact endpoints, headers, and verification code.

### 3a. Payment Safety (mandatory: one order, one charge)
A buyer must never pay twice for one order, and an order must never be fulfilled twice. Build these in, then tick each one in the report:
1. **One `reference` per order.** Send the app's order id as `reference` and never reuse it. Rare reuses an open payment for the same method and amount, and refuses a paid order with `409 reference_already_paid`.
2. **Switching method replaces, never adds.** Send `"replace_pending": true` (or cancel first). On `409 reference_has_pending_payment`, keep showing the open payment from `error.details.payment_id`. Never show two payable QR/VA codes for one order.
3. **Fulfill on the server only**, from the verified `payment.paid` webhook or a server-side `GET /v1/payments/:id`. Never from a redirect, `return_url` hit or client state.
4. **Check before fulfilling:** `reference` is the order, `amount` equals the order amount, `mode` matches the key, and the order is not fulfilled yet. Record the payment id and mark the order fulfilled in one database transaction (or a conditional `UPDATE ... WHERE status = 'unpaid'`).
5. **Idempotent everywhere:** dedupe webhooks by `event.id`; the webhook and the status poll may both see `paid`, so fulfillment must be safe to run twice.
6. **Late money still counts.** Piti and Sumopod cannot void a QR/VA, so a canceled or expired payment can still be paid: it arrives as `payment.paid` with `paid_late: true` (plus `canceled_at` if you canceled it). Fulfill if the order is still open; otherwise refund or credit.
7. **`duplicate_of` means refund.** `payment.paid` with `duplicate_of` set: the order was already paid by that payment. Do not fulfill again; refund or credit, and show it to the owner. Rare's /admin marks it **Duplicate · refund**.

### 4. Build the 99.99% Gateway-Parity Native UI
Build the checkout UI using **the target repo's own components and tokens** (e.g., existing shadcn `Dialog`/`Drawer`, `Button`, `Tabs`, `Card`, CSS variables). Must implement every state and capability in [references/wireframe-parity.md](references/wireframe-parity.md):
- Dynamic method tabs driven by `GET /v1/methods` (hide unavailable VA/CC cleanly; never hardcode methods).
- QRIS canvas/SVG render with crisp quiet zone, **Download QR** button, live countdown, automatic silent refresh ~35s before `qris.expires_at`, and calm parent-entity microcopy.
- Virtual Account bank picker (enabled banks only), exact transfer amount + fee breakdown if `fee_payer === "customer"`, one-click copy for VA number and exact amount, and collapsible bank transfer instructions.
- Credit Card secure redirect button if `methods.card.available` is `true`.
- Live polling / status transitions (`pending` → `paid` / `expired` / `canceled` / `failed`), plus a clearly labeled **Simulate Paid** button visible only in `test` mode.

### 5. Verify in Sandbox & Output the Integration Report
1. Call `POST /v1/ping` (with `detected_stack` and `app_url`) so the project shows up as **Connected** in `<your-hub>/admin`.
2. Run a sandbox create + `simulate` + `POST /v1/webhooks/test` check (when `RARE_PAY_API_KEY` is configured).
3. Deliver the mandatory structured report using [references/report-template.md](references/report-template.md).
