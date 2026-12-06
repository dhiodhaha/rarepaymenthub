import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { AdminApp, AdminClient, AdminOverview, ProviderName } from '../../lib/api';
import { formatIdr } from '../../lib/format';
import type { AdminTab } from '../layout/AdminShell';
import { SegmentedControl } from '../ui/SegmentedControl';

export interface OverviewViewProps {
  client: AdminClient;
  overview: AdminOverview | null;
  apps: AdminApp[];
  onNavigate: (tab: AdminTab) => void;
  onChanged: () => Promise<void>;
}

const PROVIDER_OPTIONS = [
  { value: 'piti', label: 'Piti' },
  { value: 'sumopod', label: 'Sumopod' },
] as const;

export function OverviewView({
  client,
  overview,
  apps,
  onNavigate,
  onChanged,
}: OverviewViewProps) {
  const [chartMetric, setChartMetric] = useState<'volume' | 'count'>('volume');
  const [projCardTab, setProjCardTab] = useState<'volume' | 'count'>('volume');
  const [provCardTab, setProvCardTab] = useState<'providers' | 'methods'>('providers');
  const [busyAppId, setBusyAppId] = useState<string | null>(null);

  const series = overview?.analytics?.series ?? [];
  const byProject = overview?.analytics?.by_project ?? [];
  const byProvider = overview?.analytics?.by_provider ?? [];
  const byMethod = overview?.analytics?.by_method ?? [];
  const payments = overview?.stats.payments ?? {
    all: 0,
    paid: 0,
    pending: 0,
    expired: 0,
    failed: 0,
    refunded: 0,
    canceled: 0,
  };

  async function handleQuickSwitch(app: AdminApp, next: ProviderName) {
    setBusyAppId(app.id);
    try {
      await client.updateApp(app.id, { default_provider: next });
      await onChanged();
    } finally {
      setBusyAppId(null);
    }
  }

  const statusRows = [
    { label: 'Succeeded', value: payments.paid },
    { label: 'Pending', value: payments.pending },
    { label: 'Expired', value: payments.expired },
    { label: 'Failed', value: payments.failed },
  ];

  return (
    <div className="space-y-4">
      {/* Top toolbar row inside Overview (matches halden.io Filter + Date Range) */}
      <div className="flex items-center justify-between gap-3 text-[12px] text-[#6B7080]">
        <div className="inline-flex items-center gap-1 rounded-[7px] bg-[#F5F6F8] p-[2px]">
          <button
            type="button"
            onClick={() => setChartMetric('volume')}
            className={`px-2.5 py-1 rounded-[5px] font-medium cursor-pointer transition-colors ${
              chartMetric === 'volume' ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-[#6B7080] hover:text-[#111113]'
            }`}
          >
            Volume ({formatIdr(overview?.stats.volume_idr ?? 0)})
          </button>
          <button
            type="button"
            onClick={() => setChartMetric('count')}
            className={`px-2.5 py-1 rounded-[5px] font-medium cursor-pointer transition-colors ${
              chartMetric === 'count' ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-[#6B7080] hover:text-[#111113]'
            }`}
          >
            Payments ({payments.all})
          </button>
        </div>

        <span className="tabular-nums">
          {series[0]?.label ?? 'Last 14d'} to {series[series.length - 1]?.label ?? 'Today'}
        </span>
      </div>

      {/* Smooth Monotone SVG Area Chart (exact Arc Pro metrics-dashboard style) */}
      <div className="rounded-[10px] border border-[#EFEFF2] bg-white px-4 pt-4 pb-3">
        <SmoothAreaChart series={series} metric={chartMetric} />
      </div>

      {/* 3-Column Proportional Bar Cards (exact halden.io Top pages / Referrers / Countries) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        {/* Card 1: Projects */}
        <BarListCard
          tabs={[
            { id: 'volume', label: 'Top projects' },
            { id: 'count', label: 'Payments' },
          ]}
          activeTab={projCardTab}
          onTabChange={(id) => setProjCardTab(id as 'volume' | 'count')}
          rightHeading={projCardTab === 'volume' ? 'Volume' : 'Count'}
          rows={byProject.slice(0, 6).map((p) => ({
            key: p.id,
            label: p.name,
            numeric: projCardTab === 'volume' ? p.volume_idr : p.count,
            formatted: projCardTab === 'volume' ? formatIdr(p.volume_idr) : String(p.count),
          }))}
          footerLabel={`View all ${apps.length} projects`}
          onFooterClick={() => onNavigate('projects')}
        />

        {/* Card 2: Providers / Methods */}
        <BarListCard
          tabs={[
            { id: 'providers', label: 'Providers' },
            { id: 'methods', label: 'Methods' },
          ]}
          activeTab={provCardTab}
          onTabChange={(id) => setProvCardTab(id as 'providers' | 'methods')}
          rightHeading="Transactions"
          rows={(provCardTab === 'providers' ? byProvider : byMethod).slice(0, 6).map((item) => ({
            key: item.code,
            label: item.label,
            numeric: item.count,
            formatted: String(item.count),
          }))}
          footerLabel="Inspect provider methods"
          onFooterClick={() => onNavigate('providers')}
        />

        {/* Card 3: Statuses */}
        <BarListCard
          tabs={[{ id: 'status', label: 'Payment status' }]}
          activeTab="status"
          onTabChange={() => {}}
          rightHeading="Count"
          rows={statusRows.map((r) => ({
            key: r.label,
            label: r.label,
            numeric: r.value,
            formatted: String(r.value),
          }))}
          footerLabel="View all transactions"
          onFooterClick={() => onNavigate('transactions')}
        />
      </div>

      {/* Bottom 2-Column Row (exact halden.io Devices + Goals composition) */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.55fr] gap-3.5">
        <BarListCard
          tabs={[{ id: 'methods', label: 'Payment methods' }]}
          activeTab="methods"
          onTabChange={() => {}}
          rightHeading="Volume"
          rows={
            byMethod.length > 0
              ? byMethod.slice(0, 5).map((m) => ({
                  key: m.code,
                  label: m.label,
                  numeric: m.volume_idr || m.count,
                  formatted: formatIdr(m.volume_idr),
                }))
              : [
                  { key: 'qris', label: 'QRIS', numeric: 0, formatted: 'Rp0' },
                  { key: 'va', label: 'Virtual Account', numeric: 0, formatted: 'Rp0' },
                ]
          }
          footerLabel="Configure providers"
          onFooterClick={() => onNavigate('providers')}
        />

        {/* Connected Platforms — inline provider switch + settlement progress bar (halden.io Goals card) */}
        <div className="rounded-[10px] border border-[#EFEFF2] bg-white p-4 flex flex-col">
          <div className="flex items-center justify-between pb-2.5 text-[12px]">
            <span className="font-medium text-[#111113] text-[13px]">Connected platforms</span>
            <div className="flex items-center gap-8 text-[#8E93A2]">
              <span>Provider</span>
              <span className="w-24 text-right">Paid rate</span>
            </div>
          </div>

          <div className="divide-y divide-[#F4F5F7] flex-1">
            {apps.slice(0, 6).map((app) => {
              const projStats = byProject.find((p) => p.id === app.id);
              const total = projStats?.count ?? 0;
              const paid = projStats?.paid_count ?? 0;
              const rate = total > 0 ? Math.round((paid / total) * 100) : 0;

              return (
                <div
                  key={app.id}
                  className="py-2.5 flex items-center justify-between gap-4 text-[13px]"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#111113] truncate">{app.name}</div>
                    <div className="text-[11.5px] text-[#8E93A2] font-mono truncate">
                      {app.slug}
                      {app.detected_stack ? ` · ${app.detected_stack}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-5 shrink-0">
                    <SegmentedControl
                      ariaLabel={`Provider for ${app.name}`}
                      options={PROVIDER_OPTIONS}
                      value={app.default_provider}
                      disabled={busyAppId === app.id}
                      onChange={(next) => void handleQuickSwitch(app, next)}
                    />

                    <div className="w-24 flex items-center justify-end gap-2">
                      <div className="w-12 h-[4px] rounded-full bg-[#EFEFF2] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#2563EB]"
                          style={{ width: `${Math.max(rate, total > 0 ? 10 : 0)}%` }}
                        />
                      </div>
                      <span className="font-mono text-[11.5px] text-[#464C5E] tabular-nums w-9 text-right">
                        {rate}%
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface BarListCardProps {
  tabs: Array<{ id: string; label: string }>;
  activeTab: string;
  onTabChange: (id: string) => void;
  rightHeading: string;
  rows: Array<{ key: string; label: string; numeric: number; formatted: string }>;
  footerLabel: string;
  onFooterClick: () => void;
}

function BarListCard({
  tabs,
  activeTab,
  onTabChange,
  rightHeading,
  rows,
  footerLabel,
  onFooterClick,
}: BarListCardProps) {
  const maxVal = Math.max(1, ...rows.map((r) => r.numeric));

  return (
    <div className="rounded-[10px] border border-[#EFEFF2] bg-white p-3.5 flex flex-col">
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <div className="inline-flex items-center gap-1 rounded-[7px] bg-[#F5F6F8] p-[2px]">
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`px-2 py-0.5 rounded-[5px] text-[12px] font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#6B7080] hover:text-[#111113]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <span className="text-[11.5px] text-[#8E93A2]">{rightHeading}</span>
      </div>

      <div className="space-y-1.5 flex-1">
        {rows.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-[#8E93A2]">No data yet</div>
        ) : (
          rows.map((row) => {
            const widthPct = row.numeric > 0 ? Math.max(8, Math.round((row.numeric / maxVal) * 100)) : 0;
            return (
              <div
                key={row.key}
                className="relative h-7 rounded-[6px] flex items-center justify-between px-2.5 text-[12.5px] overflow-hidden"
              >
                {widthPct > 0 && (
                  <div
                    className="absolute inset-y-0 left-0 rounded-[6px] bg-[#EBF2FF] transition-[width] duration-200 ease-out"
                    style={{ width: `${widthPct}%` }}
                  />
                )}
                <span className="relative z-10 text-[#111113] font-medium truncate pr-3">
                  {row.label}
                </span>
                <span className="relative z-10 text-[#111113] font-medium tabular-nums shrink-0">
                  {row.formatted}
                </span>
              </div>
            );
          })
        )}
      </div>

      <button
        type="button"
        onClick={onFooterClick}
        className="mt-3 pt-2 border-t border-[#F4F5F7] inline-flex items-center gap-1 text-[12px] text-[#6B7080] hover:text-[#111113] transition-colors cursor-pointer"
      >
        {footerLabel}
        <ChevronRight className="h-3 w-3" strokeWidth={1.75} />
      </button>
    </div>
  );
}

function SmoothAreaChart({
  series,
  metric,
}: {
  series: Array<{ date: string; label: string; count: number; volume_idr: number }>;
  metric: 'volume' | 'count';
}) {
  const W = 960;
  const H = 180;
  const padL = 56;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const pointsData =
    series.length > 0
      ? series
      : Array.from({ length: 14 }, (_, i) => ({
          date: String(i),
          label: `D${i + 1}`,
          count: 0,
          volume_idr: 0,
        }));

  const values = pointsData.map((d) => (metric === 'volume' ? d.volume_idr : d.count));
  const rawMax = Math.max(...values, 0);
  const yMax = rawMax > 0 ? Math.ceil(rawMax * 1.25) : metric === 'volume' ? 100_000 : 10;

  const coords = values.map((v, idx) => {
    const x = padL + (idx / Math.max(values.length - 1, 1)) * innerW;
    const y = padT + innerH - (v / yMax) * innerH;
    return { x, y };
  });

  let linePath = '';
  coords.forEach((pt, idx) => {
    if (idx === 0) {
      linePath = `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    } else {
      const prev = coords[idx - 1]!;
      const cx = ((prev.x + pt.x) / 2).toFixed(1);
      linePath += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${pt.y.toFixed(1)}, ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    }
  });

  const last = coords[coords.length - 1]!;
  const first = coords[0]!;
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${first.x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  const yTicks = [0, 0.5, 1].map((f) => ({
    y: padT + innerH - f * innerH,
    label:
      metric === 'volume'
        ? f === 0
          ? '0'
          : `${Math.round((yMax * f) / 1000)}k`
        : String(Math.round(yMax * f)),
  }));

  const xLabelIdx = [0, 4, 9, pointsData.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-[180px] block"
      role="img"
      aria-label="Payment activity chart"
    >
      <defs>
        <linearGradient id="arc-area-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563EB" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
        </linearGradient>
      </defs>

      {yTicks.map((t) => (
        <g key={t.y}>
          <line x1={padL} y1={t.y} x2={W - padR} y2={t.y} stroke="#F0F1F4" strokeWidth="1" />
          <text
            x={padL - 10}
            y={t.y + 4}
            textAnchor="end"
            fill="#8E93A2"
            fontSize="11"
            fontFamily="Inter, sans-serif"
          >
            {t.label}
          </text>
        </g>
      ))}

      <path d={areaPath} fill="url(#arc-area-fill)" />
      <path d={linePath} fill="none" stroke="#2563EB" strokeWidth="1.75" strokeLinecap="round" />

      {xLabelIdx.map((idx) => {
        const pt = coords[idx];
        const d = pointsData[idx];
        if (!pt || !d) return null;
        return (
          <text
            key={d.date}
            x={pt.x}
            y={H - 6}
            textAnchor={idx === 0 ? 'start' : idx === pointsData.length - 1 ? 'end' : 'middle'}
            fill="#8E93A2"
            fontSize="11"
            fontFamily="Inter, sans-serif"
          >
            {d.label}
          </text>
        );
      })}
    </svg>
  );
}
