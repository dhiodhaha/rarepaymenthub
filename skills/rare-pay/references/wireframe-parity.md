# Checkout Wireframe Options & Dynamic Method Parity

When integrating Rare Payment Hub into a host app, **always present these 4 wireframe archetypes to the user** (or call MCP `rare_get_checkout_blueprint`) so they choose the layout that fits their product, then style it **100% using the host app's own tokens, typography, and component library**.

## 4 Wireframe Archetypes (Mobbin-Backed)

### 1. `split_modal` — 2-Column Upgrade Modal *(Jasper pattern)*
- **Best for:** In-app SaaS plan upgrades (e.g., `/dashboard/plan`) without navigating away.
- **Desktop (`max-w-3xl`):**
  - **Left column:** Payment method selector cards (dynamically built from `GET /v1/methods`) + active payment body (`native_qr` / `native_va` / `redirect`).
  - **Right column:** Plan name, billing cycle, itemized amount + fee + total (`tabular-nums`), primary CTA.
- **Mobile:** Single-column stack (compact summary bar on top, payment surface below).

### 2. `split_page` — 50/50 Dedicated Checkout Page *(Contra / Upwork pattern)*
- **Best for:** Dedicated `/checkout/:orderId` routes, digital products, and shareable invoice links.
- **Desktop (`grid-cols-2 min-h-screen`):**
  - **Left tinted column:** Host brand mark, prominent IDR total, order reference, itemized list.
  - **Right clean column:** Method picker + live payment state (QR / VA / redirect) + real-time polling badge.

### 3. `compact_modal` — Compact Focused Modal *(Uniswap / Telegram pattern)*
- **Best for:** Single-method QRIS flows, fast top-ups, credit packs, and mobile-first UIs.
- **Layout (`max-w-[420px]`, bottom sheet on mobile):**
  - Top bar: `Checkout` title + bold IDR total.
  - Inline method pills (automatically hidden when only 1 method is active).
  - Centered payment surface + countdown + status check.

### 4. `pos_tile_split` — POS Method Tile Grid + Sticky Rail *(Fresha pattern)*
- **Best for:** POS / cashier apps, multi-item carts, and touchscreens.
- **Layout (`2fr / 1fr`):**
  - **Left:** Large tap-friendly tile grid of active methods & individual VA banks (`QRIS`, `Mandiri VA`, `BRI VA`, `BNI VA`, `Card`).
  - **Right sticky rail:** Cart line items, total, and pinned full-width `Pay` button.

---

## Dynamic Display Mode Parity (Zero-Code Provider Switching)

Always branch the payment screen by `payment.display_mode` returned by `POST /v1/payments`:

| `payment.display_mode` | Active Providers | Required UI |
|---|---|---|
| `"native_qr"` | Piti QRIS | Render QR code client-side from `payment.qris.content` + countdown to `payment.qris.expires_at` + `Refresh QR` (`POST /v1/payments/:id/refresh-qris`) when `payment.qris.refreshable === true` + status polling. |
| `"native_va"` | Piti VA (8 banks) | Show `payment.va.bank_name`, large copyable `payment.va.number`, exact copyable total, collapsible bank instructions, and status polling. |
| `"redirect"` | Sumopod QRIS, Piti Card | Branded waiting card with primary CTA opening `payment.checkout_url` (or direct redirect on dedicated checkout route) + `"Cek status"` button polling `GET /v1/payments/:id`. |

> Never trust `return_url` redirect alone as proof of payment — always fulfill orders server-side via the verified `X-Rare-Signature` webhook (`payment.paid`).
