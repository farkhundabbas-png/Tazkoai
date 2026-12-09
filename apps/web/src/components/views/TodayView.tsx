'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLanguageByCode } from '@tazko/shared';

interface BriefingResponse {
  language: { code: string; label: string; native: string; flag: string; rtl: boolean };
  generatedAt: string;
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

export function TodayView({ workspace }: { workspace: WorkspaceSummary }) {
  const { language, setLanguage, setActiveView, setSelectedConversationId, setAskAiOpen, showToast } = useUiStore();
  const qc = useQueryClient();
  const langMeta = getLanguageByCode(language);

  const { data, isLoading, error } = useQuery({
    queryKey: ['briefing', workspace.id, language],
    queryFn: () =>
      apiFetch<BriefingResponse>(`/api/v1/workspaces/${workspace.id}/ai/briefing?lang=${encodeURIComponent(language)}`, {
        workspaceId: workspace.id,
      }),
  });

  async function completeCommitment(id: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/commitments/${id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { status: 'COMPLETED' },
    });
    showToast('Commitment marked completed');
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
        <div className="flex items-center gap-2">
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

      {/* 60-Second Structured AI Briefing Table */}
      <div className="tazko-briefing p-5 shadow-md" dir={langMeta.rtl ? 'rtl' : 'ltr'}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider opacity-80">
              60-Second Structured AI Briefing • {langMeta.flag} {langMeta.native}
            </div>
            <div className="text-sm opacity-95 mt-0.5">
              Grounded directly in your authorized conversations, pending orders & Khata balances (AI Firewall-locked chats excluded).
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['ur', 'en', 'urdu_script', 'ar'] as const).map((code) => {
              const l = getLanguageByCode(code);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLanguage(code)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold transition ${
                    language === code ? 'bg-white text-indigo-700' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {l.flag} {l.native}
                </button>
              );
            })}
          </div>
        </div>

        {isLoading && <div className="text-sm py-6 opacity-80">Generating briefing from database...</div>}
        {error && (
          <div className="p-3 rounded-xl bg-rose-500/30 text-sm">
            {error instanceof Error ? error.message : 'Unable to load briefing'}
          </div>
        )}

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
                      No urgent open conversations right now.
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
                      <div className="text-xs opacity-75">{item.channel}</div>
                    </td>
                    <td className="py-2.5 px-3 max-w-md">{item.summary}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono text-xs">
                      {item.pendingOrderTotal ? `Order: Rs. ${item.pendingOrderTotal}` : `Khata: Rs. ${item.khataBalance}`}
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

      {/* KPI Strip */}
      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Total Udhaar Khata Receivable
            </div>
            <div className="text-2xl font-extrabold mt-1 text-rose-600">
              {workspace.currency} {data.stats.totalOutstandingKhata}
            </div>
          </div>
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Pending / Active Orders
            </div>
            <div className="text-2xl font-extrabold mt-1 text-emerald-600">{data.stats.pendingOrdersCount}</div>
          </div>
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Prioritized Conversations
            </div>
            <div className="text-2xl font-extrabold mt-1 text-indigo-600">{data.stats.prioritizedConversations}</div>
          </div>
          <div className="tazko-card p-4">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
              Overdue Commitments
            </div>
            <div className="text-2xl font-extrabold mt-1 text-amber-600">{data.stats.overdueCommitments}</div>
          </div>
        </div>
      )}

      {/* Commitment & Promise Radar */}
      {data && (
        <div className="tazko-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-base">🤝 Commitment & Promise Radar</h2>
            <button
              type="button"
              onClick={() => setActiveView('commitments')}
              className="text-xs font-bold text-indigo-600"
            >
              Manage All →
            </button>
          </div>
          <div className="space-y-2">
            {data.commitments.length === 0 && (
              <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
                No open commitments.
              </div>
            )}
            {data.commitments.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        c.status === 'OVERDUE' ? 'bg-rose-100 text-rose-700' : 'bg-indigo-100 text-indigo-700'
                      }`}
                    >
                      {c.owner === 'MINE' ? 'You Promised' : 'They Promised'} • {c.status}
                    </span>
                    <span className="text-sm font-bold">{c.customer.name}</span>
                  </div>
                  <div className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {c.summary}
                  </div>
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
                      Jump to Chat
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => completeCommitment(c.id)}
                    className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white"
                  >
                    ✓ Done
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
