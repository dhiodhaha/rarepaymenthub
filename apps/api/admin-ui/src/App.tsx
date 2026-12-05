import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminShell, type AdminTab } from './components/layout/AdminShell';
import { AuthGate } from './components/sections/AuthGate';
import { CatalogView } from './components/sections/CatalogView';
import { SubscriptionsView } from './components/sections/SubscriptionsView';
import { GuideView } from './components/sections/GuideView';
import { OverviewView } from './components/sections/OverviewView';
import { ProjectsView } from './components/sections/ProjectsView';
import { ProvidersView } from './components/sections/ProvidersView';
import { TransactionsView } from './components/sections/TransactionsView';
import { WebhooksView } from './components/sections/WebhooksView';
import {
  AdminClient,
  getStoredAdminToken,
  setStoredAdminToken,
  type AdminApp,
  type AdminOverview,
  type AdminSession,
  type PaymentMode,
} from './lib/api';

export function App() {
  const [token, setToken] = useState<string>(() => getStoredAdminToken());
  const [session, setSession] = useState<AdminSession | null>(null);
  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [mode, setMode] = useState<PaymentMode>('test');
  const [globalSearch, setGlobalSearch] = useState('');
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [apps, setApps] = useState<AdminApp[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const client = useMemo(() => new AdminClient(token), [token]);

  const loadWorkspace = useCallback(
    async (activeClient: AdminClient, activeMode: PaymentMode) => {
      setRefreshing(true);
      try {
        const [sess, ov, appList] = await Promise.all([
          activeClient.getSession(),
          activeClient.getOverview(activeMode),
          activeClient.listApps(),
        ]);
        setSession(sess);
        setOverview(ov);
        setApps(appList.data);
        setAuthError(null);
        return true;
      } catch (err) {
        setSession(null);
        if (token) {
          setAuthError(err instanceof Error ? err.message : 'Unauthorized');
          setStoredAdminToken('');
          setToken('');
        }
        return false;
      } finally {
        setRefreshing(false);
        setBooting(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void loadWorkspace(client, mode);
  }, [client, mode, loadWorkspace]);

  async function handleSubmitToken(nextToken: string) {
    const nextClient = new AdminClient(nextToken);
    setRefreshing(true);
    try {
      const [sess, ov, appList] = await Promise.all([
        nextClient.getSession(),
        nextClient.getOverview(mode),
        nextClient.listApps(),
      ]);
      setStoredAdminToken(nextToken);
      setToken(nextToken);
      setSession(sess);
      setOverview(ov);
      setApps(appList.data);
      setAuthError(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid token.');
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRefresh() {
    await loadWorkspace(client, mode);
    setRefreshNonce((n) => n + 1);
  }

  function handleSignOut() {
    if (session?.method === 'cf_access') {
      window.location.href = '/cdn-cgi/access/logout';
      return;
    }
    setStoredAdminToken('');
    setToken('');
    setSession(null);
    setOverview(null);
    setApps([]);
  }

  function handleQuickAddProject() {
    setActiveTab('projects');
    setCreateProjectOpen(true);
  }

  if (booting) {
    return <div className="min-h-screen bg-[#F7F7F8]" />;
  }

  if (!session?.authenticated) {
    return <AuthGate onSubmitToken={handleSubmitToken} error={authError} />;
  }

  return (
    <AdminShell
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      mode={mode}
      onChangeMode={setMode}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
      onQuickAddProject={handleQuickAddProject}
      apps={apps}
      hourlyEvents={overview?.analytics?.hourly_events ?? Array.from({ length: 24 }, () => 0)}
      connectedCount={overview?.stats.connected_apps ?? 0}
      totalApps={overview?.stats.total_apps ?? apps.length}
      failedDeliveries={overview?.stats.failed_deliveries ?? 0}
      refreshing={refreshing}
      onRefresh={handleRefresh}
      sessionEmail={session.email}
      authMethod={session.method}
      onSignOut={handleSignOut}
    >
      {activeTab === 'overview' && (
        <OverviewView
          client={client}
          overview={overview}
          apps={apps}
          onNavigate={setActiveTab}
          onChanged={handleRefresh}
        />
      )}
      {activeTab === 'projects' && (
        <ProjectsView
          client={client}
          apps={apps}
          mode={mode}
          searchQuery={globalSearch}
          createOpen={createProjectOpen}
          onCreateOpenChange={setCreateProjectOpen}
          onChanged={handleRefresh}
        />
      )}
      {activeTab === 'transactions' && (
        <TransactionsView
          client={client}
          apps={apps}
          mode={mode}
          searchQuery={globalSearch}
          refreshNonce={refreshNonce}
          onMutated={handleRefresh}
        />
      )}
      {activeTab === 'catalog' && <CatalogView client={client} apps={apps} />}
      {activeTab === 'subscriptions' && (
        <SubscriptionsView
          client={client}
          apps={apps}
          mode={mode}
          refreshNonce={refreshNonce}
        />
      )}
      {activeTab === 'webhooks' && (
        <WebhooksView
          client={client}
          apps={apps}
          mode={mode}
          refreshNonce={refreshNonce}
          onMutated={handleRefresh}
        />
      )}
      {activeTab === 'providers' && (
        <ProvidersView client={client} overview={overview} mode={mode} />
      )}
      {activeTab === 'guide' && <GuideView />}
    </AdminShell>
  );
}
