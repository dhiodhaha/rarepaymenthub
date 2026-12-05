import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { Play } from 'lucide-react';
import { useState } from 'react';
import type {
  AdminClient,
  AdminOverview,
  PaymentMode,
  ProviderMethodsCheck,
  ProviderName,
} from '../../lib/api';
import { formatIdr } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CopyButton } from '../ui/CopyButton';
import { Input } from '../ui/Input';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';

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
                url={piti?.inbound_webhook_test ?? 'https://api.buildwithrare.com/webhooks/piti/test'}
              />
              <CopyUrlRow
                label="Live"
                url={piti?.inbound_webhook_live ?? 'https://api.buildwithrare.com/webhooks/piti/live'}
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
                  'https://api.buildwithrare.com/webhooks/sumopod/sandbox'
                }
              />
              <CopyUrlRow
                label="Live"
                url={
                  sumopod?.inbound_webhook_live ??
                  'https://api.buildwithrare.com/webhooks/sumopod/live'
                }
              />
            </div>
          </section>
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
