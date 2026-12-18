'use client';

import { apiFetch } from '@/lib/api';
import { getDukanCopy } from '@/lib/dukanCopy';
import { useUiStore, wipeAllOfflineBriefingClientCaches, type NavView, type UserSummary, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLanguageByCode, TAZKO_LANGUAGES } from '@tazko/shared';
import { Calendar as CalendarIcon, Inbox as InboxIcon, Lock, Mic, SlidersHorizontal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AiHealthIndicator, type AiHealthSnapshot } from './AiHealthIndicator';
import { SoundboxWidget } from './SoundboxProvider';
import { VoiceAssistantModal } from './VoiceAssistantModal';
import { BusinessProDashboard } from './views/BusinessProDashboard';
import { KhataView, OrdersView, RateListView, RidersView } from './views/CommerceViews';
import { DukanDashboard } from './views/DukanDashboard';
import { InboxView } from './views/InboxView';
import { NextGenCommandHub } from './views/NextGenCommandHub';
import { PersonalMailView, type PersonalMailTab } from './views/PersonalMailView';
import { SmartEmailAndDnaView } from './views/SmartEmailAndDnaView';
import {
  BrainView,
  ChannelsView,
  CommitmentsView,
  ContactsView,
  NotificationsView,
  PlatformAdminView,
  ReportsView,
  SettingsView,
  TeamView,
} from './views/PlatformViews';

interface MeResponse {
  user: UserSummary;
  workspaces: WorkspaceSummary[];
}

export function TazkoShell() {
  const router = useRouter();
  const qc = useQueryClient();
  const {
    activeView,
    setActiveView,
    nextGenSection,
    navigateToFeature,
    activeWorkspaceId,
    setActiveWorkspaceId,
    language,
    setLanguage,
    theme,
    toggleTheme,
    askAiOpen,
    setAskAiOpen,
    langPickerOpen,
    setLangPickerOpen,
    toastMessage,
    showToast,
  } = useUiStore();

  const [askQuery, setAskQuery] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askAnswer, setAskAnswer] = useState<{
    answer: string;
    mode?: string;
    provider?: string;
    model?: string;
    latencyMs?: number;
    warning?: string;
    ragInfo?: { embeddingMode: string; embeddingModel: string; retrievalBackend: string; matchedChunks: number };
    sources: Array<{ label: string; excerpt: string }>;
  } | null>(null);
  const [langSearch, setLangSearch] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [dukanSubTab, setDukanSubTab] = useState<'hub' | 'ratelist' | 'riders' | 'channels' | 'settings'>('hub');
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const update = () => setIsOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const { data, isLoading, error } = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<MeResponse>('/api/v1/auth/me'),
    retry: false,
  });

  useEffect(() => {
    if (error) {
      router.push('/login');
    }
  }, [error, router]);

  useEffect(() => {
    if (data?.workspaces && data.workspaces.length > 0 && !activeWorkspaceId) {
      setActiveWorkspaceId(data.workspaces[0]!.id);
    }
  }, [data, activeWorkspaceId, setActiveWorkspaceId]);

  useEffect(() => {
    const meta = getLanguageByCode(language);
    document.documentElement.dir = meta.rtl ? 'rtl' : 'ltr';
    document.documentElement.lang = meta.code;
  }, [language]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthState = params.get('oauth');
    const oauthProvider = params.get('provider');
    if (oauthState && oauthProvider) {
      const label = oauthProvider.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      if (oauthState === 'connected') {
        showToast(`${label} connected cleanly!`);
        void qc.invalidateQueries({ queryKey: ['email-accounts'] });
        void qc.invalidateQueries({ queryKey: ['exec-email-accounts'] });
        void qc.invalidateQueries({ queryKey: ['exec-calendar-accounts'] });
        void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule'] });
      } else {
        showToast(`${label} authorization was cancelled.`);
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [qc, showToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAskAiOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setAskAiOpen]);

  if (isLoading || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: 'var(--text-secondary)' }}>
        Loading TAZKO Production Workspace...
      </div>
    );
  }

  const activeWorkspace = data.workspaces.find((w) => w.id === activeWorkspaceId) ?? data.workspaces[0];

  if (!activeWorkspace) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="tazko-card p-6 max-w-md text-center space-y-3">
          <h2 className="font-bold text-lg">No Workspace Found</h2>
          <button
            type="button"
            onClick={() => router.push('/login')}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold"
          >
            Create Workspace
          </button>
        </div>
      </div>
    );
  }

  const isDukan = activeWorkspace.mode === 'DUKAN';
  const isPersonalMail = activeWorkspace.mode === 'PERSONAL_MAIL';
  const currentLang = getLanguageByCode(language);
  const dukanCopy = getDukanCopy(language);

  async function switchWorkspaceMode(mode: 'PRO' | 'DUKAN' | 'PERSONAL_MAIL') {
    if (!activeWorkspace || activeWorkspace.mode === mode) return;
    try {
      await apiFetch(`/api/v1/workspaces/${activeWorkspace.id}`, {
        method: 'PATCH',
        workspaceId: activeWorkspace.id,
        body: { mode },
      });
      wipeAllOfflineBriefingClientCaches();
      if (mode === 'PERSONAL_MAIL') {
        setActiveView('mail_talk');
      } else if (mode === 'DUKAN' && !['today', 'inbox', 'orders', 'khata', 'dukan_hub', 'admin'].includes(activeView)) {
        setActiveView('today');
      } else if (mode === 'PRO' && activeView.startsWith('mail_')) {
        setActiveView('today');
      }
      const modeLabel =
        mode === 'PERSONAL_MAIL'
          ? '✉️ Personal Mail Mode (4-Tab Chief of Staff)'
          : mode === 'DUKAN'
            ? '🏪 Simple Dukan Mode'
            : '🏢 Business Pro Mode';
      showToast(`Switched to ${modeLabel} (zero data loss)`);
      void qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to switch workspace mode');
    }
  }

  async function runAskAi(e?: React.FormEvent) {
    e?.preventDefault();
    if (!activeWorkspace || !askQuery.trim() || askLoading) return;
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await apiFetch<NonNullable<typeof askAnswer>>(
        `/api/v1/workspaces/${activeWorkspace.id}/ai/ask`,
        { method: 'POST', workspaceId: activeWorkspace.id, body: { question: askQuery, lang: language } },
      );
      setAskAnswer(res);
      void qc.invalidateQueries({ queryKey: ['ai-usage', activeWorkspace.id] });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI query blocked';
      setAskError(msg);
      showToast(msg);
    } finally {
      setAskLoading(false);
    }
  }

  async function logout() {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
    window.localStorage.removeItem('tazko_token');
    wipeAllOfflineBriefingClientCaches();
    router.push('/login');
  }

  // ANTI-BLOAT UX CONSTITUTION:
  // Personal Mail Mode has EXACTLY 4 primary navigation destinations (Talk, Smart Inbox, Calendar, My DNA).
  // Dukan Mode has EXACTLY 5 primary navigation destinations (Aaj, Messages, Bills & Rider, Khata, Dukan).
  // Business Pro preserves all advanced destinations plus unified Next-Gen Commerce & Executive Mail OS.
  const mailPrimaryNav: Array<{ id: NavView; icon: string; label: string; IconComp: typeof Mic }> = [
    { id: 'mail_talk', icon: '🎙️', label: 'Talk', IconComp: Mic },
    { id: 'mail_inbox', icon: '📥', label: 'Smart Inbox', IconComp: InboxIcon },
    { id: 'mail_calendar', icon: '📅', label: 'Calendar', IconComp: CalendarIcon },
    { id: 'mail_dna', icon: '🧬', label: 'My DNA', IconComp: SlidersHorizontal },
  ];

  const dukanPrimaryNav: Array<{ id: NavView; icon: string; label: string }> = [
    { id: 'today', icon: '☀️', label: dukanCopy.tabs.today },
    { id: 'inbox', icon: '💬', label: dukanCopy.tabs.messages },
    { id: 'orders', icon: '🧾', label: dukanCopy.tabs.billsRider },
    { id: 'khata', icon: '📒', label: dukanCopy.tabs.khata },
    { id: 'dukan_hub', icon: '🏪', label: dukanCopy.tabs.dukan },
  ];

  const proNavItems: Array<{ id: NavView; icon: string; label: string; superAdminOnly?: boolean }> = [
    { id: 'today', icon: '☀️', label: 'Today' },
    { id: 'inbox', icon: '💬', label: 'Unified Inbox' },
    { id: 'email', icon: '✉️', label: 'Smart Email & DNA' },
    { id: 'nextgen', icon: '⚡', label: 'Cash & Commerce OS' },
    { id: 'orders', icon: '🧾', label: 'Orders' },
    { id: 'khata', icon: '📒', label: 'Udhaar Khata' },
    { id: 'ratelist', icon: '📋', label: 'Rate List' },
    { id: 'riders', icon: '🛵', label: 'Riders' },
    { id: 'brain', icon: '🧠', label: 'AI Brain' },
    { id: 'channels', icon: '🔌', label: 'Channels' },
    { id: 'contacts', icon: '👥', label: 'Contacts' },
    { id: 'commitments', icon: '🤝', label: 'Commitments' },
    { id: 'team', icon: '🛡️', label: 'Team' },
    { id: 'reports', icon: '📊', label: 'Reports' },
    { id: 'notifications', icon: '🔔', label: 'Notifications' },
    { id: 'settings', icon: '⚙️', label: 'Settings & AI' },
    { id: 'admin', icon: '🏛️', label: 'Platform Admin', superAdminOnly: true },
  ];

  const visibleNav = isPersonalMail
    ? mailPrimaryNav
    : isDukan
      ? dukanPrimaryNav
      : proNavItems.filter((item) => !item.superAdminOnly || data.user.isSuperAdmin);

  const effectiveMailTab: PersonalMailTab =
    activeView === 'mail_inbox'
      ? 'inbox'
      : activeView === 'mail_calendar'
        ? 'calendar'
        : activeView === 'mail_dna'
          ? 'dna'
          : 'talk';

  const isViewportLockedMail =
    (isPersonalMail && activeView !== 'admin' && effectiveMailTab === 'inbox') ||
    (!isPersonalMail && !isDukan && activeView === 'email');

  return (
    <div className="h-dvh overflow-hidden flex" style={{ background: 'var(--bg-app)', color: 'var(--text-primary)' }}>
      {/* Sidebar */}
      <aside
        className={`${
          mobileNavOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden md:flex'
        } w-60 flex-col border-r p-3 shrink-0`}
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl tazko-brand-logo text-white flex items-center justify-center font-bold">
              ⚡
            </div>
            <div>
              <div className="font-extrabold text-sm leading-tight" style={{ fontFamily: 'var(--font-display)' }}>
                TAZKO{' '}
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                    isPersonalMail
                      ? 'bg-violet-100 text-violet-800'
                      : isDukan
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-indigo-100 text-indigo-700'
                  }`}
                >
                  {isPersonalMail ? 'Mail' : isDukan ? 'Dukan' : 'Pro'}
                </span>
              </div>
              <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                {isPersonalMail && activeWorkspace.isPersonalPrivate && <Lock className="w-3 h-3 text-indigo-600" />}
                <span>{isPersonalMail ? 'Personal Executive AI' : 'AI Chief of Staff'}</span>
              </div>
            </div>
          </div>
          <button type="button" className="md:hidden text-sm" onClick={() => setMobileNavOpen(false)}>
            ✕
          </button>
        </div>

        {/* Workspace Switcher */}
        <select
          className="w-full px-2.5 py-1.5 text-xs font-semibold tazko-input mb-2.5"
          value={activeWorkspace.id}
          onChange={(e) => setActiveWorkspaceId(e.target.value)}
        >
          {data.workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>

        {/* 1-Click Three-Mode Adaptive Switch (Personal Mail / Dukan / Business Pro) */}
        <div
          data-testid="three-mode-switcher"
          className="grid grid-cols-3 gap-1 p-1 rounded-xl mb-3"
          style={{ background: 'var(--bg-subtle)' }}
        >
          <button
            type="button"
            data-testid="mode-switch-mail"
            onClick={() => switchWorkspaceMode('PERSONAL_MAIL')}
            className={`py-1.5 rounded-lg text-[11px] font-bold transition ${
              isPersonalMail ? 'bg-violet-600 text-white shadow' : ''
            }`}
          >
            ✉️ Mail
          </button>
          <button
            type="button"
            data-testid="mode-switch-dukan"
            onClick={() => switchWorkspaceMode('DUKAN')}
            className={`py-1.5 rounded-lg text-[11px] font-bold transition ${
              isDukan ? 'bg-emerald-600 text-white shadow' : ''
            }`}
          >
            🏪 Dukan
          </button>
          <button
            type="button"
            data-testid="mode-switch-pro"
            onClick={() => switchWorkspaceMode('PRO')}
            className={`py-1.5 rounded-lg text-[11px] font-bold transition ${
              !isDukan && !isPersonalMail ? 'bg-indigo-600 text-white shadow' : ''
            }`}
          >
            🏢 Pro
          </button>
        </div>

        {/* Navigation */}
        <nav
          data-testid={
            isPersonalMail
              ? 'mail-primary-nav'
              : isDukan
                ? 'dukan-primary-nav'
                : 'pro-primary-nav'
          }
          className="flex-1 overflow-y-auto space-y-0.5"
        >
          {visibleNav.map((item) => {
            const active = isPersonalMail
              ? (activeView.startsWith('mail_') ? activeView === item.id : item.id === 'mail_talk')
              : activeView === item.id;
            const MailIcon = 'IconComp' in item ? (item as { IconComp: typeof Mic }).IconComp : null;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={
                  isPersonalMail
                    ? 'mail-primary-nav-item'
                    : isDukan
                      ? 'dukan-primary-nav-item'
                      : `pro-nav-${item.id}`
                }
                onClick={() => {
                  setActiveView(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 ${isDukan || isPersonalMail ? 'py-3 text-sm font-bold' : 'py-2 text-xs font-semibold'} rounded-xl transition`}
                style={{
                  background: active
                    ? isPersonalMail
                      ? 'var(--bg-active)'
                      : isDukan
                        ? 'var(--emerald-soft)'
                        : 'var(--bg-active)'
                    : 'transparent',
                  color: active
                    ? isDukan
                      ? 'var(--emerald)'
                      : 'var(--accent)'
                    : 'var(--text-secondary)',
                }}
              >
                {MailIcon ? <MailIcon className="w-4 h-4 shrink-0" /> : <span>{item.icon}</span>}
                <span>{item.label}</span>
              </button>
            );
          })}
          {(isDukan || isPersonalMail) && data.user.isSuperAdmin && (
            <button
              type="button"
              onClick={() => setActiveView('admin')}
              className="w-full mt-2 py-2 px-3 rounded-xl border text-xs font-bold"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              🏛️ Platform Admin
            </button>
          )}
        </nav>

        {/* User Footer */}
        <div className="pt-3 mt-2 border-t flex items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
              {data.user.avatarInitials}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">{data.user.name}</div>
              <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                {activeWorkspace.role}
              </div>
            </div>
          </div>
          <button type="button" onClick={logout} className="text-xs font-bold text-rose-600 shrink-0">
            Logout
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Topbar */}
        <header
          className="h-14 border-b px-2.5 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-3 shrink-0 overflow-x-clip"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 sm:gap-2 flex-1 min-w-0 max-w-lg">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden px-2 py-1.5 rounded-lg border text-xs font-bold shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              ☰
            </button>
            <button
              type="button"
              onClick={() => setAskAiOpen(true)}
              className="flex-1 min-w-0 text-left px-2.5 sm:px-3 py-1.5 rounded-xl text-xs flex items-center justify-between gap-1.5 border whitespace-nowrap overflow-hidden"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <span className="truncate sm:hidden">✨ Ask AI</span>
              <span className="truncate hidden sm:inline">✨ Ask TAZKO Chief of Staff...</span>
              <kbd className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/70 border shrink-0">Ctrl K</kbd>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              data-testid="global-voice-btn"
              aria-label="Open TAZKO Voice Assistant"
              onClick={() => setVoiceOpen(true)}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl text-xs font-bold text-white shadow-xs whitespace-nowrap transition ${
                isDukan ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
            >
              <span aria-hidden="true">🎙️</span>
              <span className="hidden md:inline">{isDukan ? dukanCopy.voiceCta : 'Voice AI'}</span>
            </button>
            {!isPersonalMail && <SoundboxWidget workspaceId={activeWorkspace.id} />}
            {!isPersonalMail && <AiHealthIndicator workspace={activeWorkspace} />}
            <button
              type="button"
              onClick={() => setLangPickerOpen(true)}
              className="px-2 sm:px-2.5 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              {currentLang.flag} <span className="hidden sm:inline">{currentLang.native}</span> ▾
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="px-2 sm:px-2.5 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              {theme === 'light' ? '🌙' : '☀️'}
            </button>
          </div>
        </header>

        {/* Offline Banner (never queues financial/outbound actions silently) */}
        {isOffline && (
          <div className="px-4 py-2 bg-amber-100 border-b border-amber-300 text-amber-950 text-xs font-bold text-center">
            📡 You are offline. Outbound messages and financial ledger posts are paused until connection resumes.
          </div>
        )}

        {/* Active View inside Unified Consistent Responsive Grid Container */}
        <main
          data-testid={isViewportLockedMail ? 'tazko-main-viewport-locked' : 'tazko-main-scrollable'}
          className={
            isViewportLockedMail
              ? `flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col ${isPersonalMail ? 'pb-[60px] md:pb-0' : ''}`
              : `flex-1 min-h-0 min-w-0 overflow-y-auto tazko-scroll p-4 sm:p-6 ${isDukan || isPersonalMail ? 'pb-24 md:pb-6' : ''}`
          }
        >
          <div
            className={
              isViewportLockedMail
                ? 'w-full flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden'
                : 'w-full max-w-[1480px] mx-auto'
            }
          >
            {isPersonalMail && activeView !== 'admin' ? (
              <PersonalMailView
                workspace={activeWorkspace}
                activeTab={effectiveMailTab}
                currentUserId={data.user.id}
                userName={data.user.name}
                allWorkspaces={data.workspaces}
                onOpenVoice={() => setVoiceOpen(true)}
                onNavigateTab={(tab) => setActiveView(`mail_${tab}` as NavView)}
              />
            ) : (
              <>
            {activeView === 'today' &&
              (isDukan ? (
                <DukanDashboard
                  workspace={activeWorkspace}
                  onOpenVoice={() => setVoiceOpen(true)}
                  onNavigate={(view, section) => {
                    if (view === 'dukan_hub') setDukanSubTab('hub');
                    navigateToFeature(view, section);
                  }}
                />
              ) : (
                <BusinessProDashboard
                  workspace={activeWorkspace}
                  onOpenVoice={() => setVoiceOpen(true)}
                  onOpenAskAi={() => setAskAiOpen(true)}
                  onNavigate={(view, section) => navigateToFeature(view, section)}
                />
              ))}
            {activeView === 'inbox' && <InboxView workspace={activeWorkspace} />}
            {activeView === 'email' && (
              <SmartEmailAndDnaView workspace={activeWorkspace} onOpenVoice={() => setVoiceOpen(true)} />
            )}
            {activeView === 'nextgen' && (
              <NextGenCommandHub key={nextGenSection} workspace={activeWorkspace} initialSection={nextGenSection} />
            )}
            {activeView === 'orders' && <OrdersView workspace={activeWorkspace} />}
            {activeView === 'khata' && <KhataView workspace={activeWorkspace} />}
            {activeView === 'dukan_hub' && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'hub', label: '🛡️ Cash, Shield & Tools' },
                    { id: 'ratelist', label: '📋 Rate List' },
                    { id: 'riders', label: '🛵 Riders' },
                    { id: 'channels', label: '🔌 Apps' },
                    { id: 'settings', label: '⚙️ Settings & AI' },
                  ].map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setDukanSubTab(sub.id as typeof dukanSubTab)}
                      className={`px-3 py-2 rounded-xl text-xs font-extrabold border ${
                        dukanSubTab === sub.id ? 'bg-emerald-600 text-white border-emerald-600' : ''
                      }`}
                      style={dukanSubTab === sub.id ? undefined : { background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
                {dukanSubTab === 'hub' && (
                  <NextGenCommandHub key={nextGenSection} workspace={activeWorkspace} initialSection={nextGenSection} />
                )}
                {dukanSubTab === 'ratelist' && <RateListView workspace={activeWorkspace} />}
                {dukanSubTab === 'riders' && <RidersView workspace={activeWorkspace} />}
                {dukanSubTab === 'channels' && <ChannelsView workspace={activeWorkspace} />}
                {dukanSubTab === 'settings' && <SettingsView workspace={activeWorkspace} />}
              </div>
            )}
            {activeView === 'ratelist' && <RateListView workspace={activeWorkspace} />}
            {activeView === 'riders' && <RidersView workspace={activeWorkspace} />}
            {activeView === 'brain' && <BrainView workspace={activeWorkspace} />}
            {activeView === 'channels' && <ChannelsView workspace={activeWorkspace} />}
            {activeView === 'contacts' && <ContactsView workspace={activeWorkspace} />}
            {activeView === 'commitments' && <CommitmentsView workspace={activeWorkspace} />}
            {activeView === 'team' && <TeamView workspace={activeWorkspace} />}
            {activeView === 'reports' && <ReportsView workspace={activeWorkspace} />}
            {activeView === 'notifications' && <NotificationsView workspace={activeWorkspace} />}
            {activeView === 'settings' && <SettingsView workspace={activeWorkspace} />}
            {activeView === 'admin' && <PlatformAdminView />}
              </>
            )}
          </div>
        </main>

        {/* Mobile-First 4-Tab Bottom Navigation Bar in Personal Mail Mode */}
        {isPersonalMail && (
          <nav
            data-testid="mail-mobile-bottom-nav"
            className="md:hidden fixed bottom-0 inset-x-0 z-30 h-[60px] border-t grid grid-cols-4 px-1 py-1 shadow-lg"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {mailPrimaryNav.map((item) => {
              const active = activeView.startsWith('mail_') ? activeView === item.id : item.id === 'mail_talk';
              const Icon = item.IconComp;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`flex flex-col items-center justify-center min-h-[48px] py-1.5 rounded-xl text-[11px] font-bold transition ${
                    active ? 'text-indigo-700 bg-indigo-50/90' : 'opacity-75'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="mt-1 truncate max-w-full">{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Mobile-First 5-Tab Bottom Navigation Bar in Dukan Mode */}
        {isDukan && (
          <nav
            data-testid="dukan-mobile-bottom-nav"
            className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t grid grid-cols-5 px-1 py-1.5 shadow-lg"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            {dukanPrimaryNav.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-extrabold ${
                    active ? 'text-emerald-700 bg-emerald-50' : 'opacity-75'
                  }`}
                >
                  <span className="text-base leading-none">{item.icon}</span>
                  <span className="mt-0.5 truncate max-w-full">{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Global Ask AI Chief of Staff Modal */}
      {askAiOpen && (() => {
        const cachedHealth = qc.getQueryData<AiHealthSnapshot>(['ai-health', activeWorkspace.id]);
        return (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setAskAiOpen(false)}>
            <div
              className="w-full max-w-xl rounded-2xl p-5 shadow-2xl border space-y-4 max-h-[88vh] overflow-y-auto"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-extrabold text-base">✨ Ask TAZKO Chief of Staff</h3>
                  <div className="text-[11px] mt-0.5 flex flex-wrap items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <span>{cachedHealth ? cachedHealth.headline : activeWorkspace.aiEnabled ? 'AI Ready' : 'AI Disabled'}</span>
                    {cachedHealth?.models.heavyModel && (
                      <code className="px-1.5 py-0.5 rounded bg-black/5 font-mono text-[10px]">{cachedHealth.models.heavyModel}</code>
                    )}
                  </div>
                </div>
                <button type="button" onClick={() => setAskAiOpen(false)} className="text-sm font-bold px-2 py-1">
                  ✕
                </button>
              </div>
              <form onSubmit={runAskAi} className="flex gap-2">
                <input
                  autoFocus
                  className="flex-1 px-3 py-2 text-sm tazko-input"
                  value={askQuery}
                  onChange={(e) => setAskQuery(e.target.value)}
                  placeholder="e.g. How much payment is outstanding? What is our return policy?"
                />
                <button
                  type="submit"
                  disabled={askLoading || !askQuery.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {askLoading ? 'Thinking...' : 'Ask'}
                </button>
              </form>
              {askError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center justify-between gap-2">
                  <span>⚠️ {askError}</span>
                  <button type="button" onClick={() => runAskAi()} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold whitespace-nowrap">
                    ↻ Retry
                  </button>
                </div>
              )}
              {askAnswer && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className={`px-2 py-0.5 rounded-full font-bold ${askAnswer.mode === 'live' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                      {askAnswer.mode === 'live' ? `Real AI • ${askAnswer.provider}/${askAnswer.model}` : 'Deterministic Fallback'}
                    </span>
                    {askAnswer.ragInfo && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 font-semibold">
                        KB: {askAnswer.ragInfo.matchedChunks} match(es) • {askAnswer.ragInfo.retrievalBackend} ({askAnswer.ragInfo.embeddingModel})
                      </span>
                    )}
                    {askAnswer.latencyMs != null && (
                      <span className="font-mono" style={{ color: 'var(--text-muted)' }}>{askAnswer.latencyMs}ms</span>
                    )}
                  </div>
                  {askAnswer.warning && (
                    <div className="text-[11px] px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                      ⚠️ {askAnswer.warning}
                    </div>
                  )}
                  <div className="p-3.5 rounded-xl text-sm whitespace-pre-wrap" style={{ background: 'var(--bg-subtle)' }}>
                    {askAnswer.answer}
                  </div>
                  {askAnswer.sources.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
                        Source Evidence & Citations ({askAnswer.sources.length})
                      </div>
                      {askAnswer.sources.map((s, idx) => (
                        <div key={idx} className="text-xs px-2.5 py-1.5 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
                          <strong>{s.label}:</strong> {s.excerpt}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 25-Language Picker Modal */}
      {langPickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setLangPickerOpen(false)}>
          <div
            className="w-full max-w-2xl rounded-2xl p-5 shadow-2xl border space-y-3"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-base">🌐 25-Language Selector (Auto-RTL)</h3>
              <button type="button" onClick={() => setLangPickerOpen(false)} className="text-sm font-bold">
                ✕
              </button>
            </div>
            <input
              className="w-full px-3 py-2 text-sm tazko-input"
              placeholder="Search language..."
              value={langSearch}
              onChange={(e) => setLangSearch(e.target.value)}
            />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-80 overflow-y-auto">
              {TAZKO_LANGUAGES.filter(
                (l) =>
                  l.label.toLowerCase().includes(langSearch.toLowerCase()) ||
                  l.native.toLowerCase().includes(langSearch.toLowerCase()),
              ).map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => {
                    setLanguage(l.code);
                    setLangPickerOpen(false);
                    showToast(`Language switched to ${l.flag} ${l.native}${l.rtl ? ' (RTL)' : ''}`);
                  }}
                  className={`p-2.5 rounded-xl border text-left text-xs ${
                    language === l.code ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-bold' : ''
                  }`}
                  style={{ borderColor: language === l.code ? undefined : 'var(--border-subtle)' }}
                >
                  <div>
                    {l.flag} {l.native}
                  </div>
                  <div className="text-[10px] opacity-70">
                    {l.label} {l.rtl ? '• RTL' : ''}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Global Voice Assistant Modal (Azure Realtime WebRTC + Live Fallback Pipeline) */}
      <VoiceAssistantModal workspace={activeWorkspace} open={voiceOpen} onClose={() => setVoiceOpen(false)} />

      {/* Toast */}
      {toastMessage && (
        <div className={`fixed ${isDukan || isPersonalMail ? 'bottom-20 md:bottom-4' : 'bottom-4'} right-4 z-50 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-xl max-w-[calc(100vw-32px)]`}>
          {toastMessage}
        </div>
      )}
    </div>
  );
}
