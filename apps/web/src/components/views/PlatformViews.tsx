'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

// ============================================================================
// 1. AI Brain — Trust Modes, Plain-Language Rules + Dry-Run Tester & Knowledge Base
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

  const { data: rulesData } = useQuery({
    queryKey: ['ai-rules', workspace.id],
    queryFn: () =>
      apiFetch<{ rules: Array<{ id: string; name: string; plainTextRule: string; enabled: boolean; requiresApproval: boolean }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/rules`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: kbData } = useQuery({
    queryKey: ['kb', workspace.id],
    queryFn: () =>
      apiFetch<{ docs: Array<{ id: string; title: string; sourceType: string; sourceUrl: string | null; _count: { chunks: number } }> }>(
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

  async function runDryTest(ruleId: string) {
    const res = await apiFetch<{ execution: { outputText: string } }>(
      `/api/v1/workspaces/${workspace.id}/ai/rules/${ruleId}/test`,
      { method: 'POST', workspaceId: workspace.id, body: { sampleMessage: testInput } },
    );
    setTestResult(res.execution.outputText);
  }

  async function addKbDoc(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/knowledge`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          title: kbTitle,
          sourceType: kbUrl ? 'URL' : 'FAQ',
          sourceUrl: kbUrl || undefined,
          content: kbContent,
        },
      });
      setKbTitle('');
      setKbUrl('');
      setKbContent('');
      showToast('Knowledge Base document chunked & indexed!');
      void qc.invalidateQueries({ queryKey: ['kb', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add document');
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
            🧠 AI Brain — Plain-Language Automation & Knowledge Base
          </h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Zero flowcharts. Validated structured policies, SSRF-protected knowledge base, real token & cost accounting.
          </p>
        </div>
        {usageData && (
          <div className="text-xs font-mono px-3 py-1.5 rounded-xl tazko-card">
            Calls: <strong>{usageData.totals.calls}</strong> • Tokens: <strong>{usageData.totals.inputTokens + usageData.totals.outputTokens}</strong> • Est. Cost: <strong>${usageData.totals.estimatedCostUsd}</strong>
          </div>
        )}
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
              workspace.aiTrustMode === mode ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-200' : 'tazko-card'
            }`}
          >
            <div className="font-bold text-sm">{title}</div>
            <div className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              {desc}
            </div>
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
            <button type="submit" className="px-4 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white">
              + Save Rule
            </button>
          </form>

          <div className="space-y-2">
            <input className="w-full px-3 py-1.5 text-xs tazko-input" value={testInput} onChange={(e) => setTestInput(e.target.value)} placeholder="Sample customer message for dry-run..." />
            {testResult && <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-900 text-xs">{testResult}</div>}
          </div>

          <div className="space-y-2">
            {(rulesData?.rules ?? []).map((r) => (
              <div key={r.id} className="p-3 rounded-xl border text-xs flex items-start justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <div className="font-bold">{r.name}</div>
                  <div style={{ color: 'var(--text-secondary)' }}>{r.plainTextRule}</div>
                </div>
                <button
                  type="button"
                  onClick={() => runDryTest(r.id)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-800 font-bold shrink-0"
                >
                  Dry-Run
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Business Knowledge Base */}
        <div className="tazko-card p-5 space-y-4">
          <h2 className="font-bold text-sm">📚 Business Knowledge Base (SSRF-Protected)</h2>
          <form onSubmit={addKbDoc} className="space-y-2">
            <input className="w-full px-3 py-2 text-xs tazko-input" value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} placeholder="Document title (e.g. Delivery & Return Policy)" required />
            <input className="w-full px-3 py-2 text-xs tazko-input" value={kbUrl} onChange={(e) => setKbUrl(e.target.value)} placeholder="Optional external source URL (private/internal hosts blocked)" />
            <textarea rows={3} className="w-full px-3 py-2 text-xs tazko-input" value={kbContent} onChange={(e) => setKbContent(e.target.value)} placeholder="Paste FAQ, catalog, or policy text..." required />
            <button type="submit" className="px-4 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white">
              + Index Document
            </button>
          </form>
          <div className="space-y-2">
            {(kbData?.docs ?? []).map((d) => (
              <div key={d.id} className="p-3 rounded-xl border text-xs flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <div className="font-bold">{d.title}</div>
                  <div style={{ color: 'var(--text-muted)' }}>
                    {d.sourceType} • {d._count.chunks} indexed chunks
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Indexed</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Official Messaging Channels Matrix
// ============================================================================

export function ChannelsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const { data } = useQuery({
    queryKey: ['channels', workspace.id],
    queryFn: () =>
      apiFetch<{
        channels: Array<{
          provider: string;
          displayName: string;
          slashCommand: string;
          priority: string;
          status: string;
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

  async function disconnect(provider: string) {
    await apiFetch(`/api/v1/workspaces/${workspace.id}/channels/${provider}`, {
      method: 'DELETE',
      workspaceId: workspace.id,
    });
    showToast(`${provider} disconnected`);
    void qc.invalidateQueries({ queryKey: ['channels', workspace.id] });
  }

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div>
        <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
          🔌 Official Messaging Connectors
        </h1>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Official APIs only (zero unofficial scraping). Status honestly reflects Connected, Sandbox Mode, Not Configured, or Approval Required.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {(data?.channels ?? []).map((ch) => (
          <div key={ch.provider} className="tazko-card p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">{ch.displayName}</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700">{ch.priority}</span>
              </div>
              <div className="flex items-center gap-2 mt-1.5">
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    ch.status === 'CONNECTED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : ch.status === 'SANDBOX_MODE'
                        ? 'bg-amber-100 text-amber-900'
                        : ch.status === 'APPROVAL_REQUIRED'
                          ? 'bg-purple-100 text-purple-800'
                          : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {ch.status}
                </span>
                <code className="text-[11px]">{ch.slashCommand}</code>
              </div>
              <div className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
                {ch.accountLabel ?? 'No live credentials configured'}
              </div>
              {ch.capabilities.messagingWindowHours && (
                <div className="text-[11px] mt-1 text-indigo-700">
                  Policy: {ch.capabilities.messagingWindowHours}h free reply window enforced
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {ch.status !== 'CONNECTED' && ch.status !== 'SANDBOX_MODE' ? (
                <button
                  type="button"
                  onClick={() => enableSandbox(ch.provider)}
                  className="flex-1 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  Enable Sandbox Mode
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => disconnect(ch.provider)}
                  className="flex-1 py-1.5 rounded-xl text-xs font-bold border border-rose-200 text-rose-700 hover:bg-rose-50"
                >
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
// 3. Contacts, Commitments, Team, Reports, Settings, Notifications, Admin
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
      apiFetch<{
        customers: Array<{
          id: string;
          name: string;
          phone: string | null;
          savedAddress: string | null;
          isProvisional: boolean;
          khataBalance: string;
          _count: { orders: number; conversations: number };
        }>;
      }>(`/api/v1/workspaces/${workspace.id}/customers`, { workspaceId: workspace.id }),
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
        <div className="sm:col-span-4">
          <label className="block text-xs font-semibold mb-1">Name</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-xs font-semibold mb-1">Phone</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-xs font-semibold mb-1">Address</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={savedAddress} onChange={(e) => setSavedAddress(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className="w-full py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white">
            + Add
          </button>
        </div>
      </form>
      <div className="tazko-card overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b text-xs uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <tr>
              <th className="p-3">Customer</th>
              <th className="p-3">Phone / Address</th>
              <th className="p-3">Khata</th>
              <th className="p-3">Orders / Chats</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {(data?.customers ?? []).map((c) => (
              <tr key={c.id}>
                <td className="p-3 font-bold">
                  {c.name}{' '}
                  {c.isProvisional && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Provisional</span>}
                </td>
                <td className="p-3 text-xs">
                  {c.phone ?? '—'} • {c.savedAddress ?? 'No address'}
                </td>
                <td className="p-3 font-mono font-bold text-rose-600">{c.khataBalance}</td>
                <td className="p-3 text-xs">
                  {c._count.orders} orders • {c._count.conversations} chats
                </td>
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
    await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/commitments/${id}`, {
      method: 'PATCH',
      workspaceId: workspace.id,
      body: { status },
    });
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
              <div className="text-xs font-bold text-indigo-700">
                {c.owner} • {c.status} • {c.customer.name}
              </div>
              <div className="font-bold text-sm mt-0.5">{c.summary}</div>
              {c.evidenceQuote && <div className="text-xs italic mt-1 text-slate-500">&ldquo;{c.evidenceQuote}&rdquo;</div>}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setStatus(c.id, 'COMPLETED')} className="px-3 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white">
                Complete
              </button>
              <button type="button" onClick={() => setStatus(c.id, 'DISMISSED')} className="px-3 py-1 rounded-lg text-xs font-bold border">
                Dismiss
              </button>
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
      apiFetch<{
        members: Array<{ membershipId: string; name: string; email: string; role: string }>;
        invitations: Array<{ id: string; email: string; role: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/team`, { workspaceId: workspace.id }),
  });

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/invitations`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { email, role },
      });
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
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs font-semibold mb-1">Invite Email</label>
          <input type="email" required className="w-full px-3 py-2 text-sm tazko-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Role</label>
          <select className="px-3 py-2 text-sm tazko-input" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            {['ADMIN', 'MANAGER', 'AGENT', 'SHOPKEEPER', 'RIDER', 'VIEWER'].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white">
          Send Invite
        </button>
      </form>
      <div className="tazko-card p-4 space-y-2">
        {(data?.members ?? []).map((m) => (
          <div key={m.membershipId} className="flex items-center justify-between py-2 border-b last:border-none" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-bold text-sm">{m.name}</div>
              <div className="text-xs text-slate-500">{m.email}</div>
            </div>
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
      apiFetch<{ summary: Record<string, string | number> }>(
        `/api/v1/workspaces/${workspace.id}/reports/summary`,
        { workspaceId: workspace.id },
      ),
  });

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <h1 className="text-xl font-extrabold">📊 Workspace Reports & AI Cost Analytics</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Object.entries(data?.summary ?? {}).map(([k, v]) => (
          <div key={k} className="tazko-card p-4">
            <div className="text-xs uppercase font-semibold" style={{ color: 'var(--text-muted)' }}>
              {k.replace(/([A-Z])/g, ' $1')}
            </div>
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
  const [aiProvider, setAiProvider] = useState('gemini');
  const [aiLightModel, setAiLightModel] = useState('gemini-2.5-flash-lite');
  const [aiHeavyModel, setAiHeavyModel] = useState('gemini-2.5-flash');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiEnabled, setAiEnabled] = useState(workspace.aiEnabled);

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
          aiEnabled,
          ...(aiApiKey ? { aiApiKey } : {}),
        },
      });
      setAiApiKey('');
      showToast('Workspace & AI settings saved (API key encrypted at rest with AES-256-GCM)');
      void qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings');
    }
  }

  return (
    <form onSubmit={save} className="space-y-5 max-w-3xl mx-auto tazko-card p-6">
      <h1 className="text-xl font-extrabold">⚙️ Workspace & AI Provider Settings</h1>
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-semibold mb-1">Workspace Name</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Payment Details (Easypaisa / JazzCash / Bank for Bills & Wasooli)</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={paymentAccountDetails} onChange={(e) => setPaymentAccountDetails(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">AI Provider</label>
            <select className="w-full px-3 py-2 text-sm tazko-input" value={aiProvider} onChange={(e) => setAiProvider(e.target.value)}>
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="openai_compatible">OpenAI-Compatible</option>
              <option value="local">Local Model</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Light Model</label>
            <input className="w-full px-3 py-2 text-sm tazko-input" value={aiLightModel} onChange={(e) => setAiLightModel(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Heavy Model</label>
            <input className="w-full px-3 py-2 text-sm tazko-input" value={aiHeavyModel} onChange={(e) => setAiHeavyModel(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Workspace AI API Key (Encrypted at rest — leave blank to keep current)</label>
          <input type="password" className="w-full px-3 py-2 text-sm tazko-input" value={aiApiKey} onChange={(e) => setAiApiKey(e.target.value)} placeholder="sk-... / AIza..." />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} />
          Enable Workspace AI Processing (uncheck to activate full Workspace AI Firewall)
        </label>
      </div>
      <button type="submit" className="px-5 py-2.5 rounded-xl text-sm font-bold bg-indigo-600 text-white">
        Save Settings
      </button>
    </form>
  );
}

export function NotificationsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { data } = useQuery({
    queryKey: ['notifications', workspace.id],
    queryFn: () =>
      apiFetch<{ notifications: Array<{ id: string; title: string; body: string; severity: string; createdAt: string }> }>(
        `/api/v1/workspaces/${workspace.id}/notifications`,
        { workspaceId: workspace.id },
      ),
  });

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <h1 className="text-xl font-extrabold">🔔 Workspace Notifications</h1>
      <div className="tazko-card p-4 space-y-2">
        {(data?.notifications ?? []).length === 0 && <div className="text-sm text-slate-500">All caught up — zero unread notifications.</div>}
        {(data?.notifications ?? []).map((n) => (
          <div key={n.id} className="p-3 rounded-xl border text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="font-bold">{n.title}</div>
            <div className="text-xs text-slate-500">{n.body}</div>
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
          _count: { memberships: number; customers: number; orders: number };
        }>;
        featureFlags: Array<{ key: string; description: string; enabled: boolean }>;
      }>('/api/v1/admin/overview'),
  });

  async function toggleSuspend(wsId: string, current: boolean) {
    await apiFetch(`/api/v1/admin/workspaces/${wsId}`, { method: 'PATCH', body: { isSuspended: !current } });
    showToast(!current ? 'Workspace suspended' : 'Workspace unsuspended');
    void qc.invalidateQueries({ queryKey: ['platform-admin'] });
  }

  async function toggleFlag(key: string, current: boolean) {
    await apiFetch(`/api/v1/admin/feature-flags/${key}`, { method: 'PATCH', body: { enabled: !current } });
    showToast(`Feature flag ${key} updated`);
    void qc.invalidateQueries({ queryKey: ['platform-admin'] });
  }

  if (error) {
    return (
      <div className="tazko-card p-6 max-w-2xl mx-auto text-sm text-rose-700">
        {error instanceof Error ? error.message : 'Platform Super Admin access required'}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-xl font-extrabold">🏛️ Platform Super Admin Portal</h1>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Tenant lifecycle, subscription entitlements, feature flags, AI consumption & audit events (zero unrestricted message access).
        </p>
      </div>

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {Object.entries(data.metrics).map(([k, v]) => (
              <div key={k} className="tazko-card p-3">
                <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>
                  {k}
                </div>
                <div className="text-lg font-extrabold font-mono mt-1">{String(v)}</div>
              </div>
            ))}
          </div>

          <div className="tazko-card p-4">
            <h2 className="font-bold text-sm mb-3">Workspaces</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b uppercase" style={{ borderColor: 'var(--border-subtle)' }}>
                  <tr>
                    <th className="p-2">Workspace</th>
                    <th className="p-2">Mode / Tier</th>
                    <th className="p-2">Counts</th>
                    <th className="p-2 text-right">Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {data.workspaces.map((w) => (
                    <tr key={w.id}>
                      <td className="p-2 font-bold">{w.name}</td>
                      <td className="p-2">
                        {w.mode} • {w.subscriptionTier}
                      </td>
                      <td className="p-2">
                        {w._count.memberships} users • {w._count.customers} customers • {w._count.orders} orders
                      </td>
                      <td className="p-2 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSuspend(w.id, w.isSuspended)}
                          className={`px-2.5 py-1 rounded font-bold ${
                            w.isSuspended ? 'bg-emerald-600 text-white' : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {w.isSuspended ? 'Unsuspend' : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="tazko-card p-4 space-y-2">
            <h2 className="font-bold text-sm">Feature Flags</h2>
            {data.featureFlags.map((f) => (
              <div key={f.key} className="flex items-center justify-between py-1.5 border-b last:border-none" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <code className="text-xs font-bold">{f.key}</code>
                  <div className="text-xs text-slate-500">{f.description}</div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleFlag(f.key, f.enabled)}
                  className={`px-3 py-1 rounded-full text-xs font-bold ${f.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'}`}
                >
                  {f.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
