import { BookOpen, KeyRound, Terminal } from 'lucide-react';
import { CopyButton } from '../ui/CopyButton';

const CLAUDE_CODE_CMD =
  'claude mcp add --transport http --scope user rare-pay https://api.buildwithrare.com/mcp --header "Authorization: Bearer YOUR_ADMIN_TOKEN"';

const MCP_JSON = `{
  "mcpServers": {
    "rare-pay": {
      "type": "http",
      "url": "https://api.buildwithrare.com/mcp",
      "headers": {
        "Authorization": "Bearer \${RARE_ADMIN_TOKEN}"
      }
    }
  }
}`;

const GEN_ADMIN_TOKEN_CMD =
  'openssl rand -hex 32\nwrangler secret put ADMIN_TOKEN --config apps/api/wrangler.jsonc';

const STEPS = [
  {
    n: '01',
    title: 'One gateway hub for all your apps',
    body: 'Store Piti.id & Sumopod credentials once in Cloudflare Worker Secrets. Every app only talks to api.buildwithrare.com — no more repeating gateway setup per repo.',
  },
  {
    n: '02',
    title: 'Connect any new project via AI + MCP',
    body: 'Install the rare-pay MCP in Claude Code / Cursor and ask your agent to wire checkout. It registers the project, probes live QRIS / VA / Card methods, builds native checkout UI in your app’s brand, and verifies HMAC webhooks.',
  },
  {
    n: '03',
    title: 'Switch providers in 1 click',
    body: 'Flip any project between Piti and Sumopod from Overview or Projects without touching app code. Existing transactions keep their original gateway while new checkouts route immediately.',
  },
];

export function GuideView() {
  return (
    <div className="space-y-4 max-w-5xl">
      {/* What this platform is */}
      <section className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 space-y-3">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#111113]">
          <BookOpen className="h-4 w-4 text-[#2563EB]" strokeWidth={1.75} />
          What Rare Payment Hub does
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {STEPS.map((s) => (
            <div
              key={s.n}
              className="rounded-[8px] border border-[#EFEFF2] bg-[#FAFAFB] p-3.5 space-y-1.5"
            >
              <div className="font-mono text-[11px] font-medium text-[#2563EB]">{s.n}</div>
              <div className="text-[13px] font-medium text-[#111113]">{s.title}</div>
              <p className="text-[12px] leading-[1.55] text-[#525663]">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* MCP + llms.txt */}
      <section className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#111113]">
            <Terminal className="h-4 w-4 text-[#2563EB]" strokeWidth={1.75} />
            Connect AI Agents (Claude Code / Cursor MCP)
          </div>
          <a
            href="/llms.txt"
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[11.5px] text-[#2563EB] hover:underline"
          >
            /llms.txt ↗
          </a>
        </div>

        <div className="space-y-2">
          <div className="text-[12px] font-medium text-[#464C5E]">
            1. Install once in Claude Code (global user scope)
          </div>
          <CodeSnippet value={CLAUDE_CODE_CMD} label="Copy Claude Code MCP install command" />
        </div>

        <div className="space-y-2">
          <div className="text-[12px] font-medium text-[#464C5E]">
            Or add <code className="font-mono text-[#111113]">.mcp.json</code> in a project root
          </div>
          <CodeSnippet value={MCP_JSON} label="Copy .mcp.json" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-[12px]">
          <EndpointRow label="MCP endpoint" value="https://api.buildwithrare.com/mcp" />
          <EndpointRow label="AI documentation" value="https://api.buildwithrare.com/llms.txt" />
        </div>
      </section>

      {/* How to generate ADMIN_TOKEN */}
      <section className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 space-y-3">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#111113]">
          <KeyRound className="h-4 w-4 text-[#2563EB]" strokeWidth={1.75} />
          How to get your ADMIN_TOKEN
        </div>

        <p className="text-[12.5px] leading-[1.6] text-[#525663]">
          <code className="font-mono text-[#111113]">ADMIN_TOKEN</code> is a secret you generate
          yourself — you own this hub, so no external service issues it. Generate a random 64-char
          hex key once, save it to your password manager, and store it as a Cloudflare Worker
          Secret. In production, protect <code className="font-mono text-[#111113]">/admin</code>{' '}
          with Cloudflare Access SSO for browser login and use{' '}
          <code className="font-mono text-[#111113]">ADMIN_TOKEN</code> for MCP CLI clients.
        </p>

        <CodeSnippet value={GEN_ADMIN_TOKEN_CMD} label="Copy ADMIN_TOKEN setup commands" />

        <div className="text-[11.5px] text-[#8E93A2]">
          For local dev, set <code className="font-mono text-[#525663]">ADMIN_TOKEN=...</code> in{' '}
          <code className="font-mono text-[#525663]">apps/api/.dev.vars</code> (gitignored).
        </div>
      </section>
    </div>
  );
}

function CodeSnippet({ value, label }: { value: string; label: string }) {
  return (
    <div className="relative rounded-[8px] border border-[#EFEFF2] bg-[#FAFAFB] px-3 py-2.5 pr-11">
      <pre className="font-mono text-[11.5px] leading-[1.55] text-[#111113] overflow-x-auto whitespace-pre-wrap break-all">
        {value}
      </pre>
      <div className="absolute top-2 right-2">
        <CopyButton value={value} ariaLabel={label} size="sm" />
      </div>
    </div>
  );
}

function EndpointRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#EFEFF2] bg-[#FAFAFB] px-3 py-2">
      <div className="min-w-0">
        <div className="text-[11px] text-[#8E93A2]">{label}</div>
        <div className="font-mono text-[11.5px] text-[#111113] truncate">{value}</div>
      </div>
      <CopyButton value={value} ariaLabel={`Copy ${label}`} size="sm" />
    </div>
  );
}
