'use client';

import type { AiHealthSnapshot } from '@/components/AiHealthIndicator';
import { InboxNextGenStrip } from '@/components/views/NextGenCommandHub';
import { API_URL, apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { parseSlashCommand } from '@tazko/shared';
import { useEffect, useState } from 'react';

interface ConversationListItem {
  id: string;
  primaryChannel: string;
  status: string;
  priority: string;
  aiFirewallLocked: boolean;
  unreadCount: number;
  assignedAgentId: string | null;
  lastMessagePreview: string | null;
  lastMessageAt: string;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    isProvisional: boolean;
    khataBalance: string;
    savedAddress: string | null;
    identities: Array<{ provider: string; externalUserId: string }>;
  };
  assignedAgent: { id: string; name: string } | null;
}

interface MessageItem {
  id: string;
  provider: string;
  direction: 'INBOUND' | 'OUTBOUND' | 'NOTE';
  contentType: string;
  body: string;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  transcript: string | null;
  deliveryStatus: string;
  createdAt: string;
}

export function InboxView({ workspace }: { workspace: WorkspaceSummary }) {
  const { selectedConversationId, setSelectedConversationId, language, showToast, setActiveView } = useUiStore();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [composerMode, setComposerMode] = useState<'OUTBOUND' | 'NOTE'>('OUTBOUND');
  const [sending, setSending] = useState(false);
  const [toneWarning, setToneWarning] = useState<{ reason?: string; suggestedRewrite?: string } | null>(null);
  const [translations, setTranslations] = useState<Record<string, { text: string; model?: string; mode?: string }>>({});
  const [uploading, setUploading] = useState(false);
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [lastDraftMeta, setLastDraftMeta] = useState<{ mode: string; provider: string; model?: string; latencyMs?: number } | null>(null);
  const [extractedPreview, setExtractedPreview] = useState<{
    matchedItems: Array<{ rateListItemId: string; name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>;
    unmatchedSegments: string[];
    subtotal: string;
  } | null>(null);

  const { data: aiHealth } = useQuery({
    queryKey: ['ai-health', workspace.id],
    queryFn: () =>
      apiFetch<AiHealthSnapshot>(`/api/v1/workspaces/${workspace.id}/ai/health`, { workspaceId: workspace.id }),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const { data: listData } = useQuery({
    queryKey: ['conversations', workspace.id, search, statusFilter, unreadOnly],
    queryFn: () =>
      apiFetch<{ conversations: ConversationListItem[] }>(
        `/api/v1/workspaces/${workspace.id}/conversations?search=${encodeURIComponent(search)}&status=${statusFilter}&unreadOnly=${unreadOnly}`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: teamData } = useQuery({
    queryKey: ['team', workspace.id],
    queryFn: () =>
      apiFetch<{ members: Array<{ id: string; name: string }> }>(`/api/v1/workspaces/${workspace.id}/team`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: savedRepliesData } = useQuery({
    queryKey: ['saved-replies', workspace.id],
    queryFn: () =>
      apiFetch<{ savedReplies: Array<{ id: string; shortcut: string; title: string; body: string }> }>(
        `/api/v1/workspaces/${workspace.id}/saved-replies`,
        { workspaceId: workspace.id },
      ),
  });

  const conversations = listData?.conversations ?? [];

  useEffect(() => {
    if (!selectedConversationId && conversations[0]) {
      setSelectedConversationId(conversations[0].id);
    }
  }, [conversations, selectedConversationId, setSelectedConversationId]);

  const { data: detailData } = useQuery({
    queryKey: ['conversation', workspace.id, selectedConversationId],
    enabled: Boolean(selectedConversationId),
    queryFn: () =>
      apiFetch<{
        conversation: ConversationListItem & { messages: MessageItem[] };
        executionHistory?: Array<{
          actionId: string;
          channel: string;
          status: string;
          deliveryStatus: string | null;
          executionMode: string;
          externallyDelivered: boolean;
          body: string;
          version: number;
          errorMessage: string | null;
          executedAt: string;
        }>;
      }>(
        `/api/v1/workspaces/${workspace.id}/conversations/${selectedConversationId}`,
        { workspaceId: workspace.id },
      ),
  });

  const activeConv = detailData?.conversation;
  const executionHistory = detailData?.executionHistory ?? [];
  const slashParsed = parseSlashCommand(
    composerText,
    conversations.map((c) => c.customer.name),
  );

  async function handleSend() {
    if (!activeConv || !composerText.trim()) return;
    setSending(true);
    try {
      if (composerText.trim().startsWith('/')) {
        await apiFetch(`/api/v1/workspaces/${workspace.id}/slash-command`, {
          method: 'POST',
          workspaceId: workspace.id,
          body: { input: composerText.trim(), currentConversationId: activeConv.id, dryRun: false },
        });
        showToast('Slash command executed!');
      } else {
        const res = await apiFetch<{ dispatchedExternally: boolean; dispatchMode?: string; providerError?: string }>(
          `/api/v1/workspaces/${workspace.id}/conversations/${activeConv.id}/messages`,
          {
            method: 'POST',
            workspaceId: workspace.id,
            body: { body: composerText.trim(), direction: composerMode },
          },
        );
        if (composerMode === 'NOTE') {
          showToast('Internal team note saved (never sent externally)');
        } else if (res.dispatchedExternally) {
          showToast(`Reply sent (${res.dispatchMode ?? 'connected'})`);
        } else {
          showToast(`Saved, delivery issue: ${res.providerError ?? 'check channel credentials'}`);
        }
      }
      setComposerText('');
      setToneWarning(null);
      void qc.invalidateQueries({ queryKey: ['conversation', workspace.id, activeConv.id] });
      void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  }

  async function handleFileUpload(file: File) {
    if (!activeConv) return;
    setUploading(true);
    const isAudio = file.type.startsWith('audio/');
    const isImage = file.type.startsWith('image/');
    setUploadStatusMsg(
      workspace.mode === 'DUKAN'
        ? isAudio
          ? '🎙️ Listening to voice note...'
          : isImage
            ? '🧾 Reading your bill...'
            : '📎 Uploading file...'
        : isAudio
          ? 'Transcribing voice note...'
          : isImage
            ? 'Running Vision OCR...'
            : 'Uploading attachment...',
    );
    try {
      const form = new FormData();
      form.append('file', file);
      const token = window.localStorage.getItem('tazko_token');
      const endpoint = isAudio
        ? `${API_URL}/api/v1/workspaces/${workspace.id}/ai/transcribe?conversationId=${activeConv.id}`
        : isImage
          ? `${API_URL}/api/v1/workspaces/${workspace.id}/ai/analyze-image?purpose=receipt&conversationId=${activeConv.id}`
          : `${API_URL}/api/v1/workspaces/${workspace.id}/storage/upload/media`;

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-workspace-id': workspace.id,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: form,
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.message ?? 'Upload failed');

      const uploadUrl = json.upload?.url as string | undefined;
      const bodyText = isAudio
        ? json.transcription?.transcript || `[Voice Note uploaded: ${file.name}]`
        : isImage
          ? json.analysis?.extractedText || `[Image uploaded: ${file.name}]`
          : `[Attachment: ${file.name}]`;

      await apiFetch(`/api/v1/workspaces/${workspace.id}/conversations/${activeConv.id}/messages`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          body: bodyText,
          direction: composerMode,
          contentType: isAudio ? 'VOICE' : isImage ? 'IMAGE' : 'DOCUMENT',
          mediaUrl: uploadUrl,
          mediaMimeType: file.type,
        },
      });
      if (json.orderSuggestion?.matchedItems?.length) {
        setExtractedPreview(json.orderSuggestion);
      }
      showToast(
        json.warning
          ? `Uploaded (${json.warning})`
          : workspace.mode === 'DUKAN' && json.orderSuggestion?.matchedItems?.length
            ? 'Please review extracted items on the right!'
            : `Uploaded ${file.name} (${json.model ? `via ${json.model}` : 'stored'})!`,
      );
      void qc.invalidateQueries({ queryKey: ['conversation', workspace.id, activeConv.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
      setUploadStatusMsg(null);
    }
  }

  async function retryMessage(messageId: string) {
    if (!activeConv) return;
    try {
      const res = await apiFetch<{ success: boolean; error?: string }>(
        `/api/v1/workspaces/${workspace.id}/conversations/${activeConv.id}/messages/${messageId}/retry`,
        { method: 'POST', workspaceId: workspace.id },
      );
      showToast(res.success ? 'Retry sent!' : `Retry failed: ${res.error ?? 'provider error'}`);
      void qc.invalidateQueries({ queryKey: ['conversation', workspace.id, activeConv.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Retry failed');
    }
  }

  async function patchConversation(patch: Record<string, unknown>, msg: string) {
    if (!activeConv) return;
    await apiFetch(`/api/v1/workspaces/${workspace.id}/conversations/${activeConv.id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: patch,
    });
    showToast(msg);
    void qc.invalidateQueries({ queryKey: ['conversation', workspace.id, activeConv.id] });
    void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
  }

  async function handleAiDraft() {
    if (!activeConv || drafting) return;
    setDrafting(true);
    try {
      const res = await apiFetch<{ draft: string; mode: string; provider: string; model?: string; latencyMs?: number; ragCitations?: Array<{ title: string }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/conversations/${activeConv.id}/draft`,
        { method: 'POST', workspaceId: workspace.id, body: { lang: language } },
      );
      setComposerMode('OUTBOUND');
      setComposerText(res.draft);
      setLastDraftMeta({ mode: res.mode, provider: res.provider, model: res.model, latencyMs: res.latencyMs });
      const cite = res.ragCitations?.length ? ` (cited KB: ${res.ragCitations.map((c) => c.title).join(', ')})` : '';
      showToast(res.mode === 'live' ? `Real AI Draft via ${res.model ?? res.provider}${cite}` : `Draft ready (deterministic fallback)${cite}`);
      void qc.invalidateQueries({ queryKey: ['ai-usage', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI Draft blocked');
    } finally {
      setDrafting(false);
    }
  }

  async function handleSaveCustomer() {
    if (!activeConv) return;
    await apiFetch(`/api/v1/workspaces/${workspace.id}/customers/${activeConv.customer.id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { isProvisional: false },
    });
    showToast(`Saved ${activeConv.customer.name} as a verified customer!`);
    void qc.invalidateQueries({ queryKey: ['conversation', workspace.id, activeConv.id] });
  }

  async function handleTranslate(msgId: string) {
    try {
      const res = await apiFetch<{ translatedText: string; model?: string; mode?: string }>(
        `/api/v1/workspaces/${workspace.id}/ai/messages/${msgId}/translate`,
        { method: 'POST', workspaceId: workspace.id, body: { targetLang: language } },
      );
      setTranslations((prev) => ({ ...prev, [msgId]: { text: res.translatedText, model: res.model, mode: res.mode } }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Translation blocked');
    }
  }

  async function handleExtractOrderFromLatest() {
    if (!activeConv) return;
    const latestInbound = [...activeConv.messages].reverse().find((m) => m.direction === 'INBOUND');
    if (!latestInbound) return showToast('No inbound customer message to extract');
    try {
      const res = await apiFetch<{
        extracted: {
          matchedItems: Array<{ rateListItemId: string; name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>;
          unmatchedSegments: string[];
          subtotal: string;
        };
      }>(`/api/v1/workspaces/${workspace.id}/ai/extract-order`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { text: latestInbound.transcript ?? latestInbound.body, conversationId: activeConv.id },
      });
      setExtractedPreview(res.extracted);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Order extraction failed');
    }
  }

  async function confirmExtractedOrder() {
    if (!activeConv || !extractedPreview || extractedPreview.matchedItems.length === 0) return;
    await apiFetch(`/api/v1/workspaces/${workspace.id}/orders`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: {
        customerId: activeConv.customer.id,
        sourceConversationId: activeConv.id,
        sourceChannel: activeConv.primaryChannel,
        items: extractedPreview.matchedItems.map((i) => ({
          rateListItemId: i.rateListItemId,
          name: i.name,
          unit: i.unit,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
        })),
        confirmImmediately: true,
      },
    });
    setExtractedPreview(null);
    showToast('Order created & confirmed in PostgreSQL! Opening Orders...');
    setActiveView('orders');
  }

  async function simulateInboundMessage() {
    try {
      await apiFetch(`/api/v1/webhooks/whatsapp/${workspace.id}`, {
        method: 'POST',
        body: {
          entry: [
            {
              changes: [
                {
                  value: {
                    contacts: [{ wa_id: '923000000333', profile: { name: 'Bilal Demo Customer' } }],
                    messages: [
                      {
                        id: `wa_demo_${Date.now()}`,
                        from: '923000000333',
                        timestamp: String(Math.floor(Date.now() / 1000)),
                        type: 'text',
                        text: { body: 'Salam bhai, 2 kilo aata, 1 kilo chawal aur 1 litre oil bhej dein.' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      });
      showToast('Inbound WhatsApp sandbox webhook ingested into PostgreSQL!');
      void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Enable WhatsApp Sandbox in Channels first');
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[560px] lg:h-[calc(100vh-112px)]">
      {/* Left: Conversation List */}
      <div className="lg:col-span-3 tazko-card flex flex-col overflow-hidden">
        <div className="p-3 border-b space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">Unified Inbox</h2>
            <button type="button" onClick={simulateInboundMessage} className="text-[11px] font-bold px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100">
              + Test Inbound
            </button>
          </div>
          <input className="w-full px-3 py-1.5 text-xs tazko-input" placeholder="Search contacts or messages..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="flex gap-1 text-[11px]">
            {['ALL', 'OPEN', 'SNOOZED', 'RESOLVED'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`px-2 py-0.5 rounded font-bold ${statusFilter === s ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}
              >
                {s}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setUnreadOnly((u) => !u)}
              className={`px-2 py-0.5 rounded font-bold ${unreadOnly ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              Unread
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {conversations.length === 0 && (
            <div className="p-4 text-xs text-center" style={{ color: 'var(--text-muted)' }}>
              No conversations matching filter.
            </div>
          )}
          {conversations.map((c) => {
            const active = c.id === selectedConversationId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedConversationId(c.id)}
                className="w-full text-left p-3 transition"
                style={{ background: active ? 'var(--bg-active)' : 'transparent' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs truncate">{c.customer.name}</span>
                  {c.unreadCount > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">{c.unreadCount}</span>}
                </div>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">{c.primaryChannel}</span>
                  {c.aiFirewallLocked && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">🔒 AI Off</span>}
                </div>
                <div className="text-xs truncate mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {c.lastMessagePreview ?? 'No messages'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Center: Thread */}
      <div className="lg:col-span-6 tazko-card flex flex-col overflow-hidden">
        {!activeConv ? (
          <div className="flex-1 flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>
            Select a conversation to view its unified timeline
          </div>
        ) : (
          <>
            <div className="p-3 border-b flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <div className="font-bold text-sm flex items-center gap-2">
                  <span>{activeConv.customer.name}</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">{activeConv.primaryChannel}</span>
                </div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {activeConv.customer.phone ?? 'No phone'} • Khata: {workspace.currency} {activeConv.customer.khataBalance}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  className="px-2 py-1 text-[11px] font-semibold tazko-input"
                  value={activeConv.assignedAgentId ?? ''}
                  onChange={(e) => patchConversation({ assignedAgentId: e.target.value || null }, 'Agent assignment updated')}
                >
                  <option value="">Unassigned</option>
                  {(teamData?.members ?? []).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
                <select
                  className="px-2 py-1 text-[11px] font-semibold tazko-input"
                  value={activeConv.status}
                  onChange={(e) => patchConversation({ status: e.target.value }, `Status set to ${e.target.value}`)}
                >
                  {['OPEN', 'PENDING', 'SNOOZED', 'RESOLVED'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    patchConversation(
                      { aiFirewallLocked: !activeConv.aiFirewallLocked },
                      !activeConv.aiFirewallLocked ? '🔒 AI Firewall LOCKED' : '🛡️ AI Firewall unlocked',
                    )
                  }
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${
                    activeConv.aiFirewallLocked ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {activeConv.aiFirewallLocked ? '🔒 AI Paused' : '🛡️ AI On'}
                </button>
                <button type="button" onClick={handleExtractOrderFromLatest} className="px-2 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  🧾 Extract Order
                </button>
              </div>
            </div>

            {activeConv.customer.isProvisional && (
              <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-900">🆕 Provisional Contact — Save {activeConv.customer.name}?</span>
                <button type="button" onClick={handleSaveCustomer} className="px-2.5 py-1 rounded-lg font-bold bg-emerald-600 text-white">
                  ✓ Save Customer
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3" style={{ background: 'var(--bg-subtle)' }}>
              {activeConv.messages.map((m) => {
                const isNote = m.direction === 'NOTE';
                const isOut = m.direction === 'OUTBOUND';
                return (
                  <div key={m.id} className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}>
                    <div
                      className="max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs border"
                      style={
                        isNote
                          ? { background: 'var(--note-bg)', borderColor: 'var(--note-border)', color: 'var(--note-text)' }
                          : isOut
                            ? { background: 'var(--bubble-out)', borderColor: 'transparent', color: 'var(--bubble-out-text)' }
                            : { background: 'var(--bubble-in)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }
                      }
                    >
                      <div className="text-[10px] font-bold opacity-75 mb-1">
                        {isNote ? '🔒 INTERNAL TEAM NOTE (Never sent externally)' : `via ${m.provider} • ${m.contentType}`}
                      </div>
                      <div className="whitespace-pre-wrap">{m.body}</div>
                      {m.mediaUrl && (
                        <div className="mt-1.5 text-[11px] space-y-1">
                          {(m.mediaMimeType?.startsWith('audio/') || m.contentType === 'VOICE') ? (
                            <audio controls preload="none" src={m.mediaUrl.startsWith('http') ? m.mediaUrl : `${API_URL}${m.mediaUrl}`} className="w-full max-w-[260px] h-8" />
                          ) : (
                            <div className="underline">📎 Stored Attachment ({m.mediaMimeType ?? m.contentType})</div>
                          )}
                        </div>
                      )}
                      {translations[m.id] && (
                        <div className="mt-1.5 pt-1.5 border-t border-black/10 text-xs font-medium text-indigo-700">
                          <div>🌐 {translations[m.id]!.text}</div>
                          {translations[m.id]!.model && (
                            <div className="text-[10px] opacity-70 font-mono mt-0.5">
                              {translations[m.id]!.mode === 'live' ? `Real AI (${translations[m.id]!.model})` : 'Fallback'}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="flex gap-3 mt-1.5">
                        {!isOut && !isNote && (
                          <button type="button" onClick={() => handleTranslate(m.id)} className="text-[11px] font-semibold underline opacity-75 hover:opacity-100">
                            🌐 Translate
                          </button>
                        )}
                        {isOut && m.deliveryStatus === 'FAILED' && (
                          <button type="button" onClick={() => retryMessage(m.id)} className="text-[11px] font-bold underline text-amber-200">
                            ↻ Retry Send
                          </button>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] mt-0.5 px-1" style={{ color: 'var(--text-muted)' }}>
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {m.deliveryStatus}
                    </span>
                  </div>
                );
              })}

              {/* Durable Execution History Projection (SANDBOX_SIMULATED, FAILED, and Unsent Drafts) */}
              {executionHistory
                .filter((ex) => ex.executionMode !== 'LIVE')
                .map((ex) => (
                  <div key={ex.actionId} className="flex flex-col items-end">
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs border ${
                        ex.executionMode === 'SANDBOX_SIMULATED'
                          ? 'bg-amber-50 border-amber-300 text-amber-950'
                          : ex.executionMode === 'FAILED'
                            ? 'bg-rose-50 border-rose-300 text-rose-950'
                            : 'bg-indigo-50 border-indigo-200 text-indigo-950'
                      }`}
                    >
                      <div className="text-[10px] font-bold opacity-85 mb-1">
                        {ex.executionMode === 'SANDBOX_SIMULATED'
                          ? `🧪 ${ex.channel} • SANDBOX SIMULATED (Test mode only — NOT sent externally)`
                          : ex.executionMode === 'FAILED'
                            ? `⚠️ ${ex.channel} • FAILED (${ex.errorMessage ?? 'Delivery failed'})`
                            : `📝 ${ex.channel} • UNSENT DRAFT (v${ex.version})`}
                      </div>
                      <div className="whitespace-pre-wrap">{ex.body}</div>
                    </div>
                    <span className="text-[10px] mt-0.5 px-1" style={{ color: 'var(--text-muted)' }}>
                      {new Date(ex.executedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {ex.status}
                    </span>
                  </div>
                ))}
            </div>

            {/* Chat-to-Ledger Negotiation Sync & Cross-Language Voice Bridge */}
            <InboxNextGenStrip workspaceId={workspace.id} conversationId={activeConv.id} />

            {/* Composer */}
            <div className="p-3 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
              {slashParsed.kind !== 'plain' && (
                <div className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                  ⚡ Smart Route Preview: <strong>{slashParsed.rawCommand}</strong>
                  {slashParsed.channel ? ` → ${slashParsed.channel}` : ''}
                  {slashParsed.targetQuery ? ` → Contact "${slashParsed.targetQuery}"` : ''}
                </div>
              )}

              {toneWarning?.suggestedRewrite && (
                <div className="px-3 py-2 rounded-lg text-xs bg-amber-50 text-amber-900 border border-amber-200 flex items-center justify-between gap-2">
                  <span>✨ AI Whisper: {toneWarning.reason}</span>
                  <button type="button" onClick={() => { setComposerText(toneWarning.suggestedRewrite!); setToneWarning(null); }} className="px-2 py-1 rounded bg-amber-600 text-white font-bold shrink-0">
                    Apply Rewrite
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1 items-center">
                  <button type="button" onClick={() => setComposerMode('OUTBOUND')} className={`px-2.5 py-1 rounded-lg text-xs font-bold ${composerMode === 'OUTBOUND' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                    Reply
                  </button>
                  <button type="button" onClick={() => setComposerMode('NOTE')} className={`px-2.5 py-1 rounded-lg text-xs font-bold ${composerMode === 'NOTE' ? 'bg-amber-400 text-amber-950' : 'bg-slate-100 text-slate-700'}`}>
                    🔒 Note
                  </button>
                  <label className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-700 cursor-pointer hover:bg-slate-200 whitespace-nowrap">
                    {uploading ? (uploadStatusMsg ?? 'Processing...') : '📎 Audio / Image / File'}
                    <input
                      type="file"
                      className="hidden"
                      accept="audio/*,image/*,.pdf,.txt,.csv"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFileUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <div className="flex gap-1.5 items-center">
                  {(savedRepliesData?.savedReplies ?? []).length > 0 && (
                    <select
                      className="px-2 py-1 text-xs tazko-input"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) setComposerText(e.target.value);
                        e.target.value = '';
                      }}
                    >
                      <option value="">Saved Replies...</option>
                      {(savedRepliesData?.savedReplies ?? []).map((r) => (
                        <option key={r.id} value={r.body}>/{r.shortcut} — {r.title}</option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={drafting || activeConv.aiFirewallLocked || !workspace.aiEnabled}
                    onClick={handleAiDraft}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    {drafting ? 'Drafting...' : '✨ AI Draft'}
                  </button>
                </div>
              </div>
              {lastDraftMeta && (
                <div className="text-[10px] flex items-center justify-between px-2 py-1 rounded-lg bg-indigo-50/70 text-indigo-900">
                  <span>
                    Last Draft: <strong>{lastDraftMeta.mode === 'live' ? `Real AI (${lastDraftMeta.provider}/${lastDraftMeta.model})` : 'Deterministic Fallback'}</strong>
                  </span>
                  {lastDraftMeta.latencyMs != null && <span className="font-mono">{lastDraftMeta.latencyMs}ms</span>}
                </div>
              )}

              <div className="flex gap-2">
                <textarea
                  rows={2}
                  className="flex-1 px-3 py-2 text-sm tazko-input resize-none"
                  placeholder={composerMode === 'NOTE' ? 'Write private internal team note...' : 'Reply or /whatsapp Name msg, /tg Name msg, /note ...'}
                  value={composerText}
                  onChange={async (e) => {
                    const val = e.target.value;
                    setComposerText(val);
                    if (composerMode === 'OUTBOUND' && /\b(no refund|wait karo|paise do)\b/i.test(val)) {
                      const guard = await apiFetch<{ flagged: boolean; reason?: string; suggestedRewrite?: string }>(
                        `/api/v1/workspaces/${workspace.id}/ai/tone-guard`,
                        { method: 'POST', workspaceId: workspace.id, body: { draft: val } },
                      );
                      setToneWarning(guard.flagged ? guard : null);
                    } else {
                      setToneWarning(null);
                    }
                  }}
                />
                <button type="button" disabled={sending || !composerText.trim()} onClick={handleSend} className="px-4 rounded-xl font-bold text-sm text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50">
                  Send
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right: Customer Memory & Deterministic Order Card */}
      <div className="lg:col-span-3 tazko-card p-4 overflow-y-auto space-y-4">
        <h3 className="font-bold text-sm">Customer & AI Co-Pilot</h3>
        {!activeConv ? (
          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Select a chat to inspect customer memory.</div>
        ) : (
          <>
            <div className="p-3 rounded-xl border space-y-1 text-xs" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
              <div className="font-bold text-sm">{activeConv.customer.name}</div>
              <div>Phone: {activeConv.customer.phone ?? '—'}</div>
              <div>Address: {activeConv.customer.savedAddress ?? 'Not saved yet'}</div>
              <div className="font-bold text-rose-600">Udhaar Khata: {workspace.currency} {activeConv.customer.khataBalance}</div>
            </div>

            {activeConv.aiFirewallLocked && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                🔒 <strong>AI Firewall Active:</strong> Server blocks drafts, summaries, translations, transcription & OCR for this chat.
              </div>
            )}

            {/* Compact Inbox AI Capability Status */}
            {aiHealth && !activeConv.aiFirewallLocked && (
              <div className="p-3 rounded-xl border space-y-1.5 text-[11px]" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
                <div className="font-bold flex items-center justify-between">
                  <span>{workspace.mode === 'DUKAN' ? '🤖 Shop AI Helper' : '🤖 Inbox AI Capabilities'}</span>
                  <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {workspace.mode === 'DUKAN'
                      ? aiHealth.overallStatus === 'AI_ACTIVE' || aiHealth.overallStatus === 'AI_PARTIALLY_ACTIVE'
                        ? 'AI Ready'
                        : 'AI Temporarily Unavailable'
                      : aiHealth.providerDisplayName}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {aiHealth.capabilities
                    .filter((c) => c.capability !== 'embeddings')
                    .map((c) => (
                      <span
                        key={c.capability}
                        className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${
                          c.status === 'PASSED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : c.status === 'FAILED'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {c.capability === 'text' ? 'Draft' : c.capability === 'structuredJson' ? 'Extract' : c.capability === 'translation' ? 'Translate' : c.capability === 'vision' ? 'OCR' : 'Voice'}{' '}
                        {c.status === 'PASSED' ? '✓' : c.status === 'FAILED' ? '✕' : '•'}
                      </span>
                    ))}
                </div>
              </div>
            )}

            {extractedPreview && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2 text-xs">
                <div className="font-bold text-emerald-900">🧾 Deterministic Rate-List Bill</div>
                {extractedPreview.matchedItems.map((i, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>{i.quantity} {i.unit} {i.name}</span>
                    <span className="font-bold">Rs. {i.lineTotal}</span>
                  </div>
                ))}
                {extractedPreview.unmatchedSegments.length > 0 && (
                  <div className="text-amber-800 bg-amber-100 p-2 rounded">Unmatched: {extractedPreview.unmatchedSegments.join(', ')}</div>
                )}
                <div className="pt-1 border-t border-emerald-200 flex justify-between font-extrabold text-emerald-900">
                  <span>Subtotal</span>
                  <span>Rs. {extractedPreview.subtotal}</span>
                </div>
                <button type="button" onClick={confirmExtractedOrder} disabled={extractedPreview.matchedItems.length === 0} className="w-full py-2 rounded-lg font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50">
                  ✓ Confirm Order in DB
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
