import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { RotateCw, Webhook } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AdminApp, AdminClient, AdminDelivery, PaymentMode } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/format';
import { JsonViewer } from '../arc/json-viewer/json-viewer';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Select } from '../ui/Select';

export interface WebhooksViewProps {
  client: AdminClient;
  apps: AdminApp[];
  mode: PaymentMode;
  refreshNonce: number;
  onMutated: () => Promise<void>;
}

function parseJsonOrString(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

export function WebhooksView({
  client,
  apps,
  mode,
  refreshNonce,
  onMutated,
}: WebhooksViewProps) {
  const [appId, setAppId] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [deliveries, setDeliveries] = useState<AdminDelivery[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    client
      .listDeliveries({
        mode,
        app_id: appId || undefined,
        errors_only: errorsOnly,
      })
      .then((res) => {
        if (!active) return;
        setDeliveries(res.data);
        setSelectedId((prev) =>
          prev && res.data.some((d) => d.id === prev) ? prev : (res.data[0]?.id ?? null),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, mode, appId, errorsOnly, refreshNonce]);

  const selected = deliveries.find((d) => d.id === selectedId) ?? null;
  const parsedPayload = useMemo(
    () => parseJsonOrString(selected?.payload_json),
    [selected?.payload_json],
  );
  const parsedResponse = useMemo(
    () => parseJsonOrString(selected?.response_body),
    [selected?.response_body],
  );

  async function handleReplay(delivery: AdminDelivery) {
    setReplayingId(delivery.id);
    try {
      await client.replayDelivery(delivery.id);
      await onMutated();
    } finally {
      setReplayingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          dashed
          ariaLabel="Filter deliveries by project"
          value={appId}
          onChange={setAppId}
          options={[
            { value: '', label: '+ Project: All' },
            ...apps.map((a) => ({ value: a.id, label: a.name })),
          ]}
        />

        <button
          type="button"
          onClick={() => setErrorsOnly((v) => !v)}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium cursor-pointer transition-colors',
            errorsOnly
              ? 'bg-[#FEE2E2] text-[#CD3D64]'
              : 'border border-dashed border-[#D4D7E0] text-[#525663] hover:border-[#8E93A2] hover:text-[#111113]',
          )}
        >
          Errors only
        </button>
      </div>

      {!loading && deliveries.length === 0 ? (
        <EmptyState
          icon={<Webhook className="h-4 w-4" strokeWidth={1.7} />}
          title="No deliveries"
          description="Test a project webhook or simulate a payment."
        />
      ) : (
        <div className="rounded-[10px] border border-[#EFEFF2] bg-white overflow-hidden grid grid-cols-1 lg:grid-cols-[320px_1fr]">
          <div className="bg-[#FAFAFB] border-r border-[#EFEFF2] p-2 space-y-1 max-h-[640px] overflow-y-auto overscroll-contain">
            {deliveries.map((item) => {
              const isSelected = item.id === selected?.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={cn(
                    'w-full py-2 px-2.5 text-left flex items-start justify-between gap-3 cursor-pointer rounded-[8px]',
                    'transition-colors duration-100',
                    isSelected
                      ? 'bg-[#EBF2FF] text-[#111113]'
                      : 'hover:bg-[#F0F1F4]',
                  )}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full shrink-0',
                          item.status === 'succeeded'
                            ? 'bg-[#16A34A]'
                            : item.status === 'failed'
                              ? 'bg-[#DC2626]'
                              : 'bg-[#D97706]',
                        )}
                      />
                      <span
                        className={cn(
                          'font-mono text-[12px] truncate',
                          isSelected ? 'font-semibold text-[#1D4ED8]' : 'font-medium text-[#111113]',
                        )}
                      >
                        {item.event_type}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-3.5 text-[11.5px] text-[#6B7080] truncate">
                      {item.app_name}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span
                      className={cn(
                        'font-mono text-[11.5px] tabular-nums',
                        item.status === 'failed' ? 'text-[#CD3D64] font-medium' : 'text-[#525663]',
                      )}
                    >
                      {item.http_status ?? item.status}
                    </span>
                    <div className="mt-0.5 text-[10.5px] text-[#8E93A2] tabular-nums">
                      {formatDateTime(item.created_at)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {selected && (
            <div className="min-w-0 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-[#EFEFF2]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-mono text-[14px] font-semibold text-[#111113]">
                      {selected.event_type}
                    </h2>
                    <Badge
                      tone={
                        selected.status === 'succeeded'
                          ? 'success'
                          : selected.status === 'failed'
                            ? 'danger'
                            : 'warning'
                      }
                      mono
                    >
                      {selected.http_status
                        ? `HTTP ${selected.http_status}`
                        : selected.status.toUpperCase()}
                    </Badge>
                    {selected.duration_ms != null && (
                      <span className="font-mono text-[11.5px] text-[#8E93A2] tabular-nums">
                        {selected.duration_ms}ms
                      </span>
                    )}
                  </div>
                  <div className="mt-1 font-mono text-[12px] text-[#6B7080] break-all">
                    POST {selected.target_url}
                  </div>
                </div>

                <Button
                  size="sm"
                  variant="secondary"
                  disabled={replayingId === selected.id}
                  onClick={() => handleReplay(selected)}
                >
                  <RotateCw
                    className={cn('h-3.5 w-3.5', replayingId === selected.id && 'animate-spin')}
                    strokeWidth={1.75}
                  />
                  {replayingId === selected.id ? 'Resending…' : 'Resend'}
                </Button>
              </div>

              {selected.error_message && (
                <div className="mt-3 rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[12.5px] font-medium text-[#BE123C]">
                  {selected.error_message}
                </div>
              )}

              <Tabs defaultValue="payload" className="mt-3.5">
                <TabsList
                  aria-label="Delivery details"
                  className="inline-flex items-center gap-1 rounded-[7px] bg-[#F5F6F8] p-[2px]"
                >
                  <TabsTab
                    value="payload"
                    className="px-2.5 py-1 rounded-[5px] text-[12px] font-medium text-[#6B7080] cursor-pointer hover:text-[#111113] data-selected:bg-white data-selected:text-[#111113] data-selected:shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none"
                  >
                    Payload
                  </TabsTab>
                  <TabsTab
                    value="response"
                    className="px-2.5 py-1 rounded-[5px] text-[12px] font-medium text-[#6B7080] cursor-pointer hover:text-[#111113] data-selected:bg-white data-selected:text-[#111113] data-selected:shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none"
                  >
                    Response
                  </TabsTab>
                </TabsList>

                <TabsPanel value="payload" className="pt-3">
                  <JsonViewer
                    data={parsedPayload}
                    rootName="event"
                    defaultExpandDepth={2}
                    maxHeight={380}
                  />
                </TabsPanel>

                <TabsPanel value="response" className="pt-3">
                  {parsedResponse ? (
                    <JsonViewer
                      data={parsedResponse}
                      rootName="response"
                      defaultExpandDepth={2}
                      maxHeight={300}
                    />
                  ) : (
                    <div className="text-[12.5px] text-[#8E93A2] py-4">(empty body)</div>
                  )}
                </TabsPanel>
              </Tabs>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
