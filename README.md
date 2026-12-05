# buildwithrare

The **Rare** monorepo:
- **`apps/web`** — [`buildwithrare.com`](https://buildwithrare.com): living WebGL2 thermal-aura hero + Soma wordmark (`/`), plus a local-only After Effects–style `/tuner` stripped from production builds.
- **`apps/api`** — [`api.buildwithrare.com`](https://api.buildwithrare.com): internal Cloudflare Workers payment hub (D1 + Queues + Hono + Drizzle) that routes payments across Indonesian gateways (**Piti.id** QRIS/VA/Card and **Sumopod** QRIS), normalizes HMAC webhooks, hosts the `/admin` console, serves `/llms.txt`, and exposes a remote Streamable HTTP MCP server at `/mcp`.
- **`skills/rare-pay`** — stack-adaptive Agent Skill that inspects any project (Next.js, TanStack, Astro, SvelteKit, Nuxt, Vite, Hono) and builds native checkout UI in that project's own brand rather than a generic hosted checkout page.

---

## Why This Exists

1. **Integrate payment gateways once.** Store Piti.id & Sumopod secrets once in Cloudflare Worker Secrets; every app you build only talks to `api.buildwithrare.com`.
2. **Keep checkout inside your app's brand.** No customer confusion from third-party company names on hosted checkout pages — `skills/rare-pay` builds native QRIS / VA / Card UI directly in each app.
3. **Switch gateways in 1 click.** Flip any project between `Piti` and `Sumopod` from `/admin` (or via MCP) without modifying app code. Existing payments stay on their original provider; new payments route immediately.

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
- **Production browser login:** protect `api.buildwithrare.com/admin` with Cloudflare Access SSO (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`), while keeping `ADMIN_TOKEN` for headless MCP clients.

---

## Connect MCP in Claude Code

Once `api.buildwithrare.com` is deployed:

```bash
claude mcp add --transport http --scope user rare-pay https://api.buildwithrare.com/mcp --header "Authorization: Bearer YOUR_ADMIN_TOKEN"
```

Or drop `.mcp.json` into any project root:

```json
{
  "mcpServers": {
    "rare-pay": {
      "type": "http",
      "url": "https://api.buildwithrare.com/mcp",
      "headers": {
        "Authorization": "Bearer ${RARE_ADMIN_TOKEN}"
      }
    }
  }
}
```

AI-readable endpoint & protocol documentation is served at `https://api.buildwithrare.com/llms.txt`.

---

## Local Development

```bash
bun install

# Landing page + local /tuner (http://localhost:5179/tuner)
bun run dev:web

# Payment API + /admin dev
bun run dev:api

# Verify everything
bun run typecheck
bun run test
bun run build:api
bun run build:web
```

---

## Security

- Project API keys (`rare_test_...`, `rare_live_...`) are **SHA-256 hashed** at rest and shown once at creation/rotation.
- Project `webhook_secret` values are **AES-256-GCM encrypted** at rest using `ENCRYPTION_KEY`.
- Outbound webhooks are signed with `X-Rare-Signature: t=<unix_sec>,v1=<hmac_sha256_hex>` and retried via Cloudflare Queues + DLQ.
