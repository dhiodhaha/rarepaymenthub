import { Check, Copy, FolderKanban, Plus, RotateCw, Send, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  AdminApp,
  AdminClient,
  AdminDelivery,
  BankAccount,
  ManualTransferOverride,
  ManualTransferSettings,
  OneTimeSecrets,
  PaymentMode,
  ProviderName,
  TransferDirection,
} from '../../lib/api';
import { formatIdr, formatRelative } from '../../lib/format';
import {
  AccountsEditor,
  DIRECTION_OPTIONS,
  normalizeAccounts,
  validateAccounts,
  validateMaxCode,
  validateMinAmount,
  type FieldErrors,
} from './ManualTransferParts';
import { HoldToConfirm } from '../arc/hold-to-confirm/hold-to-confirm';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CopyButton } from '../ui/CopyButton';
import { EmptyState } from '../ui/EmptyState';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { HUB_ORIGIN } from '../../lib/api';

export interface ProjectsViewProps {
  client: AdminClient;
  apps: AdminApp[];
  mode: PaymentMode;
  searchQuery: string;
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  onChanged: () => Promise<void>;
}

const CONNECTION_BADGE: Record<
  AdminApp['connection_state'],
  { label: string; tone: BadgeTone }
> = {
  connected_live: { label: 'Connected ✓', tone: 'success' },
  sandbox_ready: { label: 'Sandbox', tone: 'info' },
  webhook_error: { label: 'Webhook failed ✕', tone: 'danger' },
  pending_setup: { label: 'Pending', tone: 'neutral' },
};

const PROVIDER_OPTIONS = [
  { value: 'piti', label: 'Piti' },
  { value: 'sumopod', label: 'Sumopod' },
] as const;

const MT_MODE_OPTIONS = [
  { value: 'global', label: 'Use global' },
  { value: 'custom', label: 'Custom' },
] as const;

export function ProjectsView({
  client,
  apps,
  mode,
  searchQuery,
  createOpen,
  onCreateOpenChange,
  onChanged,
}: ProjectsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [oneTimeSecrets, setOneTimeSecrets] = useState<OneTimeSecrets | null>(null);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const selectedApp = apps.find((a) => a.id === selectedId) ?? null;
  const q = searchQuery.trim().toLowerCase();
  const visibleApps = q
    ? apps.filter((a) =>
        `${a.name} ${a.slug} ${a.app_url ?? ''} ${a.detected_stack ?? ''} ${a.default_provider}`
          .toLowerCase()
          .includes(q),
      )
    : apps;

  const connectedLive = apps.filter((a) => a.connection_state === 'connected_live').length;
  const sandboxCount = apps.filter((a) => a.connection_state === 'sandbox_ready').length;
  const errorCount = apps.filter((a) => a.connection_state === 'webhook_error').length;

  async function handleQuickProviderSwitch(app: AdminApp, provider: ProviderName) {
    setBusyAppId(app.id);
    setBanner(null);
    try {
      await client.updateApp(app.id, { default_provider: provider });
      await onChanged();
      setBanner({
        tone: 'success',
        text: `${app.name} → ${provider === 'piti' ? 'Piti' : 'Sumopod'}`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Switch failed.',
      });
    } finally {
      setBusyAppId(null);
    }
  }

  async function handleToggleFallback(app: AdminApp, enabled: boolean) {
    setBusyAppId(app.id);
    try {
      await client.updateApp(app.id, { allow_piti_va_fallback: enabled });
      await onChanged();
    } finally {
      setBusyAppId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <MetricCell label="Total projects" value={apps.length} />
        <MetricCell label="Connected live" value={connectedLive} accent="success" />
        <MetricCell label="Sandbox ready" value={sandboxCount} />
        <MetricCell
          label="Webhook errors"
          value={errorCount}
          accent={errorCount > 0 ? 'danger' : undefined}
        />
      </div>

      {banner && (
        <div
          className={
            banner.tone === 'success'
              ? 'rounded-[8px] border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-[12.5px] font-medium text-[#15803D]'
              : 'rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[12.5px] font-medium text-[#BE123C]'
          }
        >
          {banner.text}
        </div>
      )}

      {visibleApps.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-4 w-4" strokeWidth={1.7} />}
          title={apps.length === 0 ? 'No projects' : 'No matches'}
          description={apps.length === 0 ? 'Add a project to issue hashed API keys.' : 'Clear search to view all.'}
          action={
            apps.length === 0 ? (
              <Button variant="primary" onClick={() => onCreateOpenChange(true)}>
                <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
                Add project
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="rounded-[10px] border border-[#EFEFF2] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEFF2] bg-[#FAFAFB] text-[11.5px] font-medium text-[#6B7080]">
                  <th className="py-2.5 pl-4 pr-4">Project</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Provider</th>
                  <th className="py-2.5 px-3">VA fallback</th>
                  <th className="py-2.5 px-3">Webhook</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">Keys</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F6] text-[13px]">
                {visibleApps.map((app) => {
                  const conn = CONNECTION_BADGE[app.connection_state];
                  const isBusy = busyAppId === app.id;
                  return (
                    <tr
                      key={app.id}
                      className="hover:bg-[#F9FAFB] transition-colors duration-100"
                    >
                      <td className="py-3 pl-4 pr-4">
                        <div className="font-medium text-[#111113]">{app.name}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[#8E93A2]">
                          <span className="font-mono">{app.slug}</span>
                          {app.detected_stack && (
                            <>
                              <span className="text-[#D4D7E0]">·</span>
                              <span>{app.detected_stack}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <Badge tone={conn.tone}>{conn.label}</Badge>
                        <div className="mt-1 text-[11px] text-[#8E93A2] tabular-nums">
                          {formatRelative(app.last_api_call_at)}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <SegmentedControl
                          ariaLabel={`Gateway provider for ${app.name}`}
                          options={PROVIDER_OPTIONS}
                          value={app.default_provider}
                          disabled={isBusy}
                          onChange={(next) => handleQuickProviderSwitch(app, next)}
                        />
                      </td>

                      <td className="py-3 px-3">
                        {app.default_provider === 'piti' ? (
                          <span className="text-[12px] text-[#8E93A2]">Native Piti</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={app.allow_piti_va_fallback}
                              disabled={isBusy}
                              onChange={(next) => handleToggleFallback(app, next)}
                              ariaLabel={`Allow Piti VA fallback for ${app.name}`}
                            />
                            <span className="text-[12px] text-[#464C5E]">
                              {app.allow_piti_va_fallback ? 'VA → Piti' : 'QRIS only'}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 max-w-[240px]">
                        {app.webhook_url ? (
                          <div>
                            <div className="font-mono text-[12px] text-[#464C5E] truncate">
                              {app.webhook_url.replace(/^https?:\/\//, '')}
                            </div>
                            <div
                              className={
                                app.last_webhook_error
                                  ? 'mt-0.5 text-[11px] font-medium text-[#CD3D64]'
                                  : 'mt-0.5 text-[11px] text-[#8E93A2] tabular-nums'
                              }
                            >
                              {app.last_webhook_error
                                ? app.last_webhook_error
                                : app.last_webhook_ok_at
                                  ? `200 OK · ${formatRelative(app.last_webhook_ok_at)}`
                                  : 'Untested'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#8E93A2]">—</span>
                        )}
                      </td>

                      <td className="py-3 pl-3 pr-4 text-right">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setOneTimeSecrets(null);
                            setSelectedId(app.id);
                          }}
                        >
                          Keys
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-[#F2F3F6] px-4 py-2 text-[11.5px] text-[#8E93A2] tabular-nums">
            {visibleApps.length} {visibleApps.length === 1 ? 'project' : 'projects'}
          </div>
        </div>
      )}

      <CreateProjectModal
        open={createOpen}
        onClose={() => onCreateOpenChange(false)}
        client={client}
        onCreated={async (created, secrets) => {
          onCreateOpenChange(false);
          await onChanged();
          setOneTimeSecrets(secrets);
          setSelectedId(created.id);
        }}
      />

      {selectedApp && (
        <ProjectConfigModal
          app={selectedApp}
          mode={mode}
          client={client}
          oneTimeSecrets={oneTimeSecrets}
          onOneTimeSecrets={setOneTimeSecrets}
          onClose={() => {
            setSelectedId(null);
            setOneTimeSecrets(null);
          }}
          onChanged={onChanged}
          onDeleted={async () => {
            setSelectedId(null);
            setOneTimeSecrets(null);
            await onChanged();
          }}
        />
      )}
    </div>
  );
}

function MetricCell({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent?: 'success' | 'danger';
}) {
  return (
    <div className="rounded-[10px] border border-[#EFEFF2] bg-white px-4 py-3">
      <div className="text-[12px] text-[#6B7080]">{label}</div>
      <div
        className={
          accent === 'danger'
            ? 'mt-0.5 text-[20px] font-semibold tracking-[-0.025em] text-[#CD3D64] tabular-nums'
            : accent === 'success'
              ? 'mt-0.5 text-[20px] font-semibold tracking-[-0.025em] text-[#09825D] tabular-nums'
              : 'mt-0.5 text-[20px] font-semibold tracking-[-0.025em] text-[#111113] tabular-nums'
        }
      >
        {value}
      </div>
    </div>
  );
}

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  client: AdminClient;
  onCreated: (app: AdminApp, secrets: OneTimeSecrets) => Promise<void>;
}

function CreateProjectModal({ open, onClose, client, onCreated }: CreateProjectModalProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [appUrl, setAppUrl] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [provider, setProvider] = useState<ProviderName>('piti');
  const [vaFallback, setVaFallback] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await client.createApp({
        name: name.trim(),
        slug: slug.trim() || undefined,
        app_url: appUrl.trim() || undefined,
        webhook_url: webhookUrl.trim() || undefined,
        default_provider: provider,
        allow_piti_va_fallback: vaFallback,
      });
      setName('');
      setSlug('');
      setAppUrl('');
      setWebhookUrl('');
      await onCreated(res.data, res.one_time_secrets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add project">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <Input
          label="Name"
          placeholder="Undangan Digital"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          label="Slug"
          mono
          placeholder="auto"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
        />
        <Input
          label="App URL"
          type="url"
          mono
          placeholder="https://undanganku.id"
          value={appUrl}
          onChange={(e) => setAppUrl(e.target.value)}
        />
        <Input
          label="Webhook URL"
          type="url"
          mono
          placeholder="https://undanganku.id/api/webhooks/rare"
          value={webhookUrl}
          onChange={(e) => setWebhookUrl(e.target.value)}
        />

        <div className="flex items-center justify-between pt-1">
          <span className="text-[12.5px] font-medium text-[#3C4257]">Provider</span>
          <SegmentedControl
            ariaLabel="Default provider"
            options={PROVIDER_OPTIONS}
            value={provider}
            onChange={setProvider}
          />
        </div>

        {provider === 'sumopod' && (
          <div className="flex items-center justify-between rounded-[6px] border border-[#E3E8EE] bg-[#F7F9FC] px-3 py-2">
            <span className="text-[12.5px] font-medium text-[#1A1F36]">Piti VA fallback</span>
            <Switch
              checked={vaFallback}
              onChange={setVaFallback}
              ariaLabel="Allow Piti VA fallback"
            />
          </div>
        )}

        {error && <div className="text-[12.5px] text-[#CD3D64]">{error}</div>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={submitting || !name.trim()}>
            {submitting ? 'Creating…' : 'Create'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface ProjectConfigModalProps {
  app: AdminApp;
  mode: PaymentMode;
  client: AdminClient;
  oneTimeSecrets: OneTimeSecrets | null;
  onOneTimeSecrets: (secrets: OneTimeSecrets | null) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}

function ProjectConfigModal({
  app,
  mode,
  client,
  oneTimeSecrets,
  onOneTimeSecrets,
  onClose,
  onChanged,
  onDeleted,
}: ProjectConfigModalProps) {
  const [name, setName] = useState(app.name);
  const [appUrl, setAppUrl] = useState(app.app_url ?? '');
  const [webhookUrl, setWebhookUrl] = useState(app.webhook_url ?? '');
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState<'test' | 'live' | 'webhook' | null>(null);
  const [testResult, setTestResult] = useState<AdminDelivery | null>(null);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const override = app.manual_transfer ?? null;
  const [globalMt, setGlobalMt] = useState<ManualTransferSettings | null>(null);
  const [mtMode, setMtMode] = useState<'global' | 'custom'>(override ? 'custom' : 'global');
  const [mtDirection, setMtDirection] = useState<TransferDirection | null>(
    override?.direction ?? null,
  );
  const [mtMaxCode, setMtMaxCode] = useState(
    override?.max_code != null ? String(override.max_code) : '',
  );
  const [mtMinAmount, setMtMinAmount] = useState(
    override?.min_amount != null ? String(override.min_amount) : '',
  );
  const [mtOwnAccounts, setMtOwnAccounts] = useState(Boolean(override?.accounts?.length));
  const [mtAccounts, setMtAccounts] = useState<BankAccount[]>(override?.accounts ?? []);
  const [mtErrors, setMtErrors] = useState<FieldErrors>({});

  useEffect(() => {
    let active = true;
    client
      .getManualTransferSettings()
      .then((res) => {
        if (active) setGlobalMt(res.data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client]);

  /** `value` undefined leaves the override alone; null clears it. `ok` false means invalid. */
  function buildManualTransfer(): { value?: ManualTransferOverride | null; ok: boolean } {
    if (mtMode === 'global') {
      setMtErrors({});
      return { value: override ? null : undefined, ok: true };
    }
    const errors: FieldErrors = mtOwnAccounts ? validateAccounts(mtAccounts, 'mt_accounts') : {};
    if (mtMaxCode.trim()) {
      const msg = validateMaxCode(mtMaxCode);
      if (msg) errors.max_code = msg;
    }
    if (mtMinAmount.trim()) {
      const msg = validateMinAmount(mtMinAmount);
      if (msg) errors.min_amount = msg;
    }
    if (mtOwnAccounts && mtAccounts.length === 0) {
      errors.mt_accounts = 'Add an account, or turn this off to use the global accounts.';
    }
    setMtErrors(errors);
    if (Object.keys(errors).length > 0) return { ok: false };

    // Fields this form doesn't edit (enabled, expires_in) stay as they were.
    const value: ManualTransferOverride = { ...(override ?? {}) };
    delete value.max_code;
    delete value.min_amount;
    delete value.accounts;
    value.direction = mtDirection ?? globalMt?.direction ?? 'subtract';
    if (mtMaxCode.trim()) value.max_code = Number(mtMaxCode);
    if (mtMinAmount.trim()) value.min_amount = Number(mtMinAmount);
    if (mtOwnAccounts) value.accounts = normalizeAccounts(mtAccounts);
    return { value, ok: true };
  }

  const hasOneTime = Boolean(
    oneTimeSecrets?.test_api_key || oneTimeSecrets?.live_api_key || oneTimeSecrets?.webhook_secret,
  );

  const envSnippet = hasOneTime
    ? [
        `RARE_PAY_BASE_URL=${HUB_ORIGIN}`,
        oneTimeSecrets?.test_api_key ? `RARE_PAY_TEST_KEY=${oneTimeSecrets.test_api_key}` : null,
        oneTimeSecrets?.live_api_key ? `RARE_PAY_LIVE_KEY=${oneTimeSecrets.live_api_key}` : null,
        oneTimeSecrets?.webhook_secret
          ? `RARE_PAY_WEBHOOK_SECRET=${oneTimeSecrets.webhook_secret}`
          : null,
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const mt = buildManualTransfer();
    if (!mt.ok) {
      setError('Fix the manual transfer fields above.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await client.updateApp(app.id, {
        name: name.trim(),
        app_url: appUrl.trim() || null,
        webhook_url: webhookUrl.trim() || null,
        ...(mt.value !== undefined ? { manual_transfer: mt.value } : {}),
      });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRotate(target: 'test' | 'live' | 'webhook') {
    setRotating(target);
    try {
      const res = await client.rotateAppKey(app.id, target);
      onOneTimeSecrets(res.one_time_secrets);
      await onChanged();
    } finally {
      setRotating(null);
    }
  }

  async function handleTestWebhook() {
    setTestingWebhook(true);
    setError(null);
    try {
      const res = await client.testAppWebhook(app.id, mode);
      setTestResult(res.data);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setTestingWebhook(false);
    }
  }

  async function handleCopyEnv() {
    try {
      await navigator.clipboard.writeText(envSnippet);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 1600);
    } catch {
      // ignore
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={app.name}
      description={`${app.slug} · ${app.id}`}
      className="max-w-2xl max-h-[88vh] overflow-y-auto"
    >
      <div className="space-y-4">
        {hasOneTime && (
          <div className="rounded-[8px] border border-[#09825D]/30 bg-[#DDFCE5]/40 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#09825D]">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.8} />
                Shown once — copy now
              </span>
              <Button size="sm" variant="secondary" onClick={handleCopyEnv}>
                {copiedEnv ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#09825D]" strokeWidth={2} />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                    Copy .env
                  </>
                )}
              </Button>
            </div>
            <div className="space-y-1.5">
              {oneTimeSecrets?.test_api_key && (
                <SecretCopyRow label="Test" value={oneTimeSecrets.test_api_key} />
              )}
              {oneTimeSecrets?.live_api_key && (
                <SecretCopyRow label="Live" value={oneTimeSecrets.live_api_key} />
              )}
              {oneTimeSecrets?.webhook_secret && (
                <SecretCopyRow label="Webhook" value={oneTimeSecrets.webhook_secret} />
              )}
            </div>
          </div>
        )}

        <div className="divide-y divide-[#EBEEF1] border-y border-[#E3E8EE]">
          <StoredKeyRow
            label="Test key"
            tag="SHA-256"
            hint={app.test_api_key_hint}
            rolling={rotating === 'test'}
            onRoll={() => void handleRotate('test')}
          />
          <StoredKeyRow
            label="Live key"
            tag="SHA-256"
            hint={app.live_api_key_hint}
            rolling={rotating === 'live'}
            onRoll={() => void handleRotate('live')}
          />
          <StoredKeyRow
            label="Webhook secret"
            tag="AES-256-GCM"
            hint={app.webhook_secret_hint}
            rolling={rotating === 'webhook'}
            onRoll={() => void handleRotate('webhook')}
          />
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input
              label="App URL"
              type="url"
              mono
              placeholder="https://app.example.com"
              value={appUrl}
              onChange={(e) => setAppUrl(e.target.value)}
            />
          </div>
          <Input
            label="Webhook URL"
            type="url"
            mono
            placeholder="https://app.example.com/api/webhooks/rare"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
          />

          <div className="rounded-[8px] ring-1 ring-inset ring-[#E3E8EE] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#2B3040]">Manual transfer</div>
                <div className="text-[12px] text-[#6B7285]">
                  {mtMode === 'global'
                    ? 'Uses the settings on the Providers page.'
                    : 'Blank fields use the global value.'}
                </div>
              </div>
              <SegmentedControl
                ariaLabel={`Manual transfer settings for ${app.name}`}
                options={MT_MODE_OPTIONS}
                value={mtMode}
                onChange={setMtMode}
              />
            </div>

            {mtMode === 'custom' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12.5px] font-medium text-[#2B3040]">Unique code</span>
                    <SegmentedControl
                      ariaLabel="Unique code direction"
                      options={DIRECTION_OPTIONS}
                      value={mtDirection ?? globalMt?.direction ?? 'subtract'}
                      onChange={setMtDirection}
                      className="self-start"
                    />
                  </div>
                  <Input
                    id="mt-max-code"
                    label="Max unique code"
                    type="number"
                    mono
                    inputMode="numeric"
                    placeholder={globalMt ? String(globalMt.max_code) : ''}
                    value={mtMaxCode}
                    error={mtErrors.max_code}
                    onChange={(e) => setMtMaxCode(e.target.value)}
                  />
                  <Input
                    id="mt-min-amount"
                    label="Minimum amount"
                    type="number"
                    mono
                    inputMode="numeric"
                    placeholder={globalMt ? String(globalMt.min_amount) : ''}
                    hint={
                      globalMt && !mtMinAmount
                        ? `Global: ${formatIdr(globalMt.min_amount)}`
                        : undefined
                    }
                    value={mtMinAmount}
                    error={mtErrors.min_amount}
                    onChange={(e) => setMtMinAmount(e.target.value)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12.5px] text-[#464C5E]">Own bank accounts</span>
                  <Switch
                    checked={mtOwnAccounts}
                    onChange={setMtOwnAccounts}
                    ariaLabel="Use this project's own bank accounts"
                  />
                </div>
                {mtOwnAccounts && (
                  <AccountsEditor
                    accounts={mtAccounts}
                    onChange={setMtAccounts}
                    errors={mtErrors}
                    prefix="mt_accounts"
                  />
                )}
              </>
            )}
          </div>

          {error && <div className="text-[12.5px] text-[#CD3D64]">{error}</div>}

          {testResult && (
            <div className="rounded-[6px] bg-[#F7F9FC] ring-1 ring-inset ring-[#E3E8EE] px-3 py-2 text-[12px] flex items-center justify-between gap-2">
              <span className="font-mono text-[#1A1F36]">
                {testResult.http_status ? `HTTP ${testResult.http_status}` : 'Error'}
                {testResult.duration_ms != null ? ` · ${testResult.duration_ms}ms` : ''}
              </span>
              <Badge tone={testResult.status === 'succeeded' ? 'success' : 'danger'}>
                {testResult.status}
              </Badge>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={testingWebhook || !app.webhook_url}
                onClick={handleTestWebhook}
              >
                <Send className="h-3.5 w-3.5" strokeWidth={1.6} />
                {testingWebhook ? 'Sending…' : 'Test webhook'}
              </Button>
              <HoldToConfirm
                label="Hold to delete"
                confirmedLabel="Deleted"
                tone="danger"
                onConfirm={() => {
                  void client.deleteApp(app.id).then(onDeleted);
                }}
              />
            </div>

            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </Modal>
  );
}

function SecretCopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-16 text-[11.5px] font-medium text-[#3C4257] shrink-0">{label}</span>
      <code className="flex-1 min-w-0 rounded-[5px] bg-white px-2.5 py-1 font-mono text-[11.5px] text-[#1A1F36] ring-1 ring-inset ring-[#E3E8EE] truncate select-all">
        {value}
      </code>
      <CopyButton value={value} ariaLabel={`Copy ${label} secret`} size="sm" />
    </div>
  );
}

function StoredKeyRow({
  label,
  tag,
  hint,
  rolling,
  onRoll,
}: {
  label: string;
  tag: string;
  hint: string;
  rolling: boolean;
  onRoll: () => void;
}) {
  return (
    <div className="py-2.5 flex items-center justify-between gap-3">
      <div className="min-w-0 flex items-center gap-2.5">
        <span className="text-[13px] font-medium text-[#1A1F36] w-28 shrink-0">{label}</span>
        <code className="font-mono text-[12px] text-[#4F5B76] truncate">{hint}</code>
        <Badge tone="neutral" mono>
          {tag}
        </Badge>
      </div>
      <HoldToConfirm
        label={rolling ? 'Rolling…' : 'Hold to roll'}
        confirmedLabel="Rolled"
        tone="neutral"
        duration={900}
        disabled={rolling}
        icon={<RotateCw strokeWidth={1.75} />}
        onConfirm={onRoll}
      />
    </div>
  );
}
