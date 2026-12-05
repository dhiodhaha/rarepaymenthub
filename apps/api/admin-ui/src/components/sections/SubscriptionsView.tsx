import { Play, Repeat, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AdminApp,
  AdminClient,
  AdminSubscription,
  MaintenanceReport,
  PaymentMode,
  SubscriptionStatus,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatIdr } from '../../lib/format';
import { HoldToConfirm } from '../arc/hold-to-confirm/hold-to-confirm';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { BillingNote, intervalLabel } from './commerce-parts';

export interface SubscriptionsViewProps {
  client: AdminClient;
  apps: AdminApp[];
  mode: PaymentMode;
  refreshNonce: number;
}

type StatusTab = 'all' | SubscriptionStatus;

const STATUS_TABS: Array<{ key: StatusTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'past_due', label: 'Past due' },
  { key: 'incomplete', label: 'Incomplete' },
  { key: 'canceled', label: 'Canceled' },
  { key: 'expired', label: 'Expired' },
];

const STATUS_META: Record<SubscriptionStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  past_due: { label: 'Past due', tone: 'warning' },
  incomplete: { label: 'Incomplete', tone: 'neutral' },
  canceled: { label: 'Canceled', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'danger' },
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function describeReport(r: MaintenanceReport): string {
  const parts = [
    plural(r.due, 'reminder sent', 'reminders sent'),
    `${r.past_due} moved to past due`,
    `${r.expired} expired`,
    `${r.canceled} canceled at period end`,
    plural(r.abandoned, 'unpaid checkout closed', 'unpaid checkouts closed'),
  ];
  return parts.join(', ');
}

export function SubscriptionsView({ client, apps, mode, refreshNonce }: SubscriptionsViewProps) {
  const [status, setStatus] = useState<StatusTab>('all');
  const [appId, setAppId] = useState('');
  const [rows, setRows] = useState<AdminSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AdminSubscription | null>(null);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<MaintenanceReport | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    client
      .listSubscriptions({ mode, status, app_id: appId || undefined })
      .then((res) => {
        if (active) setRows(res.data);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Could not load subscriptions.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, mode, status, appId, refreshNonce, reloadNonce]);

  async function handleRunCheck() {
    setRunning(true);
    setRunError(null);
    setReport(null);
    try {
      const res = await client.runSubscriptionMaintenance();
      setReport(res.data);
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Renewal check failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <div className="inline-flex items-center gap-1 rounded-[8px] bg-[#F5F6F8] p-[2px]">
            {STATUS_TABS.map((tab) => {
              const active = status === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatus(tab.key)}
                  className={cn(
                    'px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer whitespace-nowrap transition-[background-color,color,box-shadow] duration-150',
                    active
                      ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#6B7080] hover:text-[#111113]',
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            dashed
            ariaLabel="Filter by project"
            value={appId}
            onChange={setAppId}
            options={[
              { value: '', label: '+ Project: All' },
              ...apps.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
          <Button size="sm" variant="secondary" disabled={running} onClick={handleRunCheck}>
            <Play className="h-3.5 w-3.5" strokeWidth={2} />
            {running ? 'Checking…' : 'Run renewal check'}
          </Button>
        </div>
      </div>

      <BillingNote />

      {(report || runError) && (
        <div
          role="status"
          className={
            runError
              ? 'rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[12.5px] font-medium text-[#BE123C]'
              : 'rounded-[8px] border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-[12.5px] text-[#15803D]'
          }
        >
          {runError ?? (
            <>
              <span className="font-medium">Renewal check done.</span>{' '}
              <span className="tabular-nums">{describeReport(report!)}.</span>{' '}
              <span className="text-[#3F6B4F]">Covers all projects, test and live.</span>
            </>
          )}
        </div>
      )}

      {loadError && <div className="text-[12.5px] text-[#CD3D64]">{loadError}</div>}

      {!loading && rows.length === 0 ? (
        <EmptyState
          icon={<Repeat className="h-4 w-4" strokeWidth={1.7} />}
          title="No subscriptions"
          description={
            status === 'all'
              ? `Subscriptions to monthly or yearly products show up here (${mode} mode).`
              : 'No subscriptions with this status.'
          }
        />
      ) : (
        <div className="rounded-[10px] border border-[#EFEFF2] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEFF2] bg-[#FAFAFB] text-[11.5px] font-medium text-[#6B7080]">
                  <th className="py-2.5 pl-4 pr-3">Customer</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Current period</th>
                  <th className="py-2.5 px-3">Project</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F6] text-[13px]">
                {rows.map((s) => {
                  const st = STATUS_META[s.status];
                  const who = s.customer?.name || s.customer?.email || s.customer_ref || 'Unknown';
                  const sub = [s.customer?.name ? s.customer.email : null, s.customer_ref]
                    .filter((x): x is string => Boolean(x) && x !== who)
                    .join(' · ');
                  const ended = s.status === 'canceled' || s.status === 'expired';
                  return (
                    <tr key={s.id} className="hover:bg-[#F9FAFB] transition-colors duration-100">
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="text-[#111113] truncate max-w-[220px]">{who}</div>
                        {sub && (
                          <div className="font-mono text-[11px] text-[#8E93A2] truncate max-w-[220px]">
                            {sub}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {s.product ? (
                          <>
                            <div className="text-[#111113] whitespace-nowrap">{s.product.name}</div>
                            <div className="text-[11.5px] text-[#8E93A2] tabular-nums whitespace-nowrap">
                              {formatIdr(s.product.price)} ·{' '}
                              {intervalLabel(s.product.interval, s.product.interval_count)}
                            </div>
                          </>
                        ) : (
                          <span className="font-mono text-[12px] text-[#8E93A2]">{s.product_id}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {s.cancel_at_period_end && !ended && (
                            <Badge tone="warning">Cancels at period end</Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[12px] text-[#6B7080] tabular-nums whitespace-nowrap">
                        {s.current_period_start || s.current_period_end
                          ? `${formatDate(s.current_period_start)} – ${formatDate(s.current_period_end)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-[#464C5E] whitespace-nowrap">{s.app_name}</td>
                      <td className="py-2.5 pl-3 pr-4 text-right">
                        {ended ? (
                          <span className="text-[#D4D7E0]">—</span>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => setCancelTarget(s)}>
                            <X className="h-3.5 w-3.5" strokeWidth={1.8} />
                            Cancel
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-[#F2F3F6] px-4 py-2 text-[11.5px] text-[#8E93A2] tabular-nums">
            {plural(rows.length, 'subscription', 'subscriptions')}
          </div>
        </div>
      )}

      {cancelTarget && (
        <CancelModal
          client={client}
          subscription={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onCanceled={(updated) => {
            setRows((list) =>
              list.map((r) =>
                r.id === updated.id
                  ? { ...r, ...updated, product: updated.product ?? r.product, app_name: r.app_name }
                  : r,
              ),
            );
            setCancelTarget(null);
          }}
        />
      )}
    </div>
  );
}

function CancelModal({
  client,
  subscription: s,
  onClose,
  onCanceled,
}: {
  client: AdminClient;
  subscription: AdminSubscription;
  onClose: () => void;
  onCanceled: (s: AdminSubscription) => void;
}) {
  // Only an active subscription has a paid period to run out; anything else ends now.
  const canWait = s.status === 'active' && !s.cancel_at_period_end;
  const [choice, setChoice] = useState<'period_end' | 'now'>(canWait ? 'period_end' : 'now');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(atPeriodEnd: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await client.cancelSubscription(s.id, atPeriodEnd);
      onCanceled({ ...s, ...res.data, app_name: s.app_name });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed.');
      setBusy(false);
    }
  }

  const options = [
    ...(canWait
      ? [
          {
            value: 'period_end' as const,
            title: 'At period end',
            body: `Access continues until ${formatDate(s.current_period_end)}. No renewal reminder is sent, and the app gets subscription.updated now.`,
          },
        ]
      : []),
    {
      value: 'now' as const,
      title: 'Now',
      body: 'Access ends right away and the app gets subscription.canceled. There is no refund.',
    },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title="Cancel subscription?"
      description={`${s.product?.name ?? s.product_id} · ${s.customer_ref ?? s.id}`}
    >
      <div className="space-y-3.5">
        {s.cancel_at_period_end && (
          <p className="text-[12.5px] text-[#464C5E]">
            This already cancels on {formatDate(s.current_period_end)}. You can end it now instead.
          </p>
        )}

        <div role="radiogroup" aria-label="When to cancel" className="space-y-2">
          {options.map((opt) => {
            const on = choice === opt.value;
            return (
              <label
                key={opt.value}
                className={cn(
                  'flex items-start gap-2.5 rounded-[8px] px-3 py-2.5 cursor-pointer ring-1 ring-inset transition-[background-color,box-shadow] duration-150',
                  on ? 'ring-[#111113] bg-[#FAFAFB]' : 'ring-[#E3E8EE] hover:bg-[#F9FAFB]',
                )}
              >
                <input
                  type="radio"
                  name="cancel-when"
                  value={opt.value}
                  checked={on}
                  onChange={() => setChoice(opt.value)}
                  className="mt-[3px] accent-[#111113]"
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-[#111113]">{opt.title}</span>
                  <span className="block text-[12px] text-[#6B7080]">{opt.body}</span>
                </span>
              </label>
            );
          })}
        </div>

        {error && (
          <div role="alert" className="text-[12.5px] text-[#CD3D64]">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Keep subscription
          </Button>
          {choice === 'period_end' ? (
            <Button variant="danger" disabled={busy} onClick={() => void submit(true)}>
              {busy ? 'Canceling…' : 'Cancel at period end'}
            </Button>
          ) : (
            <HoldToConfirm
              label={busy ? 'Canceling…' : 'Hold to cancel now'}
              confirmedLabel="Canceled"
              tone="danger"
              icon={<X strokeWidth={1.8} />}
              disabled={busy}
              confirmed={false}
              onConfirm={() => void submit(false)}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
