'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type NavView, type NextGenSection, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLanguageByCode } from '@tazko/shared';
import { useState } from 'react';

interface ProBriefingItem {
  conversationId: string;
  sourceMessageId: string | null;
  customerName: string;
  channel: string;
  assignedAgentName: string;
  statusBadge: string;
  messageDirection: 'INBOUND' | 'OUTBOUND' | 'SANDBOX_OUTBOUND';
  replyStatus: 'AWAITING_REPLY' | 'REPLIED_LIVE' | 'REPLIED_SANDBOX_ONLY' | 'DRAFT_READY' | 'NO_INBOUND_YET';
  isFromToday: boolean;
  summary: string;
  latestInboundMessage?: { id: string; body: string; createdAt: string; isToday: boolean } | null;
  latestOutgoing?: { body: string; createdAt: string | null; mode: string } | null;
  pendingDraft?: { id: string; body: string; version: number; updatedAt: string } | null;
  khataBalance: string;
  pendingOrderTotal: string | null;
  unreadCount: number;
  lastMessageAt: string;
}

interface ProBriefingResponse {
  language: { code: string; label: string; native: string; flag: string; rtl: boolean };
  range: string;
  generatedAt: string;
  ai?: {
    mode: 'live' | 'deterministic_fallback';
    provider: string;
    model: string;
    narrative: string | null;
    warning?: string;
    liveAvailable: boolean;
    configuredProvider: string;
    configuredModel: string | null;
  };
  stats: {
    prioritizedConversations: number;
    unreadIncomingCount?: number;
    requiresAttentionCount?: number;
    pendingDraftsCount?: number;
    openCommitments: number;
    overdueCommitments: number;
    pendingOrdersCount: number;
    totalOutstandingKhata: string;
  };
  channelBreakdown?: Array<{ channel: string; conversations: number; unread: number; awaitingReply: number }>;
  pendingDrafts?: Array<{
    id: string;
    channel: string;
    recipientName: string;
    subject: string | null;
    bodyPlain: string;
    status: string;
    version: number;
    sourceConversationId: string | null;
    updatedAt: string;
  }>;
  items: ProBriefingItem[];
  commitments: Array<{
    id: string;
    owner: 'MINE' | 'THEIRS';
    summary: string;
    status: string;
    dueAt: string | null;
    conversationId: string | null;
    customer: { name: string };
  }>;
}

interface FollowUpCard {
  conversationId: string;
  customerName: string;
  channel: string;
  lastInteractionAt: string;
  lastMessagePreview: string;
  reason: string;
  confirmedValue: string | null;
  currency: string;
  suggestedReply: string;
}

interface PulseSnapshot {
  currency: string;
  salesToday: string;
  cashReceiptsToday: string;
  verifiedPaymentsToday: string;
  unverifiedPaymentClaimsCount: number;
  suspiciousReceiptsCount: number;
  pendingCustomerUdhaar: string;
  supplierPayablesByCurrency: Record<string, string>;
  pendingOrdersCount: number;
  lowStockCount: number;
  marginAlertsCount: number;
}

interface SetupChecklistResponse {
  completedCount: number;
  totalCount: number;
  isComplete?: boolean;
  liveExternalChannelsCount?: number;
  sandboxChannelsCount?: number;
  channelModeBadge?: string;
}

export function BusinessProDashboard({
  workspace,
  onOpenVoice,
  onOpenAskAi,
  onNavigate,
}: {
  workspace: WorkspaceSummary;
  onOpenVoice: () => void;
  onOpenAskAi: () => void;
  onNavigate: (view: NavView, section?: NextGenSection) => void;
}) {
  const { language, setLanguage, setSelectedConversationId, showToast } = useUiStore();
  const qc = useQueryClient();
  const langMeta = getLanguageByCode(language);

  const [range, setRange] = useState<'all' | 'today' | 'yesterday' | '7d' | '30d'>('all');
  const [channel, setChannel] = useState('ALL');
  const [agentId, setAgentId] = useState('ALL');
  const [deckIndex, setDeckIndex] = useState(0);
  const [editedDraft, setEditedDraft] = useState<string | null>(null);
  const [refreshAiFlag, setRefreshAiFlag] = useState(false);
  const [generatingAiBriefing, setGeneratingAiBriefing] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);

  const { data: teamData } = useQuery({
    queryKey: ['team', workspace.id],
    queryFn: () =>
      apiFetch<{ members: Array<{ id: string; name: string }> }>(`/api/v1/workspaces/${workspace.id}/team`, {
        workspaceId: workspace.id,
      }),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['briefing', workspace.id, language, range, channel, agentId, refreshAiFlag],
    queryFn: () =>
      apiFetch<ProBriefingResponse>(
        `/api/v1/workspaces/${workspace.id}/ai/briefing?lang=${encodeURIComponent(language)}&range=${range}&channel=${channel}&agentId=${agentId}${refreshAiFlag ? '&refreshAi=1' : ''}`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: deckData } = useQuery({
    queryKey: ['followup-deck', workspace.id, language],
    queryFn: () =>
      apiFetch<{ cards: FollowUpCard[] }>(
        `/api/v1/workspaces/${workspace.id}/ai/followup-deck?lang=${encodeURIComponent(language)}`,
        { workspaceId: workspace.id },
      ),
  });

  const showCommercePulse = workspace.businessCategory !== 'AGENCY_SERVICES';
  const { data: pulse } = useQuery({
    queryKey: ['nextgen-pulse', workspace.id],
    enabled: showCommercePulse,
    queryFn: () =>
      apiFetch<PulseSnapshot>(`/api/v1/workspaces/${workspace.id}/nextgen/pulse`, {
        workspaceId: workspace.id,
      }),
    staleTime: 20_000,
  });

  const { data: checklist } = useQuery({
    queryKey: ['setup-checklist', workspace.id],
    queryFn: () =>
      apiFetch<SetupChecklistResponse>(`/api/v1/workspaces/${workspace.id}/setup-checklist`, {
        workspaceId: workspace.id,
      }),
    staleTime: 60_000,
  });

  async function generateLiveAiBriefing() {
    setGeneratingAiBriefing(true);
    try {
      const fresh = await apiFetch<ProBriefingResponse>(
        `/api/v1/workspaces/${workspace.id}/ai/briefing?lang=${encodeURIComponent(language)}&range=${range}&channel=${channel}&agentId=${agentId}&refreshAi=1`,
        { workspaceId: workspace.id },
      );
      setRefreshAiFlag(true);
      qc.setQueryData(['briefing', workspace.id, language, range, channel, agentId, true], fresh);
      void qc.invalidateQueries({ queryKey: ['ai-usage', workspace.id] });
      showToast(
        fresh.ai?.mode === 'live'
          ? `Executive Briefing generated via ${fresh.ai.provider}/${fresh.ai.model}`
          : fresh.ai?.warning ?? 'Database-grounded executive summary updated',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate executive briefing');
    } finally {
      setGeneratingAiBriefing(false);
    }
  }

  function readBriefingAloud() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !data) return;
    const summaryText =
      data.ai?.narrative ??
      `You have ${data.stats.unreadIncomingCount ?? 0} unread incoming messages, ${data.stats.requiresAttentionCount ?? data.items.length} conversations requiring attention, ${data.stats.pendingDraftsCount ?? 0} pending drafts, and ${data.stats.overdueCommitments} overdue commitments.`;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(summaryText);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    window.speechSynthesis.speak(u);
  }

  const cards = deckData?.cards ?? [];
  const currentCard = cards[deckIndex % Math.max(1, cards.length)];
  const draftValue = editedDraft ?? currentCard?.suggestedReply ?? '';

  async function completeCommitment(id: string) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/commitments/${id}`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: { status: 'COMPLETED' },
      });
      showToast('Commitment marked completed');
      void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update commitment');
    }
  }

  async function approveAndSendCard() {
    if (!currentCard || !draftValue.trim()) return;
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/conversations/${currentCard.conversationId}/messages`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { body: draftValue.trim(), direction: 'OUTBOUND' },
      });
      setEditedDraft(null);
      setDeckIndex((i) => i + 1);
      showToast(`Follow-up approved & queued for ${currentCard.customerName}`);
      void qc.invalidateQueries({ queryKey: ['followup-deck', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send follow-up');
    }
  }

  async function cardAction(action: 'SNOOZE' | 'DISMISS') {
    if (!currentCard) return;
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/followup-deck/${currentCard.conversationId}/action`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { action },
      });
      setEditedDraft(null);
      showToast(action === 'SNOOZE' ? 'Conversation snoozed' : 'Follow-up dismissed');
      void qc.invalidateQueries({ queryKey: ['followup-deck', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed');
    }
  }

  const setupIncomplete = Boolean(checklist && !checklist.isComplete && checklist.completedCount < checklist.totalCount);
  const unreadIncoming = data?.stats.unreadIncomingCount ?? 0;
  const requiresAttention = data?.stats.requiresAttentionCount ?? data?.items.length ?? 0;
  const pendingDraftsCount = data?.stats.pendingDraftsCount ?? 0;
  const overdueCommitments = data?.stats.overdueCommitments ?? 0;

  return (
    <div data-testid="pro-dashboard" className="space-y-5">
      {/* A. Executive Header + Single Primary Ask/Voice Action */}
      <section className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            Executive Command Center · {workspace.name}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-0.5" style={{ fontFamily: 'var(--font-display)' }}>
            AI Communication Chief of Staff
          </h1>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} · Unified inbox triage, drafts &amp; commitments
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 p-1 rounded-xl tazko-card text-xs">
            {(
              [
                ['all', 'All'],
                ['today', 'Today'],
                ['7d', '7d'],
                ['30d', '30d'],
              ] as const
            ).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setRange(val)}
                className={`px-2.5 py-1 rounded-lg font-bold transition ${range === val ? 'bg-indigo-600 text-white' : ''}`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onOpenAskAi}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 shadow-xs"
          >
            ✨ Ask TAZKO
          </button>
          <button
            type="button"
            onClick={onOpenVoice}
            className="px-3.5 py-2 rounded-xl text-xs font-bold border hover:border-indigo-400"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            🎙️ Voice AI
          </button>
        </div>
      </section>

      {/* Compact Setup Indicator ONLY when onboarding is incomplete (Hidden once complete; full checklist lives in Settings) */}
      {setupIncomplete && checklist && (
        <div
          data-testid="compact-setup-indicator"
          className="tazko-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 font-bold">
              Onboarding {checklist.completedCount}/{checklist.totalCount}
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>
              {checklist.liveExternalChannelsCount
                ? `${checklist.liveExternalChannelsCount} live channel(s) connected.`
                : 'Sandbox channels active — live WhatsApp/Telegram/Email credentials pending.'}
            </span>
          </div>
          <button type="button" onClick={() => onNavigate('settings')} className="font-bold text-indigo-600 hover:underline">
            View Checklist in Settings →
          </button>
        </div>
      )}

      {/* B. Executive Communication KPI Row (4 Clean Metrics — Zero Financial Duplication) */}
      <section data-testid="pro-kpi-row" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="tazko-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Unread Incoming
          </div>
          <div className="text-2xl font-extrabold mt-1 text-indigo-600">{isLoading ? '—' : unreadIncoming}</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Customer messages waiting
          </div>
        </div>
        <div className="tazko-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Requires Attention
          </div>
          <div className="text-2xl font-extrabold mt-1 text-amber-600">{isLoading ? '—' : requiresAttention}</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Urgent, orders or awaiting reply
          </div>
        </div>
        <div className="tazko-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Pending Drafts
          </div>
          <div className="text-2xl font-extrabold mt-1 text-emerald-600">{isLoading ? '—' : pendingDraftsCount}</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Ready for approval in Queue
          </div>
        </div>
        <div className="tazko-card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Overdue Commitments
          </div>
          <div className="text-2xl font-extrabold mt-1 text-rose-600">{isLoading ? '—' : overdueCommitments}</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {data?.stats.openCommitments ?? 0} total open commitments
          </div>
        </div>
      </section>

      {/* C. Executive AI Chief of Staff Briefing (Restrained Porcelain & Indigo Surface — NOT a dense purple table!) */}
      <section
        data-testid="pro-executive-briefing"
        className="tazko-card p-5 border-l-4 border-l-indigo-600 space-y-3"
        dir={langMeta.rtl ? 'rtl' : 'ltr'}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold">✨ Executive Briefing</h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                {data?.ai?.mode === 'live' ? `Live AI · ${data.ai.model}` : 'Grounded Summary'}
              </span>
            </div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Synthesized strictly from authorized incoming messages, deadlines &amp; drafts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={readBriefingAloud}
              className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              🔊 Read Aloud
            </button>
            <button
              type="button"
              disabled={generatingAiBriefing}
              onClick={generateLiveAiBriefing}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-60"
            >
              {generatingAiBriefing ? 'Summarizing...' : '✨ Generate AI Summary'}
            </button>
            {(['ur', 'en', 'urdu_script', 'ar'] as const).map((code) => {
              const l = getLanguageByCode(code);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLanguage(code)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                    language === code ? 'bg-indigo-600 text-white border-indigo-600' : ''
                  }`}
                  style={language === code ? undefined : { borderColor: 'var(--border-subtle)' }}
                >
                  {l.flag} {l.native}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs">
            ⚠️ {error instanceof Error ? error.message : 'Unable to load executive briefing'}
          </div>
        )}

        {data?.ai?.narrative ? (
          <div className="p-3.5 rounded-xl border text-sm whitespace-pre-wrap leading-relaxed" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
            {data.ai.narrative}
          </div>
        ) : (
          <div className="p-3.5 rounded-xl border text-xs leading-relaxed flex flex-wrap items-center justify-between gap-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
            <span>
              <strong>{data?.items.length ?? 0}</strong> prioritized thread(s), <strong>{pendingDraftsCount}</strong> draft(s) awaiting approval, and{' '}
              <strong>{overdueCommitments}</strong> overdue commitment(s). Click <strong>Generate AI Summary</strong> for a live multi-channel narrative.
            </span>
            <button
              type="button"
              onClick={() => setShowEvidence((v) => !v)}
              className="text-indigo-600 font-bold hover:underline"
            >
              {showEvidence ? 'Hide Evidence ▲' : 'Inspect Source Evidence ▼'}
            </button>
          </div>
        )}

        {showEvidence && data && (
          <div className="p-3 rounded-xl border text-xs space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="font-bold text-[11px] uppercase" style={{ color: 'var(--text-muted)' }}>
              Verified Evidence Sources ({data.items.length})
            </div>
            {data.items.slice(0, 5).map((item) => (
              <div key={item.conversationId} className="flex justify-between gap-2">
                <span className="truncate">
                  <strong>{item.customerName}</strong> ({item.channel} · {item.messageDirection}): {item.summary}
                </span>
                <span className="font-mono text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                  {item.isFromToday ? 'Today' : new Date(item.lastMessageAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* D. Main Responsive 12-Column Command Grid (Utilizes Desktop 1280px–1920px Cleanly) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Main Left 8 Columns: Priority Inbox + Follow-Up Deck + Commitment Radar */}
        <div className="xl:col-span-8 space-y-5">
          {/* Priority Inbox (Direction-Accurate Cards, Never Confusing Outgoing with Incoming) */}
          <section data-testid="pro-priority-inbox" className="tazko-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-extrabold text-sm">📬 Priority Inbox &amp; Message Direction</h2>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Incoming messages, outgoing replies, test-mode executions, and unsent drafts separated cleanly
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select className="px-2.5 py-1 rounded-lg text-xs tazko-input" value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option value="ALL">All Channels</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="TELEGRAM">Telegram</option>
                  <option value="WEBCHAT">Webchat</option>
                  <option value="MESSENGER">Messenger</option>
                  <option value="INSTAGRAM">Instagram</option>
                </select>
                <select className="px-2.5 py-1 rounded-lg text-xs tazko-input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                  <option value="ALL">All Agents</option>
                  {(teamData?.members ?? []).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
                <button type="button" onClick={() => onNavigate('inbox')} className="text-xs font-bold text-indigo-600 hover:underline">
                  Full Inbox →
                </button>
              </div>
            </div>

            {isLoading && <div className="text-xs py-6 text-center opacity-70">Loading prioritized conversations...</div>}
            {!isLoading && (data?.items ?? []).length === 0 && (
              <div className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                No conversations match the selected filters.
              </div>
            )}

            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {(data?.items ?? []).slice(0, 8).map((item) => (
                <div key={item.conversationId} data-testid="pro-briefing-row" className="py-3 flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-sm">{item.customerName}</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                        {item.channel}
                      </span>
                      <span
                        data-testid="briefing-direction-badge"
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          item.messageDirection === 'INBOUND'
                            ? 'bg-emerald-100 text-emerald-900'
                            : item.messageDirection === 'SANDBOX_OUTBOUND'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-200 text-slate-800'
                        }`}
                      >
                        {item.messageDirection === 'INBOUND'
                          ? '↓ Incoming'
                          : item.messageDirection === 'SANDBOX_OUTBOUND'
                            ? '🧪 Test Mode Outgoing'
                            : '↑ Outgoing'}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                        {item.replyStatus.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {item.isFromToday ? 'Today' : new Date(item.lastMessageAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                      {item.summary}
                    </p>
                    {item.latestOutgoing && item.messageDirection === 'INBOUND' && (
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {item.latestOutgoing.mode === 'SANDBOX_SIMULATED' ? '🧪 Last Test Reply: ' : '↑ Last Reply: '}
                        <span className="italic">{item.latestOutgoing.body.slice(0, 90)}</span>
                      </div>
                    )}
                    {item.pendingDraft && (
                      <div className="text-[11px] text-indigo-600 font-semibold">
                        📝 Pending Draft (v{item.pendingDraft.version}): {item.pendingDraft.body.slice(0, 80)}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {Number(item.khataBalance) > 0 && (
                      <span className="text-[11px] font-mono font-semibold" style={{ color: 'var(--text-muted)' }}>
                        {workspace.currency} {item.khataBalance}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedConversationId(item.conversationId);
                        onNavigate('inbox');
                      }}
                      className="px-3 py-1.5 rounded-lg border text-xs font-bold hover:border-indigo-500"
                      style={{ borderColor: 'var(--border-strong)' }}
                    >
                      Open →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 2-Column Operations Area: Follow-Up Deck + Commitment Radar */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="tazko-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-sm">⚡ Follow-Up Deck</h2>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                  {cards.length} pending
                </span>
              </div>
              {!currentCard ? (
                <div className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                  All follow-ups cleared!
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl border text-xs" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm">{currentCard.customerName}</span>
                      <span className="font-mono font-bold text-emerald-700">
                        {currentCard.confirmedValue ? `${currentCard.currency} ${currentCard.confirmedValue}` : currentCard.channel}
                      </span>
                    </div>
                    <div className="text-indigo-600 font-semibold mt-0.5">{currentCard.reason}</div>
                    <div className="mt-1 opacity-80">&ldquo;{currentCard.lastMessagePreview}&rdquo;</div>
                  </div>
                  <textarea
                    rows={3}
                    className="w-full p-2.5 text-xs tazko-input"
                    value={draftValue}
                    onChange={(e) => setEditedDraft(e.target.value)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => { setEditedDraft(null); setDeckIndex((i) => i + 1); }} className="px-2.5 py-1 rounded-lg text-xs font-bold border">
                        Skip
                      </button>
                      <button type="button" onClick={() => cardAction('SNOOZE')} className="px-2.5 py-1 rounded-lg text-xs font-bold border">
                        Snooze
                      </button>
                      <button type="button" onClick={() => cardAction('DISMISS')} className="px-2.5 py-1 rounded-lg text-xs font-bold text-rose-700 border border-rose-200">
                        Dismiss
                      </button>
                    </div>
                    <button type="button" onClick={approveAndSendCard} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700">
                      ✓ Approve &amp; Send
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="tazko-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-sm">🤝 Commitment Radar</h2>
                <button type="button" onClick={() => onNavigate('commitments')} className="text-xs font-bold text-indigo-600 hover:underline">
                  Manage All →
                </button>
              </div>
              <div className="space-y-2">
                {(data?.commitments ?? []).length === 0 && (
                  <div className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                    No open commitments.
                  </div>
                )}
                {(data?.commitments ?? []).slice(0, 5).map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${c.status === 'OVERDUE' ? 'bg-rose-100 text-rose-800' : 'bg-indigo-100 text-indigo-800'}`}>
                          {c.owner === 'MINE' ? 'Ours' : 'Theirs'}
                        </span>
                        <span className="font-bold truncate">{c.customer.name}</span>
                      </div>
                      <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>{c.summary}</div>
                    </div>
                    <button type="button" onClick={() => completeCommitment(c.id)} className="px-2 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 text-white shrink-0">
                      ✓
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>

        {/* Right Rail (4 Columns): Channel Breakdown, Action Queue & Integrated Business Pulse */}
        <aside className="xl:col-span-4 space-y-5">
          {/* Channel Breakdown */}
          <section className="tazko-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-sm">📡 Channel Breakdown</h2>
              <button type="button" onClick={() => onNavigate('channels')} className="text-xs font-bold text-indigo-600 hover:underline">
                Configure →
              </button>
            </div>
            {(data?.channelBreakdown ?? []).length === 0 ? (
              <div className="text-xs py-3 text-center" style={{ color: 'var(--text-muted)' }}>
                No active channel conversations yet.
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                {data!.channelBreakdown!.map((ch) => (
                  <div key={ch.channel} className="p-2.5 rounded-xl border flex items-center justify-between" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                    <span className="font-bold">{ch.channel}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      <strong>{ch.conversations}</strong> chats · <strong>{ch.unread}</strong> unread · <strong>{ch.awaitingReply}</strong> awaiting
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Action Queue (Pending Communication Drafts) */}
          <section className="tazko-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-sm">📝 Action Queue</h2>
              <button type="button" onClick={() => onNavigate('email')} className="text-xs font-bold text-indigo-600 hover:underline">
                Open Queue →
              </button>
            </div>
            {(data?.pendingDrafts ?? []).length === 0 ? (
              <div className="text-xs py-3 text-center" style={{ color: 'var(--text-muted)' }}>
                No pending drafts awaiting approval.
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                {data!.pendingDrafts!.slice(0, 4).map((d) => (
                  <div key={d.id} className="p-2.5 rounded-xl border space-y-1" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold truncate">{d.recipientName}</span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">{d.channel}</span>
                    </div>
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>{d.bodyPlain}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Coherent Integrated Business Pulse (Shown for Commerce Workspaces; omitted for pure Agency Services) */}
          {showCommercePulse && pulse && (
            <section data-testid="pro-business-pulse" className="tazko-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-sm">⚡ Business Pulse</h2>
                <button type="button" onClick={() => onNavigate('nextgen', 'payments')} className="text-xs font-bold text-indigo-600 hover:underline">
                  Cash &amp; Commerce →
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Sales Today</div>
                  <div className="font-extrabold text-sm mt-0.5">{pulse.currency} {pulse.salesToday}</div>
                </div>
                <div className="p-2.5 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Verified Receipts</div>
                  <div className="font-extrabold text-sm mt-0.5 text-emerald-600">{pulse.currency} {pulse.verifiedPaymentsToday}</div>
                </div>
                <div className="p-2.5 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Receivables</div>
                  <div className="font-extrabold text-sm mt-0.5 text-rose-600">{pulse.currency} {pulse.pendingCustomerUdhaar}</div>
                </div>
                <div className="p-2.5 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Pending Orders</div>
                  <div className="font-extrabold text-sm mt-0.5">{pulse.pendingOrdersCount}</div>
                </div>
              </div>
              <div className="text-[11px] flex flex-wrap items-center justify-between gap-2 pt-1" style={{ color: 'var(--text-muted)' }}>
                <span>
                  Suppliers:{' '}
                  <strong>
                    {Object.entries(pulse.supplierPayablesByCurrency)
                      .map(([c, v]) => `${c} ${v}`)
                      .join(', ') || `${pulse.currency} 0.00`}
                  </strong>
                </span>
                <span>
                  {pulse.lowStockCount} low stock · {pulse.marginAlertsCount} margin
                </span>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
