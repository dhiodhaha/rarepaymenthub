# Stack Detection & Brand Hub Adaptation Guide

Before writing a single file, detect the repository's real stack and design system so generated code looks hand-written by that repo's maintainer.

## 1. Detect Framework & Server Layer

Inspect `package.json` and root config files:

| Detected Stack | Server Routes Location | Client UI Pattern |
|---|---|---|
| **Next.js (App Router)** | `src/app/api/payments/**/route.ts` & `src/app/api/webhooks/rare/route.ts` | Client component (`'use client'`) modal/page using repo's `components/ui/*` |
| **Next.js (Pages Router)** | `pages/api/payments/*.ts` & `pages/api/webhooks/rare.ts` (disable `bodyParser` on webhook route for raw body!) | React component |
| **TanStack Start** | `src/routes/api/payments.*.ts` or server functions (`createServerFn`) + API route `src/routes/api/webhooks/rare.ts` | TanStack Router route or modal component |
| **Astro** | `src/pages/api/payments/*.ts` & `src/pages/api/webhooks/rare.ts` (`export const prerender = false`) | Island component matching repo's framework (React / Svelte / Vue / vanilla TS) |
| **SvelteKit** | `src/routes/api/payments/**/+server.ts` & `src/routes/api/webhooks/rare/+server.ts` | Svelte 5 rune component (`$state`, `$effect`) |
| **Nuxt** | `server/api/payments/*.ts` & `server/api/webhooks/rare.post.ts` (`readRawBody(event)`) | Vue SFC component |
| **Vite + React + Hono/Express** | Mount under existing backend router (`src/server/routes/payments.ts`) | React component consuming `/api/payments/*` |

Always report the detected stack in `POST /v1/ping` (`detected_stack: "<framework>+<ui>"`) so `api.buildwithrare.com/admin` displays it accurately.

## 2. Extract Brand Hub & Design System Tokens

Never hardcode generic colors (`#6366f1`, purple gradients, generic gray) when the project already has a brand identity. Check these files in order:
1. `DESIGN.md`, `BRAND.md`, `brand-hub.*`, or `tokens.*`
2. `src/index.css`, `src/app/globals.css`, or `tailwind.config.*` (`--primary`, `--background`, `--foreground`, `--radius`, `--font-sans`, `--font-display`)
3. `components.json` (shadcn/ui config), `@ui-sdk/react` (Vercel UI SDK headless primitives), and existing `components/ui/*` (`Button`, `Dialog`, `Drawer`, `Tabs`, `Card`, `Badge`, `Skeleton`)
4. App metadata / logo (`layout.tsx`, `siteConfig`, `public/logo*`, `assets/`)

### Adaptation Rules
- **Reuse existing UI primitives first:** If the repo has shadcn `Dialog`, `Button`, `Tabs`, or `Skeleton`, import and compose them instead of creating parallel unstyled clones.
- **Inherit theme variables:** Use the project's semantic classes (`bg-background`, `text-foreground`, `bg-primary`, `text-primary-foreground`, `border-border`, `rounded-lg`) so light/dark mode and brand personality carry over automatically.
- **Exception for QRIS readability:** Always keep the QR code container `bg-white text-black p-4 rounded-xl` regardless of dark mode.
- **Match language & tone:** Match the project's UI copy language (Indonesian vs English, formal vs casual — e.g. wedding invitation app uses warm Indonesian copy; developer tool uses concise technical copy).

## 3. Payment History Storage (When Repo Has a Database)

If the repo uses Drizzle, Prisma, Supabase, or D1, add a minimal `payment_transactions` (or `payments`) table storing:
- `id` (`pay_...` from Rare Hub)
- `order_id` / `reference`
- `user_id` (if authenticated)
- `mode` (`test | live`)
- `method` (`qris | va | card`)
- `status` (`pending | paid | expired | failed | refunded`)
- `paid_late` (boolean)
- `amount`, `fee`, `total`, `currency`
- `last_event_id` (unique / idempotency guard against duplicate webhooks)
- `paid_at`, `created_at`, `updated_at`

Expose a clean Payment History section/list inside the app's billing/orders page so users can always inspect their past transactions without needing email receipts.
