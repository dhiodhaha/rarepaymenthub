import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  ChevronDown,
  FolderKanban,
  LayoutGrid,
  LogOut,
  Package,
  PanelLeft,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Server,
  Webhook,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { AdminApp, PaymentMode } from '../../lib/api';
import { cn } from '../../lib/cn';
import { RareMark } from '../ui/RareMark';
import { HUB_HOST } from '../../lib/api';

export type AdminTab =
  | 'overview'
  | 'projects'
  | 'transactions'
  | 'catalog'
  | 'subscriptions'
  | 'webhooks'
  | 'providers'
  | 'guide';

export interface AdminShellProps {
  activeTab: AdminTab;
  onSelectTab: (tab: AdminTab) => void;
  mode: PaymentMode;
  onChangeMode: (mode: PaymentMode) => void;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  onQuickAddProject: () => void;
  apps: AdminApp[];
  hourlyEvents: number[];
  connectedCount: number;
  totalApps: number;
  failedDeliveries: number;
  refreshing: boolean;
  onRefresh: () => void;
  sessionEmail?: string | null;
  authMethod?: 'cf_access' | 'admin_token';
  onSignOut: () => void;
  children: ReactNode;
}

const TAB_LABELS: Record<AdminTab, string> = {
  overview: 'Overview',
  projects: 'Projects',
  transactions: 'Transactions',
  catalog: 'Catalog',
  subscriptions: 'Subscriptions',
  webhooks: 'Webhooks',
  providers: 'Providers',
  guide: 'Guide & MCP',
};

export function AdminShell({
  activeTab,
  onSelectTab,
  mode,
  onChangeMode,
  globalSearch,
  onGlobalSearchChange,
  onQuickAddProject,
  apps,
  hourlyEvents,
  totalApps,
  failedDeliveries,
  refreshing,
  onRefresh,
  sessionEmail,
  authMethod,
  onSignOut,
  children,
}: AdminShellProps) {
  const isTest = mode === 'test';
  const totalRecentEvents = hourlyEvents.reduce((a, b) => a + b, 0);
  const maxBar = Math.max(1, ...hourlyEvents);

  return (
    <div className="min-h-screen bg-[#F7F7F8] text-[#111113] p-2 flex gap-2">
      {/* Left Alabaster Sidebar (exact Arc Pro halden.io proportions) */}
      <aside className="w-[224px] shrink-0 flex flex-col px-1.5 py-1.5 select-none">
        <div className="h-9 px-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <RareMark variant="black" withWordmark size={20} />
            <ChevronDown className="h-3 w-3 text-[#8E93A2] shrink-0" strokeWidth={1.75} />
          </div>
          <span className="text-[#8E93A2]" aria-hidden="true">
            <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
          </span>
        </div>

        {/* Crisp white search field with ⌘K keycap inside sidebar */}
        <div className="mt-2 px-1">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#8E93A2]"
              strokeWidth={1.6}
            />
            <input
              type="search"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Search"
              aria-label="Search console"
              className="h-8 w-full rounded-[8px] border border-[#E5E6EB] bg-white pl-8 pr-10 text-[12.5px] text-[#111113] placeholder:text-[#8E93A2] shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition-[border-color,box-shadow] duration-150 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
            />
            <kbd className="pointer-events-none absolute right-2 font-mono text-[10.5px] text-[#8E93A2]">
              ⌘K
            </kbd>
          </div>
        </div>

        {/* Primary nav */}
        <nav className="mt-3 flex-1 space-y-4 overflow-y-auto px-1" aria-label="Console navigation">
          <div className="space-y-0.5">
            <NavItem
              active={activeTab === 'overview'}
              onClick={() => onSelectTab('overview')}
              icon={<LayoutGrid className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Overview"
            />
            <NavItem
              active={activeTab === 'projects'}
              onClick={() => onSelectTab('projects')}
              icon={<FolderKanban className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Projects"
              trailing={
                <span className="text-[11.5px] tabular-nums text-[#8E93A2]">{totalApps}</span>
              }
            />
            <NavItem
              active={activeTab === 'transactions'}
              onClick={() => onSelectTab('transactions')}
              icon={<ArrowLeftRight className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Transactions"
            />
            <NavItem
              active={activeTab === 'catalog'}
              onClick={() => onSelectTab('catalog')}
              icon={<Package className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Catalog"
            />
            <NavItem
              active={activeTab === 'subscriptions'}
              onClick={() => onSelectTab('subscriptions')}
              icon={<Repeat className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Subscriptions"
            />
            <NavItem
              active={activeTab === 'webhooks'}
              onClick={() => onSelectTab('webhooks')}
              icon={<Webhook className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Webhooks"
              trailing={
                failedDeliveries > 0 ? (
                  <span className="rounded-[4px] bg-[#FEE2E2] px-1.5 py-[1px] font-mono text-[10.5px] font-medium tabular-nums text-[#CD3D64]">
                    {failedDeliveries}
                  </span>
                ) : null
              }
            />
            <NavItem
              active={activeTab === 'providers'}
              onClick={() => onSelectTab('providers')}
              icon={<Server className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Providers"
            />
            <NavItem
              active={activeTab === 'guide'}
              onClick={() => onSelectTab('guide')}
              icon={<BookOpen className="h-[15px] w-[15px]" strokeWidth={1.6} />}
              label="Guide & MCP"
            />
          </div>

          <div className="border-t border-[#E8E9EE] pt-3">
            <div className="px-2 flex items-center justify-between text-[11.5px] text-[#8E93A2]">
              <span>Connected</span>
              <button
                type="button"
                onClick={onQuickAddProject}
                aria-label="Add project"
                className="hover:text-[#111113] transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
            <div className="mt-1.5 space-y-0.5">
              {apps.slice(0, 5).map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => onSelectTab('projects')}
                  className="w-full flex items-center justify-between gap-2 rounded-[7px] px-2 py-1.5 text-[12.5px] text-[#525663] hover:bg-[#ECECEF] hover:text-[#111113] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full shrink-0',
                        app.connection_state === 'connected_live'
                          ? 'bg-[#16A34A]'
                          : app.connection_state === 'webhook_error'
                            ? 'bg-[#DC2626]'
                            : app.connection_state === 'sandbox_ready'
                              ? 'bg-[#2563EB]'
                              : 'bg-[#CBD2D9]',
                      )}
                    />
                    <span className="truncate">{app.name}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#8E93A2] shrink-0">
                    {app.default_provider}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </nav>

        {/* Bottom mini sparkline card (exact halden.io "Online now" heartbeat widget) */}
        <div className="mt-3 pt-3 border-t border-[#E8E9EE] px-2 space-y-2">
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 text-[#525663]">
              <Activity className="h-3.5 w-3.5 text-[#16A34A]" strokeWidth={1.8} />
              Events · 24h
            </span>
            <span className="font-semibold text-[#111113] tabular-nums">{totalRecentEvents}</span>
          </div>

          <div className="h-8 flex items-end gap-[2px]" aria-hidden="true">
            {hourlyEvents.map((val, idx) => {
              const pct = val > 0 ? Math.max(18, Math.round((val / maxBar) * 100)) : 12;
              return (
                <span
                  key={idx}
                  className={cn(
                    'flex-1 rounded-t-[2px]',
                    val > 0 ? 'bg-[#3B82F6]/70' : 'bg-[#CBD5E1]/55',
                  )}
                  style={{ height: `${pct}%` }}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10.5px] text-[#8E93A2]">
            <span>24h ago</span>
            <span>Now</span>
          </div>
        </div>

        {/* Account footer */}
        <div className="mt-3 pt-2.5 border-t border-[#E8E9EE] px-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 px-1">
            <div className="h-6 w-6 rounded-full bg-[#111113] text-white text-[11px] font-medium flex items-center justify-center shrink-0">
              {(sessionEmail?.[0] ?? 'R').toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#111113] leading-tight truncate">
                {sessionEmail ? sessionEmail.split('@')[0] : 'Admin'}
              </div>
              <div className="text-[10.5px] text-[#8E93A2] leading-tight truncate">
                {sessionEmail ?? HUB_HOST}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            title={authMethod === 'cf_access' ? 'Access logout' : 'Sign out'}
            aria-label="Sign out"
            className="h-7 w-7 rounded-[7px] text-[#7A8194] hover:bg-[#ECECEF] hover:text-[#111113] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
        </div>
      </aside>

      {/* Floating Pure-White Rounded Main Canvas (halden.io signature frame) */}
      <div className="flex-1 min-w-0 rounded-[12px] border border-[#E5E6EB] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col overflow-hidden">
        <header className="h-12 px-5 border-b border-[#EFEFF2] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-1.5 text-[13px]">
            <span className="text-[#8E93A2]">rare</span>
            <span className="text-[#CDD0DA]">›</span>
            <span className="font-medium text-[#111113]">{TAB_LABELS[activeTab]}</span>
          </div>

          <div className="flex items-center gap-2">
            {/* Compact Sandbox / Live pill switcher */}
            <div className="inline-flex items-center rounded-[8px] border border-[#E5E6EB] bg-[#F7F7F8] p-[2px]">
              <button
                type="button"
                onClick={() => onChangeMode('test')}
                className={cn(
                  'h-6 px-2.5 rounded-[6px] text-[12px] font-medium cursor-pointer transition-[background-color,color,box-shadow] duration-150',
                  isTest
                    ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[#6B7080] hover:text-[#111113]',
                )}
              >
                Sandbox
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('live')}
                className={cn(
                  'h-6 px-2.5 rounded-[6px] text-[12px] font-medium cursor-pointer transition-[background-color,color,box-shadow] duration-150',
                  !isTest
                    ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[#6B7080] hover:text-[#111113]',
                )}
              >
                Live
              </button>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Refresh"
              className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[8px] border border-[#E5E6EB] bg-white text-[#525663] hover:bg-[#F7F7F8] hover:text-[#111113] enabled:active:scale-[0.96] transition-[transform,background-color,color] duration-150 cursor-pointer disabled:opacity-45"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')}
                strokeWidth={1.6}
              />
            </button>

            <button
              type="button"
              onClick={onQuickAddProject}
              className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-[#E5E6EB] bg-white pl-2.5 pr-3 text-[12.5px] font-medium text-[#111113] hover:bg-[#F7F7F8] active:scale-[0.96] transition-[transform,background-color] duration-150 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
              Add project
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-5 py-4">{children}</main>
      </div>
    </div>
  );
}

interface NavItemProps {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
}

function NavItem({ active, onClick, icon, label, trailing }: NavItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'w-full flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] cursor-pointer select-none',
        'transition-[background-color,color] duration-150 ease-out',
        active
          ? 'bg-[#EAEAEF] text-[#111113] font-medium'
          : 'text-[#525663] hover:bg-[#EFEFF3] hover:text-[#111113] font-normal',
      )}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <span className={active ? 'text-[#111113]' : 'text-[#7A8194]'}>{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {trailing}
    </button>
  );
}
