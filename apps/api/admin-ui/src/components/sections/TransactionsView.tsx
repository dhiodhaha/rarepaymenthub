import { ArrowLeftRight, CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AdminApp,
  AdminClient,
  AdminOverview,
  AdminPayment,
  PaymentMode,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateTime, formatIdr } from '../../lib/format';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Select } from '../ui/Select';

export interface TransactionsViewProps {
  client: AdminClient;
  apps: AdminApp[];
  mode: PaymentMode;
  searchQuery: string;
  refreshNonce: number;
  onMutated: () => Promise<void>;
}

type StatusTab = 'all' | 'paid' | 'pending' | 'expired' | 'failed';

const STATUS_META: Record<AdminPayment['status'], { label: string; tone: BadgeTone }> = {
  paid: { label: 'Succeeded ✓', tone: 'success' },
  pending: { label: 'Pending', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'warning' },
  failed: { label: 'Failed ✕', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'info' },
};

const SUMMARY_TABS: Array<{ key: StatusTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'paid', label: 'Succeeded' },
  { key: 'pending', label: 'Pending' },
  { key: 'expired', label: 'Expired' },
  { key: 'failed', label: 'Failed' },
];

export function TransactionsView({
  client,
  apps,
  mode,
  searchQuery,
  refreshNonce,
  onMutated,
}: TransactionsViewProps) {
  const [status, setStatus] = useState<StatusTab>('all');
  const [appId, setAppId] = useState('');
  const [provider, setProvider] = useState('');
  const [counts, setCounts] = useState<AdminOverview['stats']['payments']>({
    all: 0,
    paid: 0,
    pending: 0,
    expired: 0,
    failed: 0,
    refunded: 0,
  });
  const [rows, setRows] = useState<AdminPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [simulatingId, setSimulatingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    client
      .listPayments({
        mode,
        status,
        app_id: appId || undefined,
        provider: provider || undefined,
        q: searchQuery.trim() || undefined,
      })
      .then((res) => {
        if (!active) return;
        setCounts(res.counts);
        setRows(res.data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, mode, status, appId, provider, searchQuery, refreshNonce]);

  async function handleSimulatePaid(payment: AdminPayment) {
    setSimulatingId(payment.id);
    try {
      await client.simulatePayment(payment.id, 'paid');
      await onMutated();
    } finally {
      setSimulatingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-[8px] bg-[#F5F6F8] p-[2px]">
          {SUMMARY_TABS.map((tab) => {
            const active = status === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatus(tab.key)}
                className={cn(
                  'px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer transition-[background-color,color,box-shadow] duration-150',
                  active
                    ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#6B7080] hover:text-[#111113]',
                )}
              >
                {tab.label}
                <span className="ml-1.5 text-[11px] text-[#8E93A2] tabular-nums">
                  {counts[tab.key]}
                </span>
              </button>
            );
          })}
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

          <Select
            dashed
            ariaLabel="Filter by provider"
            value={provider}
            onChange={setProvider}
            options={[
              { value: '', label: '+ Provider: All' },
              { value: 'piti', label: 'Piti' },
              { value: 'sumopod', label: 'Sumopod' },
            ]}
          />
        </div>
      </div>

      {!loading && rows.length === 0 ? (
        <EmptyState
          icon={<ArrowLeftRight className="h-4 w-4" strokeWidth={1.7} />}
          title="No transactions found"
          description={
            mode === 'test'
              ? 'Create a sandbox payment via POST /v1/payments with a rare_test_ key.'
              : 'Live payments appear automatically once projects use rare_live_ keys.'
          }
        />
      ) : (
        <div className="rounded-[10px] border border-[#EFEFF2] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEFF2] bg-[#FAFAFB] text-[11.5px] font-medium text-[#6B7080]">
                  <th className="py-2.5 pl-4 pr-3">Amount</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3">Project</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Method</th>
                  <th className="py-2.5 px-3">Provider</th>
                  {mode === 'test' && <th className="py-2.5 pl-3 pr-4 text-right">Sandbox</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F6] text-[13px]">
                {rows.map((p) => {
                  const st = STATUS_META[p.status];
                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-[#F9FAFB] transition-colors duration-100"
                    >
                      <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                        <span className="font-semibold text-[#111113] tabular-nums">
                          {formatIdr(p.total)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-[#8E93A2]">IDR</span>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {p.paid_late && <Badge tone="warning">Late</Badge>}
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="text-[#111113] truncate max-w-[220px]">
                          {p.description || p.reference}
                        </div>
                        <div className="font-mono text-[11px] text-[#8E93A2]">{p.reference}</div>
                      </td>

                      <td className="py-2.5 px-3 text-[#464C5E] whitespace-nowrap">{p.app_name}</td>

                      <td className="py-2.5 px-3 text-[12px] text-[#6B7080] tabular-nums whitespace-nowrap">
                        {formatDateTime(p.created_at)}
                      </td>

                      <td className="py-2.5 px-3">
                        <span className="font-mono text-[12px] text-[#464C5E]">
                          {p.method === 'va' && p.va
                            ? `VA · ${p.va.bank.toUpperCase()}`
                            : p.method.toUpperCase()}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 capitalize text-[#6B7080]">{p.provider}</td>

                      {mode === 'test' && (
                        <td className="py-2.5 pl-3 pr-4 text-right">
                          {p.status === 'pending' ? (
                            <Button
                              size="sm"
                              variant="link"
                              disabled={simulatingId === p.id}
                              onClick={() => handleSimulatePaid(p)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                              {simulatingId === p.id ? 'Simulating…' : 'Simulate paid'}
                            </Button>
                          ) : (
                            <span className="text-[#D4D7E0]">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-[#F2F3F6] px-4 py-2 text-[11.5px] text-[#8E93A2] tabular-nums">
            {rows.length} {rows.length === 1 ? 'transaction' : 'transactions'}
          </div>
        </div>
      )}
    </div>
  );
}
