import { ExternalLink, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AdminClient, TelegramStatus } from '../../lib/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CopyButton } from '../ui/CopyButton';
import { Input } from '../ui/Input';

const PAIRING_POLL_MS = 3000;

export function TelegramCard({ client, initial }: { client: AdminClient; initial: TelegramStatus | null }) {
  const [status, setStatus] = useState<TelegramStatus | null>(initial);
  const [token, setToken] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<'connect' | 'disconnect' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setStatus(initial), [initial]);

  // While waiting for the owner to press Start, check every few seconds.
  const waitingForStart = Boolean(status?.pairing_link);
  useEffect(() => {
    if (!waitingForStart) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      client
        .getTelegramSettings()
        .then((res) => setStatus(res.data))
        .catch(() => undefined);
    }, PAIRING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [client, waitingForStart]);

  async function connect() {
    setBusy('connect');
    setError(null);
    try {
      const res = await client.connectTelegram(token.trim() ? { bot_token: token.trim() } : {});
      setStatus(res.data);
      setToken('');
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect the bot.');
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy('disconnect');
    setError(null);
    try {
      const res = await client.disconnectTelegram();
      setStatus(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect.');
    } finally {
      setBusy(null);
    }
  }

  const fromAdmin = status?.source === 'settings';
  const showTokenForm = !fromAdmin || editing;

  return (
    <div className="rounded-[8px] ring-1 ring-inset ring-[#E3E8EE] p-3 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#111113]">
            Telegram approvals
            {fromAdmin && status?.chat_linked && <Badge tone="success">Connected</Badge>}
            {fromAdmin && !status?.chat_linked && <Badge tone="warning">Waiting for Start</Badge>}
            {status?.source === 'env' && <Badge tone="neutral">Worker secrets</Badge>}
          </div>
          <p className="mt-0.5 text-[12px] text-[#6B7080]">
            {fromAdmin && status?.bot_username
              ? `Claims are sent by @${status.bot_username} with Approve and Reject buttons.`
              : 'Get each claim in Telegram with Approve and Reject buttons. You can always approve from Transactions too.'}
          </p>
        </div>
        {fromAdmin && !editing && (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setEditing(true)}>
              Change bot
            </Button>
            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={disconnect}>
              {busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
            </Button>
          </div>
        )}
      </div>

      {fromAdmin && status?.pairing_link && !editing && (
        <div className="space-y-2 rounded-[6px] bg-[#F7F9FC] p-3 ring-1 ring-inset ring-[#E3E8EE]">
          <p className="text-[12.5px] text-[#3C4257]">
            Open this link on the Telegram account that should receive approvals and press <b>Start</b>. This page
            updates by itself.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={status.pairing_link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-[#111113] px-3 text-[12.5px] font-medium text-white"
            >
              Open in Telegram
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} />
            </a>
            <CopyButton value={status.pairing_link} ariaLabel="Copy pairing link" size="sm" />
          </div>
        </div>
      )}

      {showTokenForm && (
        <div className="space-y-2">
          {status?.source === 'env' && (
            <p className="text-[12px] text-[#6B7080]">
              Running on Worker secrets. Paste a bot token to manage Telegram from here instead.
            </p>
          )}
          <ol className="list-decimal space-y-0.5 pl-4 text-[12px] text-[#6B7080]">
            <li>
              In Telegram, message{' '}
              <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="text-[#3C4257] underline">
                @BotFather
              </a>{' '}
              and send <code className="font-mono">/newbot</code>.
            </li>
            <li>Paste the token it gives you below. It is stored encrypted.</li>
          </ol>
          <div className="flex flex-wrap items-start gap-2">
            <Input
              aria-label="Bot token"
              type="password"
              mono
              autoComplete="off"
              spellCheck={false}
              placeholder="123456789:AA…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && token.trim()) void connect();
              }}
              wrapperClassName="flex-1 min-w-[220px]"
              className="flex-1 min-w-[220px]"
            />
            <Button size="sm" variant="primary" disabled={!token.trim() || busy !== null} onClick={connect}>
              <Send className="h-3.5 w-3.5" strokeWidth={1.6} />
              {busy === 'connect' ? 'Connecting…' : 'Connect'}
            </Button>
            {editing && (
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="text-[12.5px] text-[#CD3D64]">
          {error}
        </div>
      )}
    </div>
  );
}
