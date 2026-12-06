import { ArrowLeftRight, Check, CheckCircle2, ExternalLink } from 'lucide-react';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import type {
  AdminApp,
  AdminClient,
  AdminPayment,
  PaymentCounts,
  PaymentMode,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import {
  formatDateTime,
  formatIdr,
  methodLabel,
  providerLabel,
  safeHttpUrl,
} from '../../lib/format';
import { HoldToConfirm } from '../arc/hold-to-confirm/hold-to-confirm';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CopyButton } from '../ui/CopyButton';
import { EmptyState } from '../ui/EmptyState';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { isAwaitingReview, TransferAmount } from './ManualTransferParts';

export interface TransactionsViewProps {
  client: AdminClient;
  apps: AdminApp[];
  mode: PaymentMode;
  searchQuery: string;
  refreshNonce: number;
  onMutated: () => Promise<void>;
}

type StatusTab = 'all' | 'awaiting_review' | 'paid' | 'pending' | 'expired' | 'failed';

const STATUS_META: Record<AdminPayment['status'], { label: string; tone: BadgeTone }> = {
  paid: { label: 'Succeeded ✓', tone: 'success' },
  pending: { label: 'Pending', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'warning' },
  failed: { label: 'Failed ✕', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'info' },
  canceled: { label: 'Canceled', tone: 'neutral' },
};

const SUMMARY_TABS: Array<{ key: StatusTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'awaiting_review', label: 'Awaiting review' },
  { key: 'paid', label: 'Succeeded' },
  { key: 'pending', label: 'Pending' },
  { key: 'expired', label: 'Expired' },
  { key: 'failed', label: 'Failed' },
];

const EMPTY_COUNTS: PaymentCounts = {
  all: 0,
  paid: 0,
  pending: 0,
  expired: 0,
  failed: 0,
  refunded: 0,
  canceled: 0,
  awaiting_review: 0,
};

const stop = (e: MouseEvent) => e.stopPropagation();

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
  const [counts, setCounts] = useState<PaymentCounts>(EMPTY_COUNTS);
  const [rows, setRows] = useState<AdminPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [simulatingId, setSimulatingId] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [approvedIds, setApprovedIds] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminPayment | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminPayment | null>(null);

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

  async function handleApprove(payment: AdminPayment) {
    setApprovingId(payment.id);
    setActionError(null);
    try {
      const res = await client.reviewPayment(payment.id, 'approve');
      setApprovedIds((prev) => new Set(prev).add(payment.id));
      setDetail((d) => (d?.id === payment.id ? { ...d, ...res.data } : d));
      await onMutated();
    } catch (err) {
      setActionError(
        `Could not approve ${payment.reference}: ${err instanceof Error ? err.message : 'request failed.'}`,
      );
    } finally {
      setApprovingId(null);
    }
  }

  async function handleReject(payment: AdminPayment, note: string) {
    setActionError(null);
    await client.reviewPayment(payment.id, 'reject', note.trim() || undefined);
    setRejectTarget(null);
    await onMutated();
  }

  function reviewActions(p: AdminPayment, layout: 'row' | 'detail') {
    const approving = approvingId === p.id;
    return (
      <div
        className={cn(
          'flex items-center gap-2',
          layout === 'row' ? 'justify-end' : 'flex-wrap justify-end',
        )}
      >
        <Button
          size="sm"
          variant="ghost"
          disabled={approving || approvedIds.has(p.id)}
          onClick={() => {
            setDetail(null);
            setRejectTarget(p);
          }}
        >
          Reject
        </Button>
        <HoldToConfirm
          label={approving ? 'Approving…' : 'Hold to approve'}
          confirmedLabel="Approved"
          tone="neutral"
          icon={<Check strokeWidth={1.9} />}
          disabled={approving}
          confirmed={approvedIds.has(p.id)}
          onConfirm={() => void handleApprove(p)}
        />
      </div>
    );
  }

  const awaitingCount = counts.awaiting_review ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <div className="inline-flex items-center gap-1 rounded-[8px] bg-[#F5F6F8] p-[2px]">
            {SUMMARY_TABS.map((tab) => {
              const active = status === tab.key;
              const count = counts[tab.key] ?? 0;
              const flag = tab.key === 'awaiting_review' && count > 0;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatus(tab.key)}
                  className={cn(
                    'px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer whitespace-nowrap transition-[background-color,color,box-shadow] duration-150',
                    active
                      ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#6B7080] hover:text-[#111113]',
                  )}
                >
                  {tab.label}
                  <span
                    className={cn(
                      'ml-1.5 text-[11px] tabular-nums',
                      flag
                        ? 'rounded-[4px] bg-[#FFF3D6] px-1 py-[1px] font-medium text-[#983705]'
                        : 'text-[#8E93A2]',
                    )}
                  >
                    {count}
                  </span>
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

          <Select
            dashed
            ariaLabel="Filter by provider"
            value={provider}
            onChange={setProvider}
            options={[
              { value: '', label: '+ Provider: All' },
              { value: 'piti', label: 'Piti' },
              { value: 'sumopod', label: 'Sumopod' },
              { value: 'manual', label: 'Manual transfer' },
            ]}
          />
        </div>
      </div>

      {status === 'awaiting_review' && awaitingCount > 0 && (
        <p className="text-[12.5px] text-[#6B7080]">
          Check your bank mutation for the exact amount before you approve. Approving sends
          payment.paid to the project.
        </p>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[12.5px] font-medium text-[#BE123C]"
        >
          {actionError}
        </div>
      )}

      {!loading && rows.length === 0 ? (
        <EmptyState
          icon={<ArrowLeftRight className="h-4 w-4" strokeWidth={1.7} />}
          title={status === 'awaiting_review' ? 'Nothing to review' : 'No transactions found'}
          description={
            status === 'awaiting_review'
              ? 'Manual bank transfers show up here until you approve or reject them.'
              : mode === 'test'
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
                  <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F6] text-[13px]">
                {rows.map((p) => {
                  const st = STATUS_META[p.status];
                  const bt = p.bank_transfer ?? null;
                  const awaiting = isAwaitingReview(p);
                  const proofUrl = safeHttpUrl(bt?.proof_url);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setDetail(p)}
                      className="hover:bg-[#F9FAFB] transition-colors duration-100 cursor-pointer"
                    >
                      <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                        {bt ? (
                          <>
                            <TransferAmount amount={bt.transfer_amount} code={bt.unique_code} />
                            <span className="ml-1.5 text-[11px] text-[#8E93A2]">IDR</span>
                            <div className="text-[11px] text-[#8E93A2] tabular-nums">
                              Order {formatIdr(p.amount)} · code {bt.direction === 'add' ? '+' : '−'}
                              {bt.unique_code}
                            </div>
                          </>
                        ) : (
                          <>
                            <span className="font-semibold text-[#111113] tabular-nums">
                              {formatIdr(p.total)}
                            </span>
                            <span className="ml-1.5 text-[11px] text-[#8E93A2]">IDR</span>
                          </>
                        )}
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {p.paid_late && <Badge tone="warning">Late</Badge>}
              {p.duplicate_of && (
                <span title={`This order was already paid by ${p.duplicate_of}. Refund this payment.`}>
                  <Badge tone="danger">Duplicate · refund</Badge>
                </span>
              )}
                          {awaiting && bt?.claimed_at && <Badge tone="info">Claimed</Badge>}
                        </div>
                        {awaiting && !bt?.claimed_at && (
                          <div className="mt-1 text-[11px] text-[#8E93A2]">Not claimed yet</div>
                        )}
                      </td>

                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetail(p);
                          }}
                          className="block text-left text-[#111113] truncate max-w-[220px] cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6248FF]/30 rounded-[3px]"
                        >
                          {p.description || p.reference}
                        </button>
                        <div className="font-mono text-[11px] text-[#8E93A2]">{p.reference}</div>
                        {(bt?.payer_note || proofUrl) && (
                          <div className="mt-0.5 flex items-center gap-2 text-[11.5px] max-w-[240px]">
                            {bt?.payer_note && (
                              <span className="truncate text-[#464C5E]" title={bt.payer_note}>
                                “{bt.payer_note}”
                              </span>
                            )}
                            {proofUrl && (
                              <a
                                href={proofUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={stop}
                                className="inline-flex shrink-0 items-center gap-1 text-[#2563EB] hover:text-[#0F1117]"
                              >
                                Proof
                                <ExternalLink className="h-3 w-3" strokeWidth={1.8} />
                              </a>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-[#464C5E] whitespace-nowrap">{p.app_name}</td>

                      <td className="py-2.5 px-3 text-[12px] text-[#6B7080] tabular-nums whitespace-nowrap">
                        {formatDateTime(p.created_at)}
                      </td>

                      <td className="py-2.5 px-3">
                        <span className="font-mono text-[12px] text-[#464C5E] whitespace-nowrap">
                          {methodLabel(p.method, p.va?.bank)}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 text-[#6B7080] whitespace-nowrap">
                        {providerLabel(p.provider)}
                      </td>

                      <td className="py-2.5 pl-3 pr-4 text-right" onClick={stop}>
                        {awaiting ? (
                          reviewActions(p, 'row')
                        ) : mode === 'test' && p.status === 'pending' && p.provider !== 'manual' ? (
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

      {detail && (
        <PaymentDetailModal
          payment={detail}
          onClose={() => setDetail(null)}
          actions={isAwaitingReview(detail) ? reviewActions(detail, 'detail') : null}
        />
      )}

      {rejectTarget && (
        <RejectModal
          payment={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onReject={(note) => handleReject(rejectTarget, note)}
        />
      )}
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-2 grid grid-cols-[112px_minmax(0,1fr)] gap-3 items-baseline">
      <dt className="text-[12px] text-[#6B7080]">{label}</dt>
      <dd className="text-[12.5px] text-[#1A1F36] min-w-0 break-words">{children}</dd>
    </div>
  );
}

function PaymentDetailModal({
  payment: p,
  onClose,
  actions,
}: {
  payment: AdminPayment;
  onClose: () => void;
  actions: ReactNode;
}) {
  const st = STATUS_META[p.status];
  const bt = p.bank_transfer ?? null;
  const proofUrl = safeHttpUrl(bt?.proof_url);

  return (
    <Modal
      open
      onClose={onClose}
      title={formatIdr(bt ? bt.transfer_amount : p.total)}
      description={`${p.reference} · ${p.id}`}
      className="max-w-xl max-h-[88vh] overflow-y-auto"
    >
      <div className="space-y-4">
        <dl className="divide-y divide-[#F4F5F7] border-y border-[#EBEEF1]">
          <DetailRow label="Status">
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <Badge tone={st.tone}>{st.label}</Badge>
              {p.paid_late && <Badge tone="warning">Late</Badge>}
              {p.duplicate_of && (
                <span title={`This order was already paid by ${p.duplicate_of}. Refund this payment.`}>
                  <Badge tone="danger">Duplicate · refund</Badge>
                </span>
              )}
            </span>
          </DetailRow>
          <DetailRow label="Project">{p.app_name}</DetailRow>
          {p.description && <DetailRow label="Description">{p.description}</DetailRow>}
          <DetailRow label="Method">
            {methodLabel(p.method, p.va?.bank)} · {providerLabel(p.provider)}
          </DetailRow>
          <DetailRow label="Created">
            <span className="tabular-nums">{formatDateTime(p.created_at)}</span>
          </DetailRow>
          {p.status === 'pending' && p.expires_at && (
            <DetailRow label="Expires">
              <span className="tabular-nums">{formatDateTime(p.expires_at)}</span>
            </DetailRow>
          )}
          {p.paid_at && (
            <DetailRow label="Paid">
              <span className="tabular-nums">{formatDateTime(p.paid_at)}</span>
            </DetailRow>
          )}
        </dl>

        {bt && (
          <div className="space-y-2">
            <div className="text-[11.5px] font-medium text-[#6B7080]">Bank transfer</div>
            <div className="flex items-center justify-between gap-2 rounded-[6px] bg-[#F7F9FC] px-3 py-2 ring-1 ring-inset ring-[#E3E8EE]">
              <div className="min-w-0">
                <TransferAmount
                  amount={bt.transfer_amount}
                  code={bt.unique_code}
                  className="text-[15px]"
                />
                <div className="text-[11.5px] text-[#697386] tabular-nums">
                  Order {formatIdr(p.amount)} {bt.direction === 'add' ? '+' : '−'} code{' '}
                  {bt.unique_code}
                </div>
              </div>
              <CopyButton
                value={String(bt.transfer_amount)}
                ariaLabel="Copy transfer amount"
                size="sm"
              />
            </div>

            <dl className="divide-y divide-[#F4F5F7]">
              <DetailRow label="Claimed">
                {bt.claimed_at ? (
                  <span className="tabular-nums">{formatDateTime(bt.claimed_at)}</span>
                ) : (
                  <span className="text-[#8E93A2]">Not yet</span>
                )}
              </DetailRow>
              {bt.payer_note && <DetailRow label="Buyer note">{bt.payer_note}</DetailRow>}
              {bt.proof_url && (
                <DetailRow label="Proof">
                  {proofUrl ? (
                    <a
                      href={proofUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#2563EB] hover:text-[#0F1117] break-all"
                    >
                      Open proof
                      <ExternalLink className="h-3 w-3 shrink-0" strokeWidth={1.8} />
                    </a>
                  ) : (
                    <span className="font-mono text-[12px] break-all">{bt.proof_url}</span>
                  )}
                </DetailRow>
              )}
              {bt.reviewed_at && (
                <DetailRow label="Reviewed">
                  <span className="tabular-nums">{formatDateTime(bt.reviewed_at)}</span>
                  {bt.review_note && <span className="text-[#464C5E]"> · {bt.review_note}</span>}
                </DetailRow>
              )}
              <DetailRow label="To account">
                <ul className="space-y-1">
                  {bt.accounts.map((a) => (
                    <li key={`${a.bank}-${a.account_number}`}>
                      <span className="font-medium">{a.bank_name}</span>{' '}
                      <span className="font-mono text-[12px]">{a.account_number}</span>{' '}
                      <span className="text-[#6B7080]">{a.account_name}</span>
                    </li>
                  ))}
                </ul>
              </DetailRow>
            </dl>
          </div>
        )}

        {actions && (
          <div className="space-y-2 border-t border-[#F2F3F6] pt-3">
            <p className="text-[12px] text-[#6B7080]">
              Check your bank mutation for this exact amount first. Approving sends payment.paid
              to the project.
            </p>
            {actions}
          </div>
        )}
      </div>
    </Modal>
  );
}

function RejectModal({
  payment,
  onClose,
  onReject,
}: {
  payment: AdminPayment;
  onClose: () => void;
  onReject: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await onReject(note);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reject failed.');
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Reject this transfer?"
      description={payment.reference}
    >
      <div className="space-y-3.5">
        <p className="text-[12.5px] text-[#464C5E]">
          The payment is marked failed and the project gets payment.failed.
        </p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="reject-note" className="text-[12.5px] font-medium text-[#2B3040]">
            Note (optional)
          </label>
          <textarea
            id="reject-note"
            rows={3}
            maxLength={280}
            placeholder="No matching transfer in the bank mutation."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-[7px] bg-white px-2.5 py-2 text-[13px] text-[#0F1117] rare-input-field placeholder:text-[#8E94A6] focus:outline-none resize-none"
          />
          <span className="text-[12px] text-[#6B7285] tabular-nums">{note.length} / 280</span>
        </div>
        {error && <div className="text-[12.5px] text-[#CD3D64]">{error}</div>}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={submitting} onClick={handleSubmit}>
            {submitting ? 'Rejecting…' : 'Reject transfer'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
