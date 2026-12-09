'use client';

import { apiFetch } from '@/lib/api';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

interface WidgetMessage {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  body: string;
  createdAt: string;
}

export default function LiveWebchatWidgetPage() {
  const params = useParams<{ workspaceId: string }>();
  const workspaceId = params.workspaceId;

  const [config, setConfig] = useState<{ workspaceName: string; accentColor: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visitorId] = useState(() =>
    typeof window !== 'undefined'
      ? window.localStorage.getItem(`tazko_visitor_${workspaceId}`) ?? `vis_${Date.now()}`
      : 'vis_demo',
  );
  const [visitorName, setVisitorName] = useState('');
  const [text, setText] = useState('');
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`tazko_visitor_${workspaceId}`, visitorId);
    }
    apiFetch<{ workspaceName: string; accentColor: string }>(`/api/v1/widget/${encodeURIComponent(workspaceId)}/config`)
      .then(setConfig)
      .catch((err) => setError(err instanceof Error ? err.message : 'Widget unavailable'));
  }, [workspaceId, visitorId]);

  useEffect(() => {
    if (!config) return;
    const load = () => {
      apiFetch<{ messages: WidgetMessage[] }>(
        `/api/v1/widget/${encodeURIComponent(workspaceId)}/thread/${encodeURIComponent(visitorId)}`,
      )
        .then((res) => setMessages(res.messages))
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [config, workspaceId, visitorId]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try {
      await apiFetch(`/api/v1/widget/${encodeURIComponent(workspaceId)}/messages`, {
        method: 'POST',
        body: { visitorId, name: visitorName || undefined, body: text.trim() },
      });
      setText('');
      const res = await apiFetch<{ messages: WidgetMessage[] }>(
        `/api/v1/widget/${encodeURIComponent(workspaceId)}/thread/${encodeURIComponent(visitorId)}`,
      );
      setMessages(res.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--bg-app)' }}>
      <div className="w-full max-w-md tazko-card overflow-hidden flex flex-col h-[560px] shadow-xl">
        <div className="p-4 text-white" style={{ background: config?.accentColor ?? '#4F46E5' }}>
          <div className="font-extrabold text-sm">{config?.workspaceName ?? 'TAZKO Live Chat'}</div>
          <div className="text-[11px] opacity-85">Live Website Support • Connected to TAZKO Inbox</div>
        </div>

        {error && <div className="p-3 bg-rose-50 text-rose-700 text-xs">{error}</div>}

        <div className="p-2.5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          <input
            className="w-full px-3 py-1.5 text-xs tazko-input"
            placeholder="Your name (optional)"
            value={visitorName}
            onChange={(e) => setVisitorName(e.target.value)}
          />
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2" style={{ background: 'var(--bg-subtle)' }}>
          {messages.length === 0 && (
            <div className="text-xs text-center py-8" style={{ color: 'var(--text-muted)' }}>
              Send a message to start chatting live!
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.direction === 'INBOUND' ? 'justify-end' : 'justify-start'}`}>
              <div
                className="max-w-[80%] px-3 py-2 rounded-2xl text-xs"
                style={
                  m.direction === 'INBOUND'
                    ? { background: config?.accentColor ?? '#4F46E5', color: '#fff' }
                    : { background: '#fff', color: '#0F172A', border: '1px solid #E6EAF2' }
                }
              >
                {m.body}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={send} className="p-3 border-t flex gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <input
            className="flex-1 px-3 py-2 text-xs tazko-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type your message..."
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-50"
            style={{ background: config?.accentColor ?? '#4F46E5' }}
          >
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
