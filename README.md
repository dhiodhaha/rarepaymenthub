# rarepaymenthub

A self-hosted payment hub for Indonesian gateways. Deploy it to your own Cloudflare account, plug in your own Piti.id / Sumopod merchant keys, and every app you build gets QRIS, Virtual Account and card payments, normalized webhooks, and an MCP server your coding agent can drive.

In this README, `<your-hub>` means the URL where you deployed it (for example `pay.example.com`, or `rare-payment-hub.<account>.workers.dev`).

- **`apps/api`** — self-hosted Cloudflare Workers payment hub (D1 + Queues + Hono + Drizzle) that routes payments across Indonesian gateways (**Piti.id** QRIS/VA/Card and **Sumopod** QRIS), normalizes HMAC webhooks, hosts the `/admin` console, serves `/llms.txt`, and exposes a remote Streamable HTTP MCP server at `/mcp`.
- **`skills/rare-pay`** — stack-adaptive Agent Skill that inspects any project (Next.js, TanStack, Astro, SvelteKit, Nuxt, Vite, Hono) and builds native checkout UI in that project's own brand rather than a generic hosted checkout page.

---

## Why This Exists

1. **Integrate payment gateways once.** Store Piti.id & Sumopod secrets once in Cloudflare Worker Secrets; every app you build only talks to `<your-hub>`.
2. **Keep checkout inside your app's brand.** No customer confusion from third-party company names on hosted checkout pages — `skills/rare-pay` builds native QRIS / VA / Card UI directly in each app.
3. **Switch gateways in 1 click.** Flip any project between `Piti` and `Sumopod` from `/admin` (or via MCP) without modifying app code. Existing payments stay on their original provider; new payments route immediately.

---

## Who Can Use This

Rare is **single-tenant software you run yourself**. Each deployment uses **its own** gateway merchant accounts, and money goes straight from the buyer to that merchant account; Rare never holds funds.

- **Fine:** running it for apps you or your company own, with merchant accounts registered to you.
- **Not fine:** letting other people or businesses receive money through *your* merchant account. That makes you a payment aggregator, which breaks gateway terms and needs a Bank Indonesia PJP license.

---

## Self-Hosting

Requires [Bun](https://bun.sh) and a Cloudflare account.

```bash
bun install
cp apps/api/wrangler.example.jsonc apps/api/wrangler.jsonc   # gitignored, per deployment

cd apps/api
bunx wrangler d1 create rare-pay-db             # paste database_id into wrangler.jsonc
bunx wrangler queues create rare-webhook-deliveries
bunx wrangler queues create rare-webhook-deliveries-dlq
bun run db:migrate:remote

# Secrets (see apps/api/.dev.vars.example for the full list)
openssl rand -hex 32 | bunx wrangler secret put ADMIN_TOKEN
openssl rand -hex 32 | bunx wrangler secret put ENCRYPTION_KEY
bunx wrangler secret put SUMOPOD_LIVE_API_KEY   # and/or the PITI_* keys

bun run deploy
```

Optional: uncomment `routes` in `wrangler.jsonc` to serve the hub on your own domain, and set `PUBLIC_BASE_URL` if it should advertise a different URL than the one requests arrive on.

Then register the inbound webhook URLs shown in `/admin` → Providers in your Piti / Sumopod dashboards.

---

## How to Get `ADMIN_TOKEN`

`ADMIN_TOKEN` is a secret **you generate yourself** — no third-party service issues it because you own the hub:

```bash
# 1. Generate a random 64-character hex token (save it in your password manager)
openssl rand -hex 32

# 2. Store it as a Cloudflare Worker Secret for production
wrangler secret put ADMIN_TOKEN --config apps/api/wrangler.jsonc
```

- **Local dev:** copy `apps/api/.dev.vars.example` → `apps/api/.dev.vars` (gitignored) and set `ADMIN_TOKEN=...` + `ENCRYPTION_KEY=...`.
- **Production browser login:** protect `<your-hub>/admin` with Cloudflare Access SSO (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`), while keeping `ADMIN_TOKEN` for headless MCP clients.

---

## Connect MCP in Claude Code

Once `<your-hub>` is deployed:

```bash
claude mcp add --transport http --scope user rare-pay https://<your-hub>/mcp --header "Authorization: Bearer YOUR_ADMIN_TOKEN"
```

Or drop `.mcp.json` into any project root:

```json
{
  "mcpServers": {
    "rare-pay": {
      "type": "http",
      "url": "https://<your-hub>/mcp",
      "headers": {
        "Authorization": "Bearer ${RARE_ADMIN_TOKEN}"
      }
    }
  }
}
```

AI-readable endpoint & protocol documentation is served at `https://<your-hub>/llms.txt`.

---

## Local Development

```bash
bun install

# Payment API + /admin dev
bun run dev:api

# Verify everything
bun run typecheck
bun run test
bun run build:api
```

---

## Security

- Project API keys (`rare_test_...`, `rare_live_...`) are **SHA-256 hashed** at rest and shown once at creation/rotation.
- Project `webhook_secret` values are **AES-256-GCM encrypted** at rest using `ENCRYPTION_KEY`.
- Outbound webhooks are signed with `X-Rare-Signature: t=<unix_sec>,v1=<hmac_sha256_hex>` and retried via Cloudflare Queues + DLQ.

---

## License

[FSL-1.1-ALv2](LICENSE.md) (Functional Source License), a [Fair Source](https://fair.io) license.

- **You can** self-host Rare, modify it, and use it to take payments for your own apps and business, including commercial ones.
- **You can't** offer Rare, or a product substantially like it, as a commercial hosted service or resell it.
- **Two years after each release**, that version becomes Apache-2.0 automatically.

Rare is source-available, not OSI open source.
