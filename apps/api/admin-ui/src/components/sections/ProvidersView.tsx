import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { Play, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AdminClient,
  AdminOverview,
  ManualTransferSettings,
  PaymentMode,
  ProviderMethodsCheck,
  ProviderName,
  TelegramStatus,
} from '../../lib/api';
import { MANUAL_TRANSFER_LIMITS } from '../../lib/api';
import { formatIdr } from '../../lib/format';
import {
  AccountsEditor,
  DIRECTION_OPTIONS,
  normalizeAccounts,
  validateAccounts,
  validateMaxCode,
  validateMinAmount,
  type FieldErrors,
} from './ManualTransferParts';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CopyButton } from '../ui/CopyButton';
import { Input } from '../ui/Input';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { HUB_ORIGIN } from '../../lib/api';

export interface ProvidersViewProps {
  client: AdminClient;
  overview: AdminOverview | null;
  mode: PaymentMode;
}

const PROVIDER_OPTIONS = [
  { value: 'piti', label: 'Piti' },
  { value: 'sumopod', label: 'Sumopod' },
] as const;

export function ProvidersView({ client, overview, mode }: ProvidersViewProps) {
  const [provider, setProvider] = useState<ProviderName>('piti');
  const [amount, setAmount] = useState('150000');
  const [vaFallback, setVaFallback] = useState(true);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<ProviderMethodsCheck | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleCheckMethods() {
    setChecking(true);
    setError(null);
    try {
      const res = await client.checkProviderMethods({
        mode,
        provider,
        amount: Number(amount) || 150_000,
        allow_va_fallback: vaFallback,
      });
      setCheckResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Method probe failed.');
    } finally {
      setChecking(false);
    }
  }

  const piti = overview?.providers.piti;
  const sumopod = overview?.providers.sumopod;

  return (
    <Tabs defaultValue="credentials" className="space-y-4">
      <TabsList
        aria-label="Provider sections"
        className="inline-flex items-center gap-1 rounded-[8px] bg-[#F5F6F8] p-[2px]"
      >
        <TabsTab
          value="credentials"
          className="px-2.5 py-1 rounded-[6px] text-[12px] font-medium text-[#6B7080] cursor-pointer hover:text-[#111113] data-selected:bg-white data-selected:text-[#111113] data-selected:shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none"
        >
          Upstream gateways
        </TabsTab>
        <TabsTab
          value="inspector"
          className="px-2.5 py-1 rounded-[6px] text-[12px] font-medium text-[#6B7080] cursor-pointer hover:text-[#111113] data-selected:bg-white data-selected:text-[#111113] data-selected:shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none"
        >
          Method availability inspector
        </TabsTab>
      </TabsList>

      <TabsPanel value="credentials">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#F2F3F6] pb-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[#111113]">Piti.id (Layerbeat)</h2>
                <p className="mt-0.5 text-[12px] text-[#6B7080]">
                  QRIS (0% ≤ Rp100k, then 0.7%), Virtual Account 8 banks, optional Credit Card.
                </p>
              </div>
              <Badge tone={piti?.live_configured || piti?.test_configured ? 'success' : 'warning'}>
                {piti?.live_configured ? 'Live ready' : piti?.test_configured ? 'Test ready' : 'Missing'}
              </Badge>
            </div>

            <dl className="divide-y divide-[#F4F5F7] text-[12.5px]">
              <SecretStatusRow name="PITI_TEST_API_KEY" ok={Boolean(piti?.test_configured)} />
              <SecretStatusRow name="PITI_LIVE_API_KEY" ok={Boolean(piti?.live_configured)} />
              <SecretStatusRow
                name="PITI_TEST_WEBHOOK_SECRET"
                ok={Boolean(piti?.test_webhook_secret_configured)}
              />
              <SecretStatusRow
                name="PITI_LIVE_WEBHOOK_SECRET"
                ok={Boolean(piti?.live_webhook_secret_configured)}
              />
            </dl>

            <div className="pt-1 space-y-2">
              <div className="text-[11.5px] font-medium text-[#6B7080]">Inbound webhook endpoints</div>
              <CopyUrlRow
                label="Test"
                url={piti?.inbound_webhook_test ?? `${HUB_ORIGIN}/webhooks/piti/test`}
              />
              <CopyUrlRow
                label="Live"
                url={piti?.inbound_webhook_live ?? `${HUB_ORIGIN}/webhooks/piti/live`}
              />
            </div>
          </section>

          <section className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#F2F3F6] pb-3">
              <div>
                <h2 className="text-[14px] font-semibold text-[#111113]">Sumopod Managed Payment</h2>
                <p className="mt-0.5 text-[12px] text-[#6B7080]">
                  QRIS (0.7% + Rp300). Pair with Piti VA fallback to keep VA active.
                </p>
              </div>
              <Badge
                tone={sumopod?.live_configured || sumopod?.sandbox_configured ? 'success' : 'warning'}
              >
                {sumopod?.live_configured
                  ? 'Live ready'
                  : sumopod?.sandbox_configured
                    ? 'Sandbox ready'
                    : 'Missing'}
              </Badge>
            </div>

            <dl className="divide-y divide-[#F4F5F7] text-[12.5px]">
              <SecretStatusRow
                name="SUMOPOD_SANDBOX_API_KEY"
                ok={Boolean(sumopod?.sandbox_configured)}
              />
              <SecretStatusRow name="SUMOPOD_LIVE_API_KEY" ok={Boolean(sumopod?.live_configured)} />
              <SecretStatusRow
                name="SUMOPOD_SANDBOX_WEBHOOK"
                ok={Boolean(sumopod?.sandbox_webhook_configured)}
              />
              <SecretStatusRow
                name="SUMOPOD_LIVE_WEBHOOK"
                ok={Boolean(sumopod?.live_webhook_configured)}
              />
            </dl>

            <div className="pt-1 space-y-2">
              <div className="text-[11.5px] font-medium text-[#6B7080]">Inbound webhook endpoints</div>
              <CopyUrlRow
                label="Sandbox"
                url={
                  sumopod?.inbound_webhook_sandbox ??
                  `${HUB_ORIGIN}/webhooks/sumopod/sandbox`
                }
              />
              <CopyUrlRow
                label="Live"
                url={
                  sumopod?.inbound_webhook_live ??
                  `${HUB_ORIGIN}/webhooks/sumopod/live`
                }
              />
            </div>
          </section>

          <ManualTransferCard client={client} />
        </div>
      </TabsPanel>

      <TabsPanel value="inspector" className="space-y-4">
        <div className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[#464C5E]">Project default</span>
              <SegmentedControl
                ariaLabel="Simulated provider"
                options={PROVIDER_OPTIONS}
                value={provider}
                onChange={setProvider}
              />
            </div>

            <Input
              label="Amount (IDR)"
              type="number"
              mono
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              wrapperClassName="w-40"
            />

            <div className="flex items-center gap-2 h-8">
              <Switch
                checked={vaFallback}
                onChange={setVaFallback}
                ariaLabel="Allow Piti VA fallback"
              />
              <span className="text-[12.5px] text-[#464C5E]">Allow Piti VA fallback</span>
            </div>
          </div>

          <Button variant="primary" disabled={checking} onClick={handleCheckMethods}>
            <Play className="h-3.5 w-3.5" strokeWidth={2} />
            {checking ? 'Probing…' : `Probe /v1/methods (${mode})`}
          </Button>
        </div>

        {error && <div className="text-[12.5px] text-[#CD3D64]">{error}</div>}

        {checkResult && (
          <div className="rounded-[10px] border border-[#EFEFF2] bg-white divide-y divide-[#F2F3F6] px-4">
            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="font-medium text-[13.5px] text-[#111113]">QRIS</div>
                <div className="text-[12px] text-[#6B7080] tabular-nums">
                  Provider: {checkResult.methods.qris.provider}
                  {checkResult.methods.qris.fee !== null &&
                    ` · Fee ${formatIdr(checkResult.methods.qris.fee)}`}
                </div>
              </div>
              <Badge tone={checkResult.methods.qris.available ? 'success' : 'neutral'}>
                {checkResult.methods.qris.available
                  ? 'Available ✓'
                  : (checkResult.methods.qris.unavailable_reason ?? 'Disabled')}
              </Badge>
            </div>

            <div className="py-3.5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="font-medium text-[13.5px] text-[#111113]">Virtual Account</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {checkResult.methods.va.banks.map((b) => (
                    <Badge key={b.code} tone={b.available ? 'success' : 'neutral'} mono>
                      {b.code.toUpperCase()}
                    </Badge>
                  ))}
                </div>
              </div>
              <Badge tone={checkResult.methods.va.available ? 'success' : 'neutral'}>
                {checkResult.methods.va.available
                  ? `${checkResult.methods.va.banks.filter((b) => b.available).length} banks active`
                  : (checkResult.methods.va.unavailable_reason ?? 'Disabled')}
              </Badge>
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="font-medium text-[13.5px] text-[#111113]">Credit Card</div>
                <div className="text-[12px] text-[#6B7080] tabular-nums">
                  Provider: {checkResult.methods.card.provider}
                  {checkResult.methods.card.fee !== null &&
                    ` · Est. fee ${formatIdr(checkResult.methods.card.fee)}`}
                </div>
              </div>
              <Badge tone={checkResult.methods.card.available ? 'success' : 'neutral'}>
                {checkResult.methods.card.available
                  ? 'Available ✓'
                  : (checkResult.methods.card.unavailable_reason ?? 'Disabled')}
              </Badge>
            </div>

            {checkResult.methods.bank_transfer && (
              <div className="py-3.5 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-[13.5px] text-[#111113]">Manual bank transfer</div>
                  <div className="text-[12px] text-[#6B7080] tabular-nums">
                    No fee · Min {formatIdr(checkResult.methods.bank_transfer.min_amount)}
                  </div>
                </div>
                <Badge tone={checkResult.methods.bank_transfer.available ? 'success' : 'neutral'}>
                  {checkResult.methods.bank_transfer.available
                    ? 'Available ✓'
                    : (checkResult.methods.bank_transfer.unavailable_reason ?? 'Disabled')}
                </Badge>
              </div>
            )}
          </div>
        )}
      </TabsPanel>
    </Tabs>
  );
}

function SecretStatusRow({ name, ok }: { name: string; ok: boolean }) {
  return (
    <div className="py-2 flex items-center justify-between gap-3">
      <dt className="font-mono text-[12px] text-[#3C4257]">{name}</dt>
      <dd>
        <Badge tone={ok ? 'success' : 'neutral'}>{ok ? 'Configured' : 'Not set'}</Badge>
      </dd>
    </div>
  );
}

function CopyUrlRow({ label, url }: { label: string; url: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-[6px] bg-[#F7F9FC] px-3 py-2 ring-1 ring-inset ring-[#E3E8EE]">
      <div className="min-w-0">
        <span className="text-[11.5px] font-medium text-[#697386] mr-2">{label}</span>
        <span className="font-mono text-[12px] text-[#1A1F36] break-all">{url}</span>
      </div>
      <CopyButton value={url} ariaLabel={`Copy ${label} webhook URL`} size="sm" />
    </div>
  );
}

interface ManualDraft {
  enabled: boolean;
  direction: ManualTransferSettings['direction'];
  max_code: string;
  min_amount: string;
  expires_hours: string;
  accounts: ManualTransferSettings['accounts'];
}

function toDraft(s: ManualTransferSettings): ManualDraft {
  return {
    enabled: s.enabled,
    direction: s.direction,
    max_code: String(s.max_code),
    min_amount: String(s.min_amount),
    expires_hours: String(Math.round((s.expires_in / 3600) * 100) / 100),
    accounts: s.accounts,
  };
}

function validateDraft(d: ManualDraft): { errors: FieldErrors; settings: ManualTransferSettings | null } {
  const errors: FieldErrors = validateAccounts(d.accounts);
  const maxCodeError = validateMaxCode(d.max_code);
  if (maxCodeError) errors.max_code = maxCodeError;
  const minAmountError = validateMinAmount(d.min_amount);
  if (minAmountError) errors.min_amount = minAmountError;
  const hours = Number(d.expires_hours);
  const seconds = Math.round(hours * 3600);
  const { min, max } = MANUAL_TRANSFER_LIMITS.expires_in;
  if (d.expires_hours.trim() === '' || !Number.isFinite(hours) || seconds < min || seconds > max) {
    errors.expires_hours = `Use ${min / 3600} to ${max / 3600} hours.`;
  }
  if (d.enabled && d.accounts.length === 0) {
    errors.accounts = 'Add at least one bank account before turning this on.';
  }
  if (Object.keys(errors).length > 0) return { errors, settings: null };
  return {
    errors,
    settings: {
      enabled: d.enabled,
      direction: d.direction,
      max_code: Number(d.max_code),
      min_amount: Number(d.min_amount),
      expires_in: seconds,
      accounts: normalizeAccounts(d.accounts),
    },
  };
}

function ManualTransferCard({ client }: { client: AdminClient }) {
  const [saved, setSaved] = useState<ManualDraft | null>(null);
  const [draft, setDraft] = useState<ManualDraft | null>(null);
  const [telegram, setTelegram] = useState<TelegramStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [telegramUrl, setTelegramUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    client
      .getManualTransferSettings()
      .then((res) => {
        if (!active) return;
        const d = toDraft(res.data);
        setSaved(d);
        setDraft(d);
        setTelegram(res.telegram);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Could not load settings.');
      });
    return () => {
      active = false;
    };
  }, [client]);

  const dirty = Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));

  function patch(next: Partial<ManualDraft>) {
    setDraft((d) => (d ? { ...d, ...next } : d));
    setJustSaved(false);
  }

  async function handleSave() {
    if (!draft) return;
    const { errors: nextErrors, settings } = validateDraft(draft);
    setErrors(nextErrors);
    setSaveError(null);
    if (!settings) return;
    setSaving(true);
    try {
      const res = await client.saveManualTransferSettings(settings);
      const d = toDraft(res.data);
      setSaved(d);
      setDraft(d);
      setJustSaved(true);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConnectTelegram() {
    setConnecting(true);
    setTelegramError(null);
    try {
      const res = await client.setupTelegram();
      setTelegramUrl(res.webhook_url);
    } catch (err) {
      setTelegramError(err instanceof Error ? err.message : 'Could not connect Telegram.');
    } finally {
      setConnecting(false);
    }
  }

  const telegramReady = Boolean(telegram?.configured && telegram.webhook_secret_set);
  const parsedMax = Number(draft?.max_code);
  const sampleCode = Number.isInteger(parsedMax) && parsedMax > 0 ? Math.min(123, parsedMax) : 123;
  const sampleTotal = draft?.direction === 'add' ? 150_000 + sampleCode : 150_000 - sampleCode;
  const errorCount = Object.keys(errors).length;

  return (
    <section className="lg:col-span-2 rounded-[10px] border border-[#EFEFF2] bg-white p-4 space-y-4">
      <div className="flex items-start justify-between gap-3 border-b border-[#F2F3F6] pb-3">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-[#111113]">Manual bank transfer</h2>
          <p className="mt-0.5 text-[12px] text-[#6B7080]">
            The buyer transfers the exact amount to your bank and taps “I’ve paid”. You approve, and
            the project gets payment.paid. No gateway fee.
          </p>
        </div>
        {draft && (
          <div className="flex items-center gap-2 shrink-0 h-6">
            <span className="text-[12.5px] text-[#464C5E]">{draft.enabled ? 'On' : 'Off'}</span>
            <Switch
              checked={draft.enabled}
              onChange={(enabled) => patch({ enabled })}
              ariaLabel="Offer manual bank transfer"
            />
          </div>
        )}
      </div>

      {loadError && <div className="text-[12.5px] text-[#CD3D64]">{loadError}</div>}
      {!draft && !loadError && <div className="h-24" aria-busy="true" />}

      {draft && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-[12.5px] font-medium text-[#2B3040]">Unique code</span>
              <SegmentedControl
                ariaLabel="Unique code direction"
                options={DIRECTION_OPTIONS}
                value={draft.direction}
                onChange={(direction) => patch({ direction })}
                className="self-start"
              />
              <span className="text-[12px] text-[#6B7285] tabular-nums">
                {formatIdr(150_000)} order, code {sampleCode}: buyer sends {formatIdr(sampleTotal)}.
              </span>
            </div>
            <Input
              label="Max unique code"
              type="number"
              mono
              inputMode="numeric"
              value={draft.max_code}
              error={errors.max_code}
              hint={`Codes run from 1 to this number (${MANUAL_TRANSFER_LIMITS.max_code.min} to ${MANUAL_TRANSFER_LIMITS.max_code.max}).`}
              onChange={(e) => patch({ max_code: e.target.value })}
            />
            <Input
              label="Minimum amount (IDR)"
              type="number"
              mono
              inputMode="numeric"
              value={draft.min_amount}
              error={errors.min_amount}
              hint="Smaller orders don’t get this option."
              onChange={(e) => patch({ min_amount: e.target.value })}
            />
            <Input
              label="Expires after (hours)"
              type="number"
              mono
              step="0.25"
              inputMode="decimal"
              value={draft.expires_hours}
              error={errors.expires_hours}
              hint="Unpaid transfers free their code after this."
              onChange={(e) => patch({ expires_hours: e.target.value })}
            />
          </div>

          <div className="space-y-2">
            <div className="text-[11.5px] font-medium text-[#6B7080]">Bank accounts</div>
            <AccountsEditor
              accounts={draft.accounts}
              errors={errors}
              onChange={(accounts) => patch({ accounts })}
            />
          </div>

          <div className="rounded-[8px] ring-1 ring-inset ring-[#E3E8EE] p-3 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#111113]">Telegram approvals</div>
                <p className="mt-0.5 text-[12px] text-[#6B7080]">
                  Get each claim in Telegram with Approve and Reject buttons.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={!telegramReady || connecting}
                onClick={handleConnectTelegram}
              >
                <Send className="h-3.5 w-3.5" strokeWidth={1.6} />
                {connecting ? 'Connecting…' : telegramUrl ? 'Reconnect' : 'Connect Telegram'}
              </Button>
            </div>
            <dl className="divide-y divide-[#F4F5F7] text-[12.5px]">
              <SecretStatusRow name="TELEGRAM_BOT_TOKEN + CHAT_ID" ok={Boolean(telegram?.configured)} />
              <SecretStatusRow name="TELEGRAM_WEBHOOK_SECRET" ok={Boolean(telegram?.webhook_secret_set)} />
            </dl>
            {!telegramReady && (
              <p className="text-[12px] text-[#6B7080]">
                Set these Worker secrets, then connect. You can still approve from Transactions.
              </p>
            )}
            {telegramUrl && <CopyUrlRow label="Connected" url={telegramUrl} />}
            {telegramError && <div className="text-[12.5px] text-[#CD3D64]">{telegramError}</div>}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F2F3F6] pt-3">
            {(saveError || errorCount > 0) && (
              <span role="alert" className="mr-auto text-[12.5px] text-[#CD3D64]">
                {saveError ?? 'Fix the fields marked above.'}
              </span>
            )}
            {dirty && (
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setDraft(saved);
                  setErrors({});
                  setSaveError(null);
                }}
              >
                Discard
              </Button>
            )}
            <Button variant="primary" disabled={saving || !dirty} onClick={handleSave}>
              {saving ? 'Saving…' : justSaved && !dirty ? 'Saved' : 'Save'}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
