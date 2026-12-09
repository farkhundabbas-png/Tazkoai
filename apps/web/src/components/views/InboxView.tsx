'use client';

import { apiFetch } from '@/lib/api';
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
  transcript: string | null;
  deliveryStatus: string;
  createdAt: string;
}

export function InboxView({ workspace }: { workspace: WorkspaceSummary }) {
  const { selectedConversationId, setSelectedConversationId, language, showToast, setActiveView } = useUiStore();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [composerText, setComposerText] = useState('');
  const [composerMode, setComposerMode] = useState<'OUTBOUND' | 'NOTE'>('OUTBOUND');
  const [sending, setSending] = useState(false);
  const [toneWarning, setToneWarning] = useState<{ reason?: string; suggestedRewrite?: string } | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [extractedPreview, setExtractedPreview] = useState<{
    matchedItems: Array<{ rateListItemId: string; name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>;
    unmatchedSegments: string[];
    subtotal: string;
  } | null>(null);

  const { data: listData } = useQuery({
    queryKey: ['conversations', workspace.id, search],
    queryFn: () =>
      apiFetch<{ conversations: ConversationListItem[] }>(
        `/api/v1/workspaces/${workspace.id}/conversations?search=${encodeURIComponent(search)}`,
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
      apiFetch<{ conversation: ConversationListItem & { messages: MessageItem[] } }>(
        `/api/v1/workspaces/${workspace.id}/conversations/${selectedConversationId}`,
        { workspaceId: workspace.id },
      ),
  });

  const activeConv = detailData?.conversation;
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

  async function handleAiDraft() {
    if (!activeConv) return;
    try {
      const res = await apiFetch<{ draft: string; mode: string; warning?: string }>(
        `/api/v1/workspaces/${workspace.id}/ai/conversations/${activeConv.id}/draft`,
        { method: 'POST', workspaceId: workspace.id, body: { lang: language } },
      );
      setComposerMode('OUTBOUND');
      setComposerText(res.draft);
      showToast(res.mode === 'live' ? 'AI Draft ready for review' : 'Draft ready (deterministic fallback — configure AI key for live LLM)');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI Draft blocked');
    }
  }

  async function handleToggleFirewall() {
    if (!activeConv) return;
    const next = !activeConv.aiFirewallLocked;
    await apiFetch(`/api/v1/workspaces/${workspace.id}/conversations/${activeConv.id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { aiFirewallLocked: next },
    });
    showToast(next ? '🔒 AI Firewall LOCKED — all AI processing blocked for this chat' : '🛡️ AI Firewall unlocked');
    void qc.invalidateQueries({ queryKey: ['conversation', workspace.id, activeConv.id] });
    void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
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
      const res = await apiFetch<{ translatedText: string }>(
        `/api/v1/workspaces/${workspace.id}/ai/messages/${msgId}/translate`,
        { method: 'POST', workspaceId: workspace.id, body: { targetLang: language } },
      );
      setTranslations((prev) => ({ ...prev, [msgId]: res.translatedText }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Translation blocked');
    }
  }

  async function handleExtractOrderFromLatest() {
    if (!activeConv) return;
    const latestInbound = [...activeConv.messages].reverse().find((m) => m.direction === 'INBOUND');
    if (!latestInbound) {
      showToast('No inbound customer message to extract');
      return;
    }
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
    try {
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
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create order');
    }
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
      showToast(err instanceof Error ? err.message : 'Webhook test failed (enable WhatsApp Sandbox in Channels)');
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-112px)]">
      {/* Left: Conversation List */}
      <div className="lg:col-span-3 tazko-card flex flex-col overflow-hidden">
        <div className="p-3 border-b space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">Unified Inbox</h2>
            <button
              type="button"
              onClick={simulateInboundMessage}
              className="text-[11px] font-bold px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
            >
              + Test Inbound
            </button>
          </div>
          <input
            className="w-full px-3 py-1.5 text-xs tazko-input"
            placeholder="Search contacts or messages..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {conversations.length === 0 && (
            <div className="p-4 text-xs text-center" style={{ color: 'var(--text-muted)' }}>
              No conversations yet. Click &quot;+ Test Inbound&quot; to receive a real webhook message.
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
                  {c.unreadCount > 0 && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">
                      {c.unreadCount}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                    {c.primaryChannel}
                  </span>
                  {c.aiFirewallLocked && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">🔒 AI Off</span>
                  )}
                </div>
                <div className="text-xs truncate mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {c.lastMessagePreview ?? 'No messages'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Center: Active Conversation Thread */}
      <div className="lg:col-span-6 tazko-card flex flex-col overflow-hidden">
        {!activeConv ? (
          <div className="flex-1 flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>
            Select a conversation to view its unified timeline
          </div>
        ) : (
          <>
            <div
              className="p-3.5 border-b flex flex-wrap items-center justify-between gap-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="font-bold text-sm flex items-center gap-2">
                  <span>{activeConv.customer.name}</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                    {activeConv.primaryChannel}
                  </span>
                </div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {activeConv.customer.phone ?? 'No phone'} • Khata: {workspace.currency} {activeConv.customer.khataBalance}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleFirewall}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                    activeConv.aiFirewallLocked
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {activeConv.aiFirewallLocked ? '🔒 AI Paused' : '🛡️ AI On'}
                </button>
                <button
                  type="button"
                  onClick={handleExtractOrderFromLatest}
                  className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200"
                >
                  🧾 Extract Order
                </button>
              </div>
            </div>

            {activeConv.customer.isProvisional && (
              <div className="px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-900">
                  🆕 Provisional New Contact — Save {activeConv.customer.name} to your verified customer list?
                </span>
                <button
                  type="button"
                  onClick={handleSaveCustomer}
                  className="px-2.5 py-1 rounded-lg font-bold bg-emerald-600 text-white"
                >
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
                      {m.transcript && m.transcript !== m.body && (
                        <div className="mt-1.5 pt-1.5 border-t border-black/10 text-xs opacity-90">
                          🎙️ Transcript: {m.transcript}
                        </div>
                      )}
                      {translations[m.id] && (
                        <div className="mt-1.5 pt-1.5 border-t border-black/10 text-xs font-medium text-indigo-700">
                          🌐 {translations[m.id]}
                        </div>
                      )}
                      {!isOut && !isNote && (
                        <button
                          type="button"
                          onClick={() => handleTranslate(m.id)}
                          className="mt-1.5 text-[11px] font-semibold underline opacity-75 hover:opacity-100"
                        >
                          🌐 Translate
                        </button>
                      )}
                    </div>
                    <span className="text-[10px] mt-0.5 px-1" style={{ color: 'var(--text-muted)' }}>
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {m.deliveryStatus}
                    </span>
                  </div>
                );
              })}
            </div>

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
                  <button
                    type="button"
                    onClick={() => {
                      setComposerText(toneWarning.suggestedRewrite!);
                      setToneWarning(null);
                    }}
                    className="px-2 py-1 rounded bg-amber-600 text-white font-bold shrink-0"
                  >
                    Apply Calm Rewrite
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setComposerMode('OUTBOUND')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                      composerMode === 'OUTBOUND' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    Reply
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode('NOTE')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                      composerMode === 'NOTE' ? 'bg-amber-400 text-amber-950' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    🔒 Team Note
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleAiDraft}
                  className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                >
                  ✨ AI Draft
                </button>
              </div>

              <div className="flex gap-2">
                <textarea
                  rows={2}
                  className="flex-1 px-3 py-2 text-sm tazko-input resize-none"
                  placeholder={
                    composerMode === 'NOTE'
                      ? 'Write private internal team note (never sent to customer)...'
                      : 'Reply or use /whatsapp Name msg, /tg Name msg, /note ...'
                  }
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
                <button
                  type="button"
                  disabled={sending || !composerText.trim()}
                  onClick={handleSend}
                  className="px-4 rounded-xl font-bold text-sm text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
                >
                  Send
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right: Customer Memory & Deterministic Extracted Order Panel */}
      <div className="lg:col-span-3 tazko-card p-4 overflow-y-auto space-y-4">
        <h3 className="font-bold text-sm">Customer & AI Co-Pilot</h3>
        {!activeConv ? (
          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Select a chat to inspect customer memory & orders.
          </div>
        ) : (
          <>
            <div className="p-3 rounded-xl border space-y-1 text-xs" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
              <div className="font-bold text-sm">{activeConv.customer.name}</div>
              <div>Phone: {activeConv.customer.phone ?? '—'}</div>
              <div>Address: {activeConv.customer.savedAddress ?? 'Not saved yet'}</div>
              <div className="font-bold text-rose-600">
                Udhaar Khata: {workspace.currency} {activeConv.customer.khataBalance}
              </div>
            </div>

            {activeConv.aiFirewallLocked && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                🔒 <strong>AI Firewall Active:</strong> Server blocks drafts, summaries, translations, and extraction for this conversation.
              </div>
            )}

            {extractedPreview && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2 text-xs">
                <div className="font-bold text-emerald-900">🧾 Deterministic Rate-List Bill</div>
                {extractedPreview.matchedItems.map((i, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>
                      {i.quantity} {i.unit} {i.name}
                    </span>
                    <span className="font-bold">Rs. {i.lineTotal}</span>
                  </div>
                ))}
                {extractedPreview.unmatchedSegments.length > 0 && (
                  <div className="text-amber-800 bg-amber-100 p-2 rounded">
                    Unmatched items: {extractedPreview.unmatchedSegments.join(', ')}
                  </div>
                )}
                <div className="pt-1 border-t border-emerald-200 flex justify-between font-extrabold text-emerald-900">
                  <span>Subtotal</span>
                  <span>Rs. {extractedPreview.subtotal}</span>
                </div>
                <button
                  type="button"
                  onClick={confirmExtractedOrder}
                  disabled={extractedPreview.matchedItems.length === 0}
                  className="w-full py-2 rounded-lg font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50"
                >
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
