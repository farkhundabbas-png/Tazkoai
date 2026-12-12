'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLanguageByCode } from '@tazko/shared';
import { useState } from 'react';

interface BriefingResponse {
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
    openCommitments: number;
    overdueCommitments: number;
    pendingOrdersCount: number;
    totalOutstandingKhata: string;
  };
  items: Array<{
    conversationId: string;
    customerName: string;
    channel: string;
    assignedAgentName: string;
    statusBadge: string;
    summary: string;
    khataBalance: string;
    pendingOrderTotal: string | null;
    unreadCount: number;
  }>;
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

export function TodayView({ workspace }: { workspace: WorkspaceSummary }) {
  const { language, setLanguage, setActiveView, setSelectedConversationId, setAskAiOpen, showToast } = useUiStore();
  const qc = useQueryClient();
  const langMeta = getLanguageByCode(language);

  const [range, setRange] = useState<'all' | 'today' | 'yesterday' | '7d' | '30d'>('all');
  const [channel, setChannel] = useState('ALL');
  const [agentId, setAgentId] = useState('ALL');
  const [deckIndex, setDeckIndex] = useState(0);
  const [editedDraft, setEditedDraft] = useState<string | null>(null);
  const [refreshAiFlag, setRefreshAiFlag] = useState(false);
  const [generatingAiBriefing, setGeneratingAiBriefing] = useState(false);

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
      apiFetch<BriefingResponse>(
        `/api/v1/workspaces/${workspace.id}/ai/briefing?lang=${encodeURIComponent(language)}&range=${range}&channel=${channel}&agentId=${agentId}${refreshAiFlag ? '&refreshAi=1' : ''}`,
        { workspaceId: workspace.id },
      ),
  });

  async function generateLiveAiBriefing() {
    setGeneratingAiBriefing(true);
    try {
      const fresh = await apiFetch<BriefingResponse>(
        `/api/v1/workspaces/${workspace.id}/ai/briefing?lang=${encodeURIComponent(language)}&range=${range}&channel=${channel}&agentId=${agentId}&refreshAi=1`,
        { workspaceId: workspace.id },
      );
      setRefreshAiFlag(true);
      qc.setQueryData(['briefing', workspace.id, language, range, channel, agentId, true], fresh);
      void qc.invalidateQueries({ queryKey: ['ai-usage', workspace.id] });
      showToast(
        fresh.ai?.mode === 'live'
          ? `Live AI Briefing generated via ${fresh.ai.provider}/${fresh.ai.model}!`
          : fresh.ai?.warning ?? 'Returned database-grounded briefing',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate AI briefing');
    } finally {
      setGeneratingAiBriefing(false);
    }
  }

  const { data: deckData } = useQuery({
    queryKey: ['followup-deck', workspace.id, language],
    queryFn: () =>
      apiFetch<{ cards: FollowUpCard[] }>(
        `/api/v1/workspaces/${workspace.id}/ai/followup-deck?lang=${encodeURIComponent(language)}`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: checklistData } = useQuery({
    queryKey: ['setup-checklist', workspace.id],
    queryFn: () =>
      apiFetch<{
        completedCount: number;
        totalCount: number;
        steps: Array<{ id: number; title: string; completed: boolean; targetView: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/setup-checklist`, { workspaceId: workspace.id }),
  });

  const cards = deckData?.cards ?? [];
  const currentCard = cards[deckIndex % Math.max(1, cards.length)];
  const draftValue = editedDraft ?? currentCard?.suggestedReply ?? '';

  async function completeCommitment(id: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/commitments/${id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { status: 'COMPLETED' },
    });
    showToast('Commitment marked completed');
    void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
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
      showToast(`Follow-up approved & sent to ${currentCard.customerName}!`);
      void qc.invalidateQueries({ queryKey: ['followup-deck', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send follow-up');
    }
  }

  async function cardAction(action: 'SNOOZE' | 'DISMISS') {
    if (!currentCard) return;
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/followup-deck/${currentCard.conversationId}/action`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: { action },
    });
    setEditedDraft(null);
    showToast(action === 'SNOOZE' ? 'Conversation snoozed' : 'Follow-up dismissed');
    void qc.invalidateQueries({ queryKey: ['followup-deck', workspace.id] });
    void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
            {workspace.mode === 'DUKAN' ? 'Aaj Ka Hisab 👋' : 'Good Afternoon 👋'}
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {workspace.name} — Live PostgreSQL Chief of Staff Briefing
            {workspace.isDemoSeeded && (
              <span className="ml-2 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                DEMO SEEDED DATA
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAskAiOpen(true)}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700"
          >
            ⚡ Ask Chief of Staff (Ctrl+K)
          </button>
          <button
            type="button"
            onClick={() => setActiveView('inbox')}
            className="px-3.5 py-2 rounded-xl text-xs font-bold border"
            style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
          >
            Open Unified Inbox →
          </button>
        </div>
      </div>

      {/* Filters Row: Date Range, Channel & Agent */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex gap-1 p-1 rounded-xl tazko-card">
          {(
            [
              ['all', 'All'],
              ['today', 'Today'],
              ['yesterday', 'Yesterday'],
              ['7d', 'Last 7d'],
              ['30d', 'Last 30d'],
            ] as const
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              onClick={() => setRange(val)}
              className={`px-2.5 py-1 rounded-lg font-bold ${range === val ? 'bg-indigo-600 text-white' : ''}`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <select className="px-2.5 py-1.5 rounded-xl text-xs font-semibold tazko-input" value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="ALL">All Channels</option>
          <option value="WHATSAPP">WhatsApp</option>
          <option value="TELEGRAM">Telegram</option>
          <option value="WEBCHAT">Webchat</option>
          <option value="MESSENGER">Messenger</option>
          <option value="INSTAGRAM">Instagram</option>
        </select>
        {workspace.mode !== 'DUKAN' && (
          <select className="px-2.5 py-1.5 rounded-xl text-xs font-semibold tazko-input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="ALL">All Agents</option>
            {(teamData?.members ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* 60-Second Structured AI Briefing Table */}
      <div className="tazko-briefing p-5 shadow-md" dir={langMeta.rtl ? 'rtl' : 'ltr'}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider opacity-80">
              60-Second Structured AI Briefing • {langMeta.flag} {langMeta.native}
            </div>
            <div className="text-sm opacity-95 mt-0.5">
              Grounded in authorized conversations, pending orders & Khata balances (AI Firewall-locked chats excluded).
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={generatingAiBriefing}
              onClick={generateLiveAiBriefing}
              className="px-3 py-1 rounded-full text-xs font-bold bg-white text-indigo-800 hover:bg-indigo-50 disabled:opacity-60 whitespace-nowrap"
            >
              {generatingAiBriefing
                ? workspace.mode === 'DUKAN'
                  ? 'Checking your orders...'
                  : 'Generating AI Briefing...'
                : data?.ai?.mode === 'live'
                  ? '↻ Refresh AI Briefing'
                  : '✨ Generate AI Briefing'}
            </button>
            {(['ur', 'en', 'urdu_script', 'ar'] as const).map((code) => {
              const l = getLanguageByCode(code);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLanguage(code)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold transition whitespace-nowrap ${
                    language === code ? 'bg-white text-indigo-700' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {l.flag} {l.native}
                </button>
              );
            })}
          </div>
        </div>

        {/* AI Operational Status & Live Executive Narrative */}
        {data?.ai && (
          <div className="mb-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={`px-2.5 py-0.5 rounded-full font-bold ${data.ai.mode === 'live' ? 'bg-emerald-400/25 text-white border border-emerald-200/40' : 'bg-white/15 text-white/95'}`}>
                {data.ai.mode === 'live'
                  ? workspace.mode === 'DUKAN'
                    ? '✓ AI Ready — Live Summary'
                    : `✓ Real AI • ${data.ai.provider} / ${data.ai.model}`
                  : workspace.mode === 'DUKAN'
                    ? '📋 Live Shop Summary (Click Generate AI Briefing)'
                    : `Database-Grounded Briefing (${data.ai.liveAvailable ? `AI ready on ${data.ai.configuredProvider}/${data.ai.configuredModel}` : 'Deterministic Fallback'})`}
              </span>
              <span className="opacity-75 font-mono">
                Generated {new Date(data.generatedAt).toLocaleTimeString()}
              </span>
            </div>
            {data.ai.narrative && (
              <div className="p-3.5 rounded-xl bg-white/15 border border-white/20 text-sm whitespace-pre-wrap leading-relaxed">
                {data.ai.narrative}
              </div>
            )}
            {data.ai.warning && (
              <div className="p-2.5 rounded-xl bg-amber-400/20 border border-amber-200/40 text-xs">
                ⚠️ {data.ai.warning}
              </div>
            )}
          </div>
        )}

        {isLoading && <div className="text-sm py-6 opacity-80">Generating briefing from database...</div>}
        {error && <div className="p-3 rounded-xl bg-rose-500/30 text-sm">{error instanceof Error ? error.message : 'Unable to load briefing'}</div>}

        {data && (
          <div className="overflow-x-auto rounded-xl bg-white/10 border border-white/15">
            <table className="w-full text-sm text-left min-w-[640px]">
              <thead>
                <tr className="border-b border-white/15 text-[11px] uppercase opacity-80">
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Contact & Channel</th>
                  <th className="py-2.5 px-3">Evidence-Linked Summary</th>
                  <th className="py-2.5 px-3">Khata / Order</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {data.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center opacity-80">
                      No matching conversations for the selected filters.
                    </td>
                  </tr>
                )}
                {data.items.map((item) => (
                  <tr key={item.conversationId} className="hover:bg-white/10 transition">
                    <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-full text-xs bg-white/20">{item.statusBadge}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold">{item.customerName}</div>
                      <div className="text-xs opacity-75">
                        {item.channel} • {item.assignedAgentName}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 max-w-md">{item.summary}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono text-xs">
                      {item.pendingOrderTotal
                        ? `Order: ${workspace.currency} ${item.pendingOrderTotal}`
                        : `Khata: ${workspace.currency} ${item.khataBalance}`}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedConversationId(item.conversationId);
                          setActiveView('inbox');
                        }}
                        className="px-3 py-1 rounded-lg bg-white text-indigo-700 font-bold text-xs hover:bg-indigo-50"
                      >
                        Open →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* KPI Strip (shown in Business Pro; Dukan Mode uses streamlined BusinessPulseStrip above to prevent bloat) */}
      {data && workspace.mode !== 'DUKAN' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Total Udhaar Khata Receivable</div>
            <div className="text-2xl font-extrabold mt-1 text-rose-600">{workspace.currency} {data.stats.totalOutstandingKhata}</div>
          </div>
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Pending / Active Orders</div>
            <div className="text-2xl font-extrabold mt-1 text-emerald-600">{data.stats.pendingOrdersCount}</div>
          </div>
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Prioritized Conversations</div>
            <div className="text-2xl font-extrabold mt-1 text-indigo-600">{data.stats.prioritizedConversations}</div>
          </div>
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Overdue Commitments</div>
            <div className="text-2xl font-extrabold mt-1 text-amber-600">{data.stats.overdueCommitments}</div>
          </div>
        </div>
      )}

      {/* 2-Column Command Area: Actionable Follow-Up Deck + Commitment Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Actionable Follow-Up Deck */}
        <div className="tazko-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base">⚡ 60-Second Follow-Up Deck</h2>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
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
                <div className="text-indigo-700 font-semibold mt-0.5">{currentCard.reason}</div>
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
                  <button type="button" onClick={() => { setEditedDraft(null); setDeckIndex((i) => i + 1); }} className="px-2.5 py-1.5 rounded-lg text-xs font-bold border">
                    Skip
                  </button>
                  <button type="button" onClick={() => cardAction('SNOOZE')} className="px-2.5 py-1.5 rounded-lg text-xs font-bold border">
                    Snooze
                  </button>
                  <button type="button" onClick={() => cardAction('DISMISS')} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-700 border border-rose-200">
                    Dismiss
                  </button>
                </div>
                <button type="button" onClick={approveAndSendCard} className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700">
                  ✓ Approve & Send
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Commitment & Promise Radar */}
        {data && (
          <div className="tazko-card p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-base">🤝 Commitment & Promise Radar</h2>
              <button type="button" onClick={() => setActiveView('commitments')} className="text-xs font-bold text-indigo-600">
                Manage All →
              </button>
            </div>
            <div className="space-y-2">
              {data.commitments.length === 0 && (
                <div className="text-sm" style={{ color: 'var(--text-muted)' }}>No open commitments.</div>
              )}
              {data.commitments.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${c.status === 'OVERDUE' ? 'bg-rose-100 text-rose-700' : 'bg-indigo-100 text-indigo-700'}`}>
                        {c.owner === 'MINE' ? 'You Promised' : 'They Promised'} • {c.status}
                      </span>
                      <span className="text-sm font-bold">{c.customer.name}</span>
                    </div>
                    <div className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{c.summary}</div>
                  </div>
                  <div className="flex gap-2">
                    {c.conversationId && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedConversationId(c.conversationId);
                          setActiveView('inbox');
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold border"
                        style={{ borderColor: 'var(--border-strong)' }}
                      >
                        Jump
                      </button>
                    )}
                    <button type="button" onClick={() => completeCommitment(c.id)} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white">
                      ✓ Done
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Real DB-Computed 10-Step Pilot Setup Checklist (Zero Fake Toggles) */}
      {checklistData && (
        <div className="tazko-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-base">🚀 Pilot Setup Checklist (Live DB Progress)</h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Automatically reflects completed workspace actions — click any step to open its workflow.
              </p>
            </div>
            <span className="text-xs font-mono font-bold px-3 py-1 rounded-full bg-emerald-100 text-emerald-800">
              {checklistData.completedCount} / {checklistData.totalCount} completed
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {checklistData.steps.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveView(s.targetView as Parameters<typeof setActiveView>[0])}
                className={`text-left p-2.5 rounded-xl border text-xs transition ${
                  s.completed
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'hover:border-indigo-400'
                }`}
                style={{ borderColor: s.completed ? undefined : 'var(--border-subtle)' }}
              >
                <div className="font-bold">
                  {s.completed ? '✅' : '⬜'} {s.id}. {s.title}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
