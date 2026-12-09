'use client';

import { API_URL, apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

// ============================================================================
// 1. AI Brain — Rules, Emergency Pause, Multipart KB Upload & Hybrid RAG Search
// ============================================================================

export function BrainView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [ruleName, setRuleName] = useState('');
  const [ruleText, setRuleText] = useState('');
  const [testInput, setTestInput] = useState('Bhai 15 jackets ka wholesale discount kitna hoga?');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [kbTitle, setKbTitle] = useState('');
  const [kbUrl, setKbUrl] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [ragQuery, setRagQuery] = useState('');
  const [ragResults, setRagResults] = useState<Array<{ title: string; content: string; score: number }>>([]);

  const { data: rulesData } = useQuery({
    queryKey: ['ai-rules', workspace.id],
    queryFn: () =>
      apiFetch<{ rules: Array<{ id: string; name: string; plainTextRule: string; enabled: boolean; requiresApproval: boolean; version: number }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/rules`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: kbData } = useQuery({
    queryKey: ['kb', workspace.id],
    queryFn: () =>
      apiFetch<{ docs: Array<{ id: string; title: string; sourceType: string; sourceUrl: string | null; version: number; _count: { chunks: number } }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/knowledge`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: usageData } = useQuery({
    queryKey: ['ai-usage', workspace.id],
    queryFn: () =>
      apiFetch<{ totals: { calls: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string } }>(
        `/api/v1/workspaces/${workspace.id}/ai/usage`,
        { workspaceId: workspace.id },
      ),
  });

  async function setTrustMode(aiTrustMode: 'COPILOT' | 'AFTER_HOURS' | 'SMART_AUTOPILOT') {
    await apiFetch(`/api/v1/workspaces/${workspace.id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { aiTrustMode },
    });
    showToast(`AI Trust Mode switched to ${aiTrustMode}`);
    void qc.invalidateQueries({ queryKey: ['me'] });
  }

  async function emergencyPause() {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/rules/emergency-pause`, { method: 'POST', workspaceId: workspace.id });
    showToast('🛑 Emergency Pause activated: Trust Mode reset to COPILOT & all rules disabled');
    void qc.invalidateQueries({ queryKey: ['me'] });
    void qc.invalidateQueries({ queryKey: ['ai-rules', workspace.id] });
  }

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/rules`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: { name: ruleName, plainTextRule: ruleText, requiresApproval: true },
    });
    setRuleName('');
    setRuleText('');
    showToast('Plain-language AI rule saved (human approval required by default)');
    void qc.invalidateQueries({ queryKey: ['ai-rules', workspace.id] });
  }

  async function toggleRuleEnabled(ruleId: string, enabled: boolean) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/rules/${ruleId}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { enabled: !enabled },
    });
    void qc.invalidateQueries({ queryKey: ['ai-rules', workspace.id] });
  }

  async function runDryTest(ruleId: string) {
    try {
      const res = await apiFetch<{ execution: { outputText: string } }>(
        `/api/v1/workspaces/${workspace.id}/ai/rules/${ruleId}/test`,
        { method: 'POST', workspaceId: workspace.id, body: { sampleMessage: testInput } },
      );
      setTestResult(res.execution.outputText);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Dry-run failed');
    }
  }

  async function addKbDoc(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/knowledge`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { title: kbTitle, sourceType: kbUrl ? 'URL' : 'FAQ', sourceUrl: kbUrl || undefined, content: kbContent },
      });
      setKbTitle('');
      setKbUrl('');
      setKbContent('');
      showToast('Knowledge Base document embedded & indexed!');
      void qc.invalidateQueries({ queryKey: ['kb', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to index document');
    }
  }

  async function uploadKbFile(file: File) {
    const form = new FormData();
    form.append('file', file);
    const token = window.localStorage.getItem('tazko_token');
    const resp = await fetch(`${API_URL}/api/v1/workspaces/${workspace.id}/ai/knowledge/upload`, {
      method: 'POST',
      headers: { 'x-workspace-id': workspace.id, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      credentials: 'include',
      body: form,
    });
    const json = await resp.json();
    if (!resp.ok) return showToast(json.message ?? 'Document upload failed');
    showToast(`Parsed & embedded ${file.name}!`);
    void qc.invalidateQueries({ queryKey: ['kb', workspace.id] });
  }

  async function runRagSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!ragQuery.trim()) return;
    const res = await apiFetch<{ results: Array<{ title: string; content: string; score: number }> }>(
      `/api/v1/workspaces/${workspace.id}/ai/knowledge/search`,
      { method: 'POST', workspaceId: workspace.id, body: { query: ragQuery, topK: 4 } },
    );
    setRagResults(res.results);
  }

  async function deleteDoc(docId: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/knowledge/${docId}`, { method: 'DELETE', workspaceId: workspace.id });
    showToast('Document deleted from Knowledge Base');
    void qc.invalidateQueries({ queryKey: ['kb', workspace.id] });
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
            🧠 AI Brain — Plain-Language Automation & Hybrid RAG
          </h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Validated structured policies, PDF/DOCX/CSV/URL Knowledge Base, hybrid vector+keyword RAG, emergency pause.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {usageData && (
            <div className="text-xs font-mono px-3 py-1.5 rounded-xl tazko-card">
              Calls: <strong>{usageData.totals.calls}</strong> • Tokens: <strong>{usageData.totals.inputTokens + usageData.totals.outputTokens}</strong> • Est. Cost: <strong>${usageData.totals.estimatedCostUsd}</strong>
            </div>
          )}
          <button type="button" onClick={emergencyPause} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600 text-white hover:bg-rose-700">
            🛑 Emergency Pause
          </button>
        </div>
      </div>

      {/* 3-Level Trust Mode */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {(
          [
            ['COPILOT', '🛡️ Copilot Mode (Default)', 'AI drafts & recommends only — human approves every send.'],
            ['AFTER_HOURS', '🌙 After-Hours Mode', 'Approved automated replies after business hours; escalates urgent chats.'],
            ['SMART_AUTOPILOT', '🚀 Smart Autopilot', 'Narrowly scoped low-risk workflows; financial actions still require approval.'],
          ] as const
        ).map(([mode, title, desc]) => (
          <button
            key={mode}
            type="button"
            onClick={() => setTrustMode(mode)}
            className={`text-left p-4 rounded-2xl border transition ${
              workspace.aiTrustMode === mode ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-200 text-slate-900' : 'tazko-card'
            }`}
          >
            <div className="font-bold text-sm">{title}</div>
            <div className="text-xs mt-1 opacity-80">{desc}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Rules & Tester */}
        <div className="tazko-card p-5 space-y-4">
          <h2 className="font-bold text-sm">Plain-Language Rules & Dry-Run Tester</h2>
          <form onSubmit={createRule} className="space-y-2">
            <input className="w-full px-3 py-2 text-xs tazko-input" value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Rule name (e.g. Lahore COD Policy)" required />
            <textarea rows={2} className="w-full px-3 py-2 text-xs tazko-input" value={ruleText} onChange={(e) => setRuleText(e.target.value)} placeholder="Plain English or Roman Urdu rule..." required />
            <button type="submit" className="px-4 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white">+ Save Rule</button>
          </form>

          <div className="space-y-2">
            <input className="w-full px-3 py-1.5 text-xs tazko-input" value={testInput} onChange={(e) => setTestInput(e.target.value)} placeholder="Sample customer message for dry-run..." />
            {testResult && <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-900 text-xs">{testResult}</div>}
          </div>

          <div className="space-y-2">
            {(rulesData?.rules ?? []).map((r) => (
              <div key={r.id} className="p-3 rounded-xl border text-xs flex items-start justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <div className="font-bold flex items-center gap-1.5">
                    <span>{r.name}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">v{r.version}</span>
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>{r.plainTextRule}</div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button type="button" onClick={() => toggleRuleEnabled(r.id, r.enabled)} className={`px-2 py-1 rounded-lg font-bold ${r.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                    {r.enabled ? 'On' : 'Paused'}
                  </button>
                  <button type="button" onClick={() => runDryTest(r.id)} className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-800 font-bold">
                    Dry-Run
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Business Knowledge Base & Live RAG Search */}
        <div className="tazko-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm">📚 Business Knowledge Base (Hybrid RAG)</h2>
            <label className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white cursor-pointer">
              ⬆️ Upload PDF/DOCX/CSV
              <input
                type="file"
                className="hidden"
                accept=".pdf,.docx,.xlsx,.csv,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadKbFile(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <form onSubmit={addKbDoc} className="space-y-2">
            <input className="w-full px-3 py-2 text-xs tazko-input" value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} placeholder="Document title (e.g. Delivery & Return Policy)" required />
            <input className="w-full px-3 py-2 text-xs tazko-input" value={kbUrl} onChange={(e) => setKbUrl(e.target.value)} placeholder="Optional external source URL (DNS-SSRF protected)" />
            <textarea rows={2} className="w-full px-3 py-2 text-xs tazko-input" value={kbContent} onChange={(e) => setKbContent(e.target.value)} placeholder="Paste FAQ, catalog, or policy text..." required />
            <button type="submit" className="px-4 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white">+ Embed & Index</button>
          </form>

          {/* Live RAG Query Tester */}
          <form onSubmit={runRagSearch} className="flex gap-2">
            <input className="flex-1 px-3 py-1.5 text-xs tazko-input" value={ragQuery} onChange={(e) => setRagQuery(e.target.value)} placeholder="Test semantic + keyword retrieval..." />
            <button type="submit" className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white">Search KB</button>
          </form>
          {ragResults.length > 0 && (
            <div className="space-y-1.5">
              {ragResults.map((r, i) => (
                <div key={i} className="p-2 rounded-lg bg-indigo-50 text-indigo-950 text-xs">
                  <strong>{r.title}</strong> (score {r.score}): {r.content.slice(0, 150)}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            {(kbData?.docs ?? []).map((d) => (
              <div key={d.id} className="p-3 rounded-xl border text-xs flex items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <div className="font-bold">{d.title}</div>
                  <div style={{ color: 'var(--text-muted)' }}>{d.sourceType} • v{d.version} • {d._count.chunks} embedded chunks</div>
                </div>
                <button type="button" onClick={() => deleteDoc(d.id)} className="text-rose-600 font-bold">Delete</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Official Messaging Channels Matrix + Credential Config + Embeddable Webchat
// ============================================================================

export function ChannelsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();
  const [configuringProvider, setConfiguringProvider] = useState<string | null>(null);
  const [credToken, setCredToken] = useState('');
  const [credExtra, setCredExtra] = useState('');
  const [credSecret, setCredSecret] = useState('');
  const [credLabel, setCredLabel] = useState('');
  const [diagnostic, setDiagnostic] = useState<{
    provider: string;
    status: string;
    webhookUrl: string;
    liveProbe: { ok: boolean; mode: string; detail: string };
    lastInboundAt: string | null;
    lastOutboundAt: string | null;
    failedOutboundCount: number;
  } | null>(null);

  async function runDiagnostic(provider: string) {
    try {
      const res = await apiFetch<NonNullable<typeof diagnostic>>(
        `/api/v1/workspaces/${workspace.id}/channels/${provider}/test`,
        { method: 'POST', workspaceId: workspace.id },
      );
      setDiagnostic(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Diagnostic failed');
    }
  }

  const { data } = useQuery({
    queryKey: ['channels', workspace.id],
    queryFn: () =>
      apiFetch<{
        channels: Array<{
          provider: string;
          displayName: string;
          slashCommand: string;
          priority: string;
          setupGuide?: string;
          status: string;
          verificationState?: string;
          connectionValidated?: boolean;
          inboundVerified?: boolean;
          outboundVerified?: boolean;
          mediaVerified?: boolean;
          accountLabel: string | null;
          sandboxMode: boolean;
          liveVerified: boolean;
          capabilities: { officialApiDocsUrl: string; messagingWindowHours?: number };
        }>;
      }>(`/api/v1/workspaces/${workspace.id}/channels`, { workspaceId: workspace.id }),
  });

  async function enableSandbox(provider: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/channels/${provider}/configure`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: { sandboxMode: true, accountLabel: `${provider} Sandbox Test Mode` },
    });
    showToast(`${provider} enabled in Sandbox Mode (unverified for live delivery until official credentials provided)`);
    void qc.invalidateQueries({ queryKey: ['channels', workspace.id] });
  }

  async function saveLiveCredentials(e: React.FormEvent) {
    e.preventDefault();
    if (!configuringProvider) return;
    const credentials: Record<string, string> = {};
    if (configuringProvider === 'WHATSAPP') {
      credentials.accessToken = credToken;
      credentials.phoneNumberId = credExtra;
      if (credSecret) credentials.appSecret = credSecret;
    } else if (configuringProvider === 'TELEGRAM') {
      credentials.botToken = credToken;
      if (credSecret) credentials.webhookSecret = credSecret;
    } else if (configuringProvider === 'SMS') {
      credentials.accountSid = credToken;
      credentials.authToken = credSecret;
      credentials.fromNumber = credExtra;
    } else {
      credentials.accessToken = credToken;
      if (credExtra) credentials.pageId = credExtra;
      if (credExtra && configuringProvider === 'GMAIL') credentials.emailAddress = credExtra;
    }

    const res = await apiFetch<{ channel: { status: string; validationErrors?: string[] } }>(
      `/api/v1/workspaces/${workspace.id}/channels/${configuringProvider}/configure`,
      { method: 'POST', workspaceId: workspace.id, body: { sandboxMode: false, accountLabel: credLabel || undefined, credentials } },
    );
    showToast(`${configuringProvider} saved (status: ${res.channel.status})`);
    setConfiguringProvider(null);
    setCredToken('');
    setCredExtra('');
    setCredSecret('');
    setCredLabel('');
    void qc.invalidateQueries({ queryKey: ['channels', workspace.id] });
  }

  async function disconnect(provider: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/channels/${provider}`, { method: 'DELETE', workspaceId: workspace.id });
    showToast(`${provider} disconnected`);
    void qc.invalidateQueries({ queryKey: ['channels', workspace.id] });
  }

  const widgetUrl = typeof window !== 'undefined' ? `${window.location.origin}/widget/${workspace.id}` : `/widget/${workspace.id}`;

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>🔌 Official Messaging Connectors</h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Official APIs only. Credentials encrypted at rest (AES-256-GCM). Status honestly reflects Connected, Sandbox Mode, Not Configured, or Approval Required.
          </p>
        </div>
        <a href={widgetUrl} target="_blank" rel="noreferrer" className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white">
          💬 Open Live Webchat Widget ↗
        </a>
      </div>

      {/* Live Embed Snippet */}
      <div className="tazko-card p-4 text-xs space-y-1.5">
        <div className="font-bold">🌐 Embeddable Website Live Chat Widget (Live Now)</div>
        <code className="block p-2 rounded-lg overflow-x-auto">{`<iframe src="${widgetUrl}" style="width:380px;height:560px;border:none;border-radius:16px;" />`}</code>
      </div>

      {diagnostic && (
        <div className="tazko-card p-4 border-2 border-emerald-400 text-xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-sm">🩺 Channel Diagnostics — {diagnostic.provider} ({diagnostic.status})</span>
            <button type="button" onClick={() => setDiagnostic(null)} className="font-bold">✕ Close</button>
          </div>
          <div><strong>Probe ({diagnostic.liveProbe.mode}):</strong> {diagnostic.liveProbe.ok ? '✅' : '⚠️'} {diagnostic.liveProbe.detail}</div>
          <div><strong>Webhook URL:</strong> <code>{diagnostic.webhookUrl}</code></div>
          <div>
            <strong>Last Inbound:</strong> {diagnostic.lastInboundAt ? new Date(diagnostic.lastInboundAt).toLocaleString() : 'None yet'} •{' '}
            <strong>Last Outbound:</strong> {diagnostic.lastOutboundAt ? new Date(diagnostic.lastOutboundAt).toLocaleString() : 'None yet'} •{' '}
            <strong>Failed Sends:</strong> {diagnostic.failedOutboundCount}
          </div>
        </div>
      )}

      {configuringProvider && (
        <form onSubmit={saveLiveCredentials} className="tazko-card p-4 border-2 border-indigo-400 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">Configure Official Credentials — {configuringProvider}</h3>
            <button type="button" onClick={() => setConfiguringProvider(null)} className="text-xs font-bold">✕ Cancel</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input className="px-3 py-2 text-xs tazko-input" value={credLabel} onChange={(e) => setCredLabel(e.target.value)} placeholder="Account Label (e.g. +92 300 ...)" />
            <input type="password" className="px-3 py-2 text-xs tazko-input" value={credToken} onChange={(e) => setCredToken(e.target.value)} placeholder={configuringProvider === 'TELEGRAM' ? 'Bot Token (id:secret)' : 'Access Token / Account SID'} required />
            <input className="px-3 py-2 text-xs tazko-input" value={credExtra} onChange={(e) => setCredExtra(e.target.value)} placeholder="Phone Number ID / Page ID / From Number / Email" />
            <input type="password" className="px-3 py-2 text-xs tazko-input" value={credSecret} onChange={(e) => setCredSecret(e.target.value)} placeholder="Webhook App Secret / Auth Token (optional)" />
          </div>
          <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white">Save Encrypted Credentials</button>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {(data?.channels ?? []).map((ch) => (
          <div key={ch.provider} className="tazko-card p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">{ch.displayName}</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700">{ch.priority}</span>
              </div>
              <div className="flex items-center gap-2 mt-1.5">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${ch.status === 'CONNECTED' ? 'bg-emerald-100 text-emerald-800' : ch.status === 'SANDBOX_MODE' ? 'bg-amber-100 text-amber-900' : ch.status === 'APPROVAL_REQUIRED' ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-700'}`}>
                  {ch.status}
                </span>
                <code className="text-[11px]">{ch.slashCommand}</code>
              </div>
              <div className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>{ch.accountLabel ?? 'No live credentials configured'}</div>
              <div className="flex flex-wrap gap-1 mt-2 text-[10px]">
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                  {ch.verificationState ?? ch.status}
                </span>
                {ch.inboundVerified && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">Inbound ✓</span>}
                {ch.outboundVerified && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">Outbound ✓</span>}
                {ch.mediaVerified && <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">Media ✓</span>}
              </div>
              {ch.setupGuide && (
                <div className="text-[11px] mt-2 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                  {ch.setupGuide}
                </div>
              )}
            </div>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => runDiagnostic(ch.provider)} className="px-2.5 py-1.5 rounded-xl text-xs font-bold border" style={{ borderColor: 'var(--border-strong)' }}>
                🩺 Test
              </button>
              <button type="button" onClick={() => setConfiguringProvider(ch.provider)} className="flex-1 py-1.5 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50">
                Configure API
              </button>
              {ch.status !== 'CONNECTED' && ch.status !== 'SANDBOX_MODE' ? (
                <button type="button" onClick={() => enableSandbox(ch.provider)} className="flex-1 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white">
                  Sandbox Mode
                </button>
              ) : (
                <button type="button" onClick={() => disconnect(ch.provider)} className="flex-1 py-1.5 rounded-xl text-xs font-bold border border-rose-200 text-rose-700">
                  Disconnect
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 3. Contacts, Commitments, Team, Reports, Settings & AI, Notifications, Admin
// ============================================================================

export function ContactsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [savedAddress, setSavedAddress] = useState('');

  const { data } = useQuery({
    queryKey: ['customers', workspace.id],
    queryFn: () =>
      apiFetch<{ customers: Array<{ id: string; name: string; phone: string | null; savedAddress: string | null; isProvisional: boolean; khataBalance: string; _count: { orders: number; conversations: number } }> }>(
        `/api/v1/workspaces/${workspace.id}/customers`,
        { workspaceId: workspace.id },
      ),
  });

  async function addContact(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch(`/api/v1/workspaces/${workspace.id}/customers`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: { name, phone: phone || undefined, savedAddress: savedAddress || undefined },
    });
    setName('');
    setPhone('');
    setSavedAddress('');
    showToast('Customer added!');
    void qc.invalidateQueries({ queryKey: ['customers', workspace.id] });
  }

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <h1 className="text-xl font-extrabold">👥 Contacts & Cross-Channel Identities</h1>
      <form onSubmit={addContact} className="tazko-card p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-4"><label className="block text-xs font-semibold mb-1">Name</label><input className="w-full px-3 py-2 text-sm tazko-input" value={name} onChange={(e) => setName(e.target.value)} required /></div>
        <div className="sm:col-span-3"><label className="block text-xs font-semibold mb-1">Phone</label><input className="w-full px-3 py-2 text-sm tazko-input" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div className="sm:col-span-3"><label className="block text-xs font-semibold mb-1">Address</label><input className="w-full px-3 py-2 text-sm tazko-input" value={savedAddress} onChange={(e) => setSavedAddress(e.target.value)} /></div>
        <div className="sm:col-span-2"><button type="submit" className="w-full py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white">+ Add</button></div>
      </form>
      <div className="tazko-card overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b text-xs uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <tr><th className="p-3">Customer</th><th className="p-3">Phone / Address</th><th className="p-3">Khata</th><th className="p-3">Orders / Chats</th></tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {(data?.customers ?? []).map((c) => (
              <tr key={c.id}>
                <td className="p-3 font-bold">{c.name} {c.isProvisional && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Provisional</span>}</td>
                <td className="p-3 text-xs">{c.phone ?? '—'} • {c.savedAddress ?? 'No address'}</td>
                <td className="p-3 font-mono font-bold text-rose-600">{c.khataBalance}</td>
                <td className="p-3 text-xs">{c._count.orders} orders • {c._count.conversations} chats</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CommitmentsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['commitments', workspace.id],
    queryFn: () =>
      apiFetch<{ commitments: Array<{ id: string; owner: string; summary: string; status: string; evidenceQuote: string | null; customer: { name: string } }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/commitments`,
        { workspaceId: workspace.id },
      ),
  });

  async function setStatus(id: string, status: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/commitments/${id}`, { method: 'PATCH', workspaceId: workspace.id, body: { status } });
    showToast(`Commitment marked ${status}`);
    void qc.invalidateQueries({ queryKey: ['commitments', workspace.id] });
  }

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      <h1 className="text-xl font-extrabold">🤝 Commitment & Promise Radar</h1>
      <div className="space-y-3">
        {(data?.commitments ?? []).map((c) => (
          <div key={c.id} className="tazko-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-indigo-700">{c.owner} • {c.status} • {c.customer.name}</div>
              <div className="font-bold text-sm mt-0.5">{c.summary}</div>
              {c.evidenceQuote && <div className="text-xs italic mt-1 text-slate-500">&ldquo;{c.evidenceQuote}&rdquo;</div>}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStatus(c.id, 'COMPLETED')} className="px-3 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white">Complete</button>
              <button type="button" onClick={() => setStatus(c.id, 'DISMISSED')} className="px-3 py-1 rounded-lg text-xs font-bold border">Dismiss</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TeamView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'MANAGER' | 'AGENT' | 'SHOPKEEPER' | 'RIDER' | 'VIEWER'>('AGENT');

  const { data } = useQuery({
    queryKey: ['team', workspace.id],
    queryFn: () =>
      apiFetch<{ members: Array<{ membershipId: string; name: string; email: string; role: string }> }>(
        `/api/v1/workspaces/${workspace.id}/team`,
        { workspaceId: workspace.id },
      ),
  });

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/invitations`, { method: 'POST', workspaceId: workspace.id, body: { email, role } });
      setEmail('');
      showToast('Team invitation created!');
      void qc.invalidateQueries({ queryKey: ['team', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invitation failed');
    }
  }

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <h1 className="text-xl font-extrabold">🛡️ Team & Role-Based Access Control</h1>
      <form onSubmit={invite} className="tazko-card p-4 flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[200px]"><label className="block text-xs font-semibold mb-1">Invite Email</label><input type="email" required className="w-full px-3 py-2 text-sm tazko-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" /></div>
        <div><label className="block text-xs font-semibold mb-1">Role</label><select className="px-3 py-2 text-sm tazko-input" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>{['ADMIN', 'MANAGER', 'AGENT', 'SHOPKEEPER', 'RIDER', 'VIEWER'].map((r) => (<option key={r} value={r}>{r}</option>))}</select></div>
        <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white">Send Invite</button>
      </form>
      <div className="tazko-card p-4 space-y-2">
        {(data?.members ?? []).map((m) => (
          <div key={m.membershipId} className="flex items-center justify-between py-2 border-b last:border-none" style={{ borderColor: 'var(--border-subtle)' }}>
            <div><div className="font-bold text-sm">{m.name}</div><div className="text-xs text-slate-500">{m.email}</div></div>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700">{m.role}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReportsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { data } = useQuery({
    queryKey: ['reports', workspace.id],
    queryFn: () =>
      apiFetch<{ summary: Record<string, string | number> }>(`/api/v1/workspaces/${workspace.id}/reports/summary`, { workspaceId: workspace.id }),
  });

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <h1 className="text-xl font-extrabold">📊 Workspace Reports & AI Cost Analytics</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Object.entries(data?.summary ?? {}).map(([k, v]) => (
          <div key={k} className="tazko-card p-4">
            <div className="text-xs uppercase font-semibold" style={{ color: 'var(--text-muted)' }}>{k.replace(/([A-Z])/g, ' $1')}</div>
            <div className="text-xl font-extrabold mt-1 font-mono">{String(v)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SettingsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [name, setName] = useState(workspace.name);
  const [paymentAccountDetails, setPaymentAccountDetails] = useState(workspace.paymentAccountDetails ?? '');
  const [aiProvider, setAiProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'azure_openai' | 'openai_compatible' | 'local'>('gemini');
  const [aiLightModel, setAiLightModel] = useState('gemini-2.5-flash-lite');
  const [aiHeavyModel, setAiHeavyModel] = useState('gemini-2.5-flash');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiDailyBudgetUsd, setAiDailyBudgetUsd] = useState('2.00');
  const [aiEnabled, setAiEnabled] = useState(workspace.aiEnabled);
  const [connTestMsg, setConnTestMsg] = useState<string | null>(null);
  const [capSuiteResults, setCapSuiteResults] = useState<Record<string, { status: string; detail: string }> | null>(null);

  const { data: entitlementsData } = useQuery({
    queryKey: ['entitlements', workspace.id],
    queryFn: () =>
      apiFetch<{
        plan: { displayName: string; tier: string; maxUsers: number; maxChannels: number; maxAiRules: number; maxKnowledgeDocs: number; maxMonthlyOrders: number; monthlyAiBudgetUsd: number };
        usage: { users: number; channels: number; aiRules: number; knowledgeDocs: number; monthlyOrders: number; monthlyAiSpendUsd: string };
      }>(`/api/v1/workspaces/${workspace.id}/entitlements`, { workspaceId: workspace.id }),
  });

  const { data: capsData } = useQuery({
    queryKey: ['ai-caps', workspace.id],
    queryFn: () =>
      apiFetch<{
        providers: Array<{ provider: string; displayName: string; supportsAudio: boolean; supportsVision: boolean; supportsEmbeddings: boolean; recommendedLightModel: string; recommendedHeavyModel: string }>;
        hasLiveProvider: boolean;
      }>(`/api/v1/workspaces/${workspace.id}/ai/capabilities`, { workspaceId: workspace.id }),
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: {
          name,
          paymentAccountDetails,
          aiProvider,
          aiLightModel,
          aiHeavyModel,
          aiDailyBudgetUsd: Number(aiDailyBudgetUsd),
          aiEnabled,
          ...(aiApiKey ? { aiApiKey } : {}),
        },
      });
      setAiApiKey('');
      showToast('Workspace & AI settings saved (API key encrypted at rest with AES-256-GCM)');
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['ai-caps', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings');
    }
  }

  async function runConnectionTest() {
    setConnTestMsg('Testing live provider connection...');
    try {
      const res = await apiFetch<{ results: Record<string, { status: string; detail: string }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/test-capabilities`,
        { method: 'POST', workspaceId: workspace.id, body: { provider: aiProvider, lightModel: aiLightModel, heavyModel: aiHeavyModel, ...(aiApiKey ? { apiKey: aiApiKey } : {}) } },
      );
      setCapSuiteResults(res.results);
      setConnTestMsg(`Capability verification completed for ${aiProvider} (honest live probe — no simulated pass).`);
    } catch (err) {
      setConnTestMsg(`⚠️ ${err instanceof Error ? err.message : 'Connection test error'}`);
    }
  }

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <form onSubmit={save} className="tazko-card p-6 space-y-4">
        <h1 className="text-xl font-extrabold">⚙️ Workspace & Multimodal AI Provider Settings</h1>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label className="block text-xs font-semibold mb-1">Workspace Name</label><input className="w-full px-3 py-2 text-sm tazko-input" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label className="block text-xs font-semibold mb-1">Daily AI Budget Limit (USD)</label><input type="number" step="0.5" className="w-full px-3 py-2 text-sm tazko-input" value={aiDailyBudgetUsd} onChange={(e) => setAiDailyBudgetUsd(e.target.value)} /></div>
        </div>
        <div><label className="block text-xs font-semibold mb-1">Payment Details (Easypaisa / JazzCash / Bank for Bills & Wasooli)</label><input className="w-full px-3 py-2 text-sm tazko-input" value={paymentAccountDetails} onChange={(e) => setPaymentAccountDetails(e.target.value)} /></div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">AI Provider</label>
            <select
              className="w-full px-3 py-2 text-sm tazko-input"
              value={aiProvider}
              onChange={(e) => {
                const next = e.target.value as typeof aiProvider;
                setAiProvider(next);
                const cap = capsData?.providers.find((p) => p.provider === next);
                if (cap) {
                  setAiLightModel(cap.recommendedLightModel);
                  setAiHeavyModel(cap.recommendedHeavyModel);
                }
              }}
            >
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="azure_openai">Azure OpenAI</option>
              <option value="openai_compatible">OpenAI-Compatible</option>
              <option value="local">Local Model (Ollama/vLLM)</option>
            </select>
          </div>
          <div><label className="block text-xs font-semibold mb-1">Economy / Light Model</label><input className="w-full px-3 py-2 text-sm tazko-input" value={aiLightModel} onChange={(e) => setAiLightModel(e.target.value)} /></div>
          <div><label className="block text-xs font-semibold mb-1">Reasoning / Heavy Model</label><input className="w-full px-3 py-2 text-sm tazko-input" value={aiHeavyModel} onChange={(e) => setAiHeavyModel(e.target.value)} /></div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Workspace AI API Key (Encrypted at rest — leave blank to keep current)</label>
          <input type="password" className="w-full px-3 py-2 text-sm tazko-input" value={aiApiKey} onChange={(e) => setAiApiKey(e.target.value)} placeholder="AIza... / sk-..." />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} />
          Enable Workspace AI Processing (uncheck to activate full Workspace AI Firewall)
        </label>
        {connTestMsg && <div className="p-2.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-semibold">{connTestMsg}</div>}
        {capSuiteResults && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {Object.entries(capSuiteResults).map(([cap, res]) => (
              <div key={cap} className="p-2.5 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="font-bold uppercase text-[10px]">{cap}</div>
                <div className="font-mono font-bold mt-0.5">{res.status}</div>
                <div className="text-[11px] opacity-75">{res.detail}</div>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <button type="submit" className="px-5 py-2.5 rounded-xl text-sm font-bold bg-indigo-600 text-white">Save Settings</button>
          <button type="button" onClick={runConnectionTest} className="px-4 py-2.5 rounded-xl text-sm font-bold border border-indigo-200 text-indigo-700">🔌 Run 6-Capability Live Test</button>
        </div>
      </form>

      {/* SaaS Subscription Plan Entitlements & Live Usage */}
      {entitlementsData && (
        <div className="tazko-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">💳 Subscription Plan & Server-Enforced Limits</h2>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-800">
              {entitlementsData.plan.displayName} ({entitlementsData.plan.tier})
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>Users: <strong>{entitlementsData.usage.users} / {entitlementsData.plan.maxUsers}</strong></div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>Channels: <strong>{entitlementsData.usage.channels} / {entitlementsData.plan.maxChannels}</strong></div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>AI Rules: <strong>{entitlementsData.usage.aiRules} / {entitlementsData.plan.maxAiRules}</strong></div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>KB Docs: <strong>{entitlementsData.usage.knowledgeDocs} / {entitlementsData.plan.maxKnowledgeDocs}</strong></div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>Monthly Orders: <strong>{entitlementsData.usage.monthlyOrders} / {entitlementsData.plan.maxMonthlyOrders}</strong></div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>AI Spend: <strong>${entitlementsData.usage.monthlyAiSpendUsd} / ${entitlementsData.plan.monthlyAiBudgetUsd}</strong></div>
          </div>
        </div>
      )}

      {/* Provider Capability Detection Matrix */}
      {capsData && (
        <div className="tazko-card p-5 space-y-2">
          <h2 className="font-bold text-sm">Detected AI Provider Capabilities</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                <tr><th className="p-2">Provider</th><th className="p-2">Audio</th><th className="p-2">Vision OCR</th><th className="p-2">Embeddings</th><th className="p-2">Recommended Models</th></tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {capsData.providers.map((p) => (
                  <tr key={p.provider}>
                    <td className="p-2 font-bold">{p.displayName}</td>
                    <td className="p-2">{p.supportsAudio ? '✅ Yes' : '— No'}</td>
                    <td className="p-2">{p.supportsVision ? '✅ Yes' : '— No'}</td>
                    <td className="p-2">{p.supportsEmbeddings ? '✅ Yes' : '— No'}</td>
                    <td className="p-2 font-mono">{p.recommendedLightModel} / {p.recommendedHeavyModel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotificationsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);

  const { data } = useQuery({
    queryKey: ['notifications', workspace.id, unreadOnly],
    queryFn: () =>
      apiFetch<{ notifications: Array<{ id: string; title: string; body: string; severity: string; readAt: string | null; createdAt: string }>; unreadCount: number }>(
        `/api/v1/workspaces/${workspace.id}/notifications?unreadOnly=${unreadOnly}`,
        { workspaceId: workspace.id },
      ),
  });

  async function markRead(id: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/notifications/${id}/read`, { method: 'PATCH', workspaceId: workspace.id });
    void qc.invalidateQueries({ queryKey: ['notifications', workspace.id] });
  }

  async function markAllRead() {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/notifications/read-all`, { method: 'POST', workspaceId: workspace.id });
    showToast('All notifications marked read');
    void qc.invalidateQueries({ queryKey: ['notifications', workspace.id] });
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-extrabold">🔔 Workspace Notifications ({data?.unreadCount ?? 0} unread)</h1>
        <div className="flex gap-2">
          <button type="button" onClick={() => setUnreadOnly((u) => !u)} className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${unreadOnly ? 'bg-indigo-600 text-white' : ''}`}>
            {unreadOnly ? 'Showing Unread' : 'Filter Unread'}
          </button>
          <button type="button" onClick={markAllRead} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white">
            ✓ Mark All Read
          </button>
        </div>
      </div>
      <div className="tazko-card p-4 space-y-2">
        {(data?.notifications ?? []).length === 0 && <div className="text-sm text-slate-500">All caught up — zero matching notifications.</div>}
        {(data?.notifications ?? []).map((n) => (
          <div
            key={n.id}
            className={`p-3 rounded-xl border text-sm flex items-start justify-between gap-3 ${!n.readAt ? 'bg-indigo-50/40 border-indigo-200' : ''}`}
            style={{ borderColor: !n.readAt ? undefined : 'var(--border-subtle)' }}
          >
            <div>
              <div className="font-bold flex items-center gap-2">
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${n.severity === 'URGENT' ? 'bg-rose-100 text-rose-800' : n.severity === 'WARN' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'}`}>
                  {n.severity}
                </span>
                <span>{n.title}</span>
              </div>
              <div className="text-xs text-slate-500 mt-0.5">{n.body}</div>
            </div>
            {!n.readAt && (
              <button type="button" onClick={() => markRead(n.id)} className="text-xs font-bold text-indigo-700 shrink-0">
                Mark Read
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PlatformAdminView() {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const { data, error } = useQuery({
    queryKey: ['platform-admin'],
    queryFn: () =>
      apiFetch<{
        metrics: Record<string, string | number>;
        workspaces: Array<{
          id: string;
          name: string;
          slug: string;
          mode: string;
          subscriptionTier: string;
          isSuspended: boolean;
          _count: { memberships: number; customers: number; orders: number; messages: number };
        }>;
        recentJobs: Array<{ id: string; queue: string; jobType: string; status: string; attempts: number; lastError: string | null }>;
        featureFlags: Array<{ key: string; description: string; enabled: boolean }>;
        recentAuditLogs: Array<{ id: string; action: string; resource: string; createdAt: string; user: { email: string } | null }>;
      }>('/api/v1/admin/overview'),
  });

  async function updateWs(wsId: string, patch: Record<string, unknown>, msg: string) {
    await apiFetch(`/api/v1/admin/workspaces/${wsId}`, { method: 'PATCH', body: patch });
    showToast(msg);
    void qc.invalidateQueries({ queryKey: ['platform-admin'] });
  }

  async function retryJob(jobId: string) {
    await apiFetch(`/api/v1/admin/jobs/${jobId}/retry`, { method: 'POST' });
    showToast('Background job requeued!');
    void qc.invalidateQueries({ queryKey: ['platform-admin'] });
  }

  async function toggleFlag(key: string, current: boolean) {
    await apiFetch(`/api/v1/admin/feature-flags/${key}`, { method: 'PATCH', body: { enabled: !current } });
    showToast(`Feature flag ${key} updated`);
    void qc.invalidateQueries({ queryKey: ['platform-admin'] });
  }

  if (error) {
    return <div className="tazko-card p-6 max-w-2xl mx-auto text-sm text-rose-700">{error instanceof Error ? error.message : 'Platform Super Admin access required'}</div>;
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-xl font-extrabold">🏛️ Platform Super Admin Portal</h1>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Workspaces, plan entitlements, queue monitoring, feature flags, AI/storage/message telemetry & audit records (zero unrestricted message access).
        </p>
      </div>

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {Object.entries(data.metrics).map(([k, v]) => (
              <div key={k} className="tazko-card p-3">
                <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>{k}</div>
                <div className="text-base font-extrabold font-mono mt-1">{String(v)}</div>
              </div>
            ))}
          </div>

          <div className="tazko-card p-4">
            <h2 className="font-bold text-sm mb-3">Workspaces & Subscription Plans</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b uppercase" style={{ borderColor: 'var(--border-subtle)' }}>
                  <tr><th className="p-2">Workspace</th><th className="p-2">Plan Tier</th><th className="p-2">Usage</th><th className="p-2 text-right">Status</th></tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {data.workspaces.map((w) => (
                    <tr key={w.id}>
                      <td className="p-2 font-bold">{w.name} ({w.mode})</td>
                      <td className="p-2">
                        <select className="px-2 py-1 text-xs tazko-input" value={w.subscriptionTier} onChange={(e) => updateWs(w.id, { subscriptionTier: e.target.value }, `Plan updated to ${e.target.value}`)}>
                          {['FREE_DUKAN', 'DUKAN_PLUS', 'WHOLESALE', 'BUSINESS_PRO', 'ENTERPRISE'].map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">{w._count.memberships} users • {w._count.customers} customers • {w._count.orders} orders • {w._count.messages} msgs</td>
                      <td className="p-2 text-right">
                        <button type="button" onClick={() => updateWs(w.id, { isSuspended: !w.isSuspended }, !w.isSuspended ? 'Workspace suspended' : 'Workspace unsuspended')} className={`px-2.5 py-1 rounded font-bold ${w.isSuspended ? 'bg-emerald-600 text-white' : 'bg-rose-100 text-rose-700'}`}>
                          {w.isSuspended ? 'Unsuspend' : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="tazko-card p-4 space-y-2">
              <h2 className="font-bold text-sm">⚙️ Background Queue Monitor</h2>
              {data.recentJobs.slice(0, 10).map((j) => (
                <div key={j.id} className="flex items-center justify-between text-xs py-1.5 border-b last:border-none" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div>
                    <div className="font-bold">{j.jobType} • <span className="font-mono">{j.status}</span></div>
                    <div className="text-[11px] text-slate-500">Attempts: {j.attempts} {j.lastError ? `• ${j.lastError}` : ''}</div>
                  </div>
                  {j.status === 'FAILED' && (
                    <button type="button" onClick={() => retryJob(j.id)} className="px-2 py-1 rounded bg-indigo-100 text-indigo-800 font-bold">↻ Retry</button>
                  )}
                </div>
              ))}
            </div>

            <div className="tazko-card p-4 space-y-2">
              <h2 className="font-bold text-sm">🚩 Feature Flags & Recent Audit Log</h2>
              {data.featureFlags.map((f) => (
                <div key={f.key} className="flex items-center justify-between py-1 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div><code className="text-xs font-bold">{f.key}</code><div className="text-[11px] text-slate-500">{f.description}</div></div>
                  <button type="button" onClick={() => toggleFlag(f.key, f.enabled)} className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${f.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'}`}>
                    {f.enabled ? 'On' : 'Off'}
                  </button>
                </div>
              ))}
              <div className="pt-2 space-y-1">
                {data.recentAuditLogs.slice(0, 5).map((a) => (
                  <div key={a.id} className="text-[11px] font-mono text-slate-500">
                    {new Date(a.createdAt).toLocaleTimeString()} • {a.action} ({a.user?.email ?? 'system'})
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
