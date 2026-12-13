'use client';

import type { AiHealthSnapshot } from '@/components/AiHealthIndicator';
import { AzureMultiProviderPanel } from './AzureMultiProviderPanel';
import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

type ProviderId = 'gemini' | 'openai' | 'anthropic' | 'azure_openai' | 'openai_compatible' | 'local';
type CapabilityKey = 'text' | 'structuredJson' | 'translation' | 'vision' | 'audio' | 'embeddings' | 'tts' | 'realtime';

interface DiscoveredModel {
  id: string;
  displayName: string;
  description: string;
  provider: string;
  supportedMethods: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  capabilities: Record<CapabilityKey, boolean>;
  recommendedFor: CapabilityKey[];
  status: 'AVAILABLE' | 'PREVIEW' | 'DEPRECATED';
  costTier: 'economy' | 'standard' | 'premium';
}

interface WorkspaceDetail {
  id: string;
  name: string;
  paymentAccountDetails: string | null;
  aiEnabled: boolean;
  aiProvider: ProviderId;
  aiBaseUrl: string | null;
  aiLightModel: string;
  aiHeavyModel: string;
  aiStructuredModel: string | null;
  aiTranslationModel: string | null;
  aiVisionModel: string | null;
  aiAudioModel: string | null;
  aiEmbeddingModel: string | null;
  aiEmbeddingDims: number;
  aiFallbackPolicy: 'MANUAL' | 'APPROVED_LIST' | 'SAME_PROVIDER_BUDGET' | 'CROSS_PROVIDER_EXPLICIT';
  aiApprovedFallbackModels: string[];
  aiDailyBudgetUsd: string;
  aiMonthlyBudgetUsd: string;
  hasCustomAiApiKey: boolean;
  aiCredentialFingerprint: string | null;
  aiLastValidatedAt: string | null;
  aiConfigVersion: number;
}

interface UsageDashboard {
  totals: { calls: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string; avgLatencyMs: number };
  today: {
    requests: number;
    successful: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: string;
    dailyBudgetUsd: string;
    avgLatencyMs: number;
  };
  month: { requests: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string; monthlyBudgetUsd: string };
  byFeature: Array<{ key: string; requests: number; success: number; failed: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string; avgLatencyMs: number }>;
  byModel: Array<{ key: string; requests: number; success: number; failed: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string; avgLatencyMs: number }>;
  byProvider: Array<{ key: string; requests: number; success: number; failed: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string; avgLatencyMs: number }>;
  costDisclaimer: string;
}

const CAP_META: Record<CapabilityKey, { label: string; icon: string; desc: string }> = {
  text: { label: 'Text Generation', icon: '💬', desc: 'Briefings, drafts & Ask TAZKO' },
  structuredJson: { label: 'Structured JSON', icon: '🧩', desc: 'Strict schema & order extraction' },
  translation: { label: 'Translation (EN→UR)', icon: '🌐', desc: '25-language inline translation' },
  vision: { label: 'Vision & OCR', icon: '🖼️', desc: 'Receipt, rate-list & Khata scan' },
  audio: { label: 'Audio Transcription', icon: '🎙️', desc: 'Voice notes & voice-to-order' },
  embeddings: { label: 'Semantic Embeddings', icon: '🧬', desc: 'Knowledge Base vector RAG' },
  tts: { label: 'Text-to-Speech (TTS)', icon: '🔊', desc: 'Natural spoken voice replies' },
  realtime: { label: 'Realtime Voice (WebRTC)', icon: '⚡', desc: 'Live speech-to-speech assistant' },
};

function SearchableModelSelect({
  label,
  hint,
  value,
  onChange,
  models,
  filterCapability,
  allowInherit,
  inheritLabel,
  placeholder,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (next: string) => void;
  models: DiscoveredModel[];
  filterCapability: CapabilityKey;
  allowInherit?: boolean;
  inheritLabel?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const compatibleModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models
      .filter((m) => m.capabilities[filterCapability])
      .filter((m) => !q || m.id.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q) || m.description.toLowerCase().includes(q))
      .sort((a, b) => {
        const aRec = a.recommendedFor.includes(filterCapability) ? 1 : 0;
        const bRec = b.recommendedFor.includes(filterCapability) ? 1 : 0;
        if (aRec !== bRec) return bRec - aRec;
        if (a.status !== b.status) return a.status === 'AVAILABLE' ? -1 : 1;
        return a.id.localeCompare(b.id);
      });
  }, [models, filterCapability, search]);

  const selectedMeta = models.find((m) => m.id === value);

  return (
    <div ref={wrapRef} className="relative">
      <label className="block text-xs font-semibold mb-1">{label}</label>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-2 text-left text-xs tazko-input flex items-center justify-between gap-2"
      >
        <span className="truncate font-mono">
          {value ? value : allowInherit ? inheritLabel ?? 'Inherit default' : placeholder ?? 'Select model...'}
        </span>
        <span className="text-[10px] opacity-70 shrink-0">▾</span>
      </button>
      {hint && (
        <div className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
          {selectedMeta ? `${selectedMeta.displayName} • ${selectedMeta.costTier}` : hint}
        </div>
      )}

      {open && (
        <div
          className="absolute left-0 right-0 mt-1 z-40 rounded-xl border shadow-2xl p-2 space-y-2 max-h-72 flex flex-col"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
        >
          <input
            autoFocus
            className="w-full px-2.5 py-1.5 text-xs tazko-input"
            placeholder="Search discovered models or type custom ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="overflow-y-auto space-y-1 flex-1 pr-0.5">
            {allowInherit && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                  setSearch('');
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border ${
                  !value ? 'border-indigo-500 bg-indigo-50 text-indigo-950 font-bold' : 'border-transparent hover:bg-black/5'
                }`}
              >
                <div>↩ {inheritLabel ?? 'Inherit primary model'}</div>
              </button>
            )}

            {search.trim() && !compatibleModels.some((m) => m.id === search.trim()) && (
              <button
                type="button"
                onClick={() => {
                  onChange(search.trim());
                  setOpen(false);
                  setSearch('');
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs border border-dashed border-indigo-400 text-indigo-700 font-semibold"
              >
                Use custom model ID: <code className="font-mono">{search.trim()}</code>
              </button>
            )}

            {compatibleModels.length === 0 && !search.trim() && (
              <div className="text-[11px] p-2 text-center" style={{ color: 'var(--text-muted)' }}>
                No discovered {filterCapability} models yet — click Refresh Models or type a model ID.
              </div>
            )}

            {compatibleModels.map((m) => {
              const isSelected = value === m.id;
              const isRec = m.recommendedFor.includes(filterCapability);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onChange(m.id);
                    setOpen(false);
                    setSearch('');
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs border transition ${
                    isSelected ? 'border-indigo-500 bg-indigo-50 text-indigo-950' : 'border-transparent hover:bg-black/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono font-bold truncate">{m.id}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {isRec && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                          Recommended
                        </span>
                      )}
                      {m.status === 'PREVIEW' && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          Preview
                        </span>
                      )}
                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 uppercase">
                        {m.costTier}
                      </span>
                    </div>
                  </div>
                  {m.description && (
                    <div className="text-[10px] opacity-75 truncate mt-0.5">{m.description}</div>
                  )}
                  <div className="flex flex-wrap gap-1 mt-1">
                    {(['text', 'structuredJson', 'vision', 'audio', 'embeddings'] as const)
                      .filter((c) => m.capabilities[c])
                      .map((c) => (
                        <span key={c} className="text-[9px] px-1 py-0.5 rounded bg-indigo-100/70 text-indigo-900 font-semibold">
                          {c === 'structuredJson' ? 'JSON' : c}
                        </span>
                      ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function AiSettingsView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast, setActiveView } = useUiStore();
  const qc = useQueryClient();
  const [checklistExpanded, setChecklistExpanded] = useState(false);

  const { data: checklistData } = useQuery({
    queryKey: ['setup-checklist', workspace.id],
    queryFn: () =>
      apiFetch<{
        completedCount: number;
        totalCount: number;
        isComplete?: boolean;
        liveExternalChannelsCount?: number;
        sandboxChannelsCount?: number;
        channelModeBadge?: string;
        steps: Array<{ id: number; title: string; completed: boolean; targetView: string; scope?: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/setup-checklist`, { workspaceId: workspace.id }),
  });

  const [name, setName] = useState(workspace.name);
  const [paymentAccountDetails, setPaymentAccountDetails] = useState(workspace.paymentAccountDetails ?? '');
  const [aiProvider, setAiProvider] = useState<ProviderId>('gemini');
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiLightModel, setAiLightModel] = useState('gemini-3.5-flash-lite');
  const [aiHeavyModel, setAiHeavyModel] = useState('gemini-3.5-flash');
  const [aiStructuredModel, setAiStructuredModel] = useState('');
  const [aiTranslationModel, setAiTranslationModel] = useState('');
  const [aiVisionModel, setAiVisionModel] = useState('');
  const [aiAudioModel, setAiAudioModel] = useState('');
  const [aiEmbeddingModel, setAiEmbeddingModel] = useState('gemini-embedding-001');
  const [aiEmbeddingDims, setAiEmbeddingDims] = useState(768);
  const [aiFallbackPolicy, setAiFallbackPolicy] = useState<'MANUAL' | 'APPROVED_LIST' | 'SAME_PROVIDER_BUDGET' | 'CROSS_PROVIDER_EXPLICIT'>('MANUAL');
  const [aiDailyBudgetUsd, setAiDailyBudgetUsd] = useState('2.00');
  const [aiMonthlyBudgetUsd, setAiMonthlyBudgetUsd] = useState('50.00');
  const [aiEnabled, setAiEnabled] = useState(workspace.aiEnabled);

  const [replacingKey, setReplacingKey] = useState(false);
  const [confirmRemoveKey, setConfirmRemoveKey] = useState(false);
  const [aiApiKey, setAiApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [testingCap, setTestingCap] = useState<string | null>(null);
  const [expandedCap, setExpandedCap] = useState<string | null>(null);
  const [hydratedWsId, setHydratedWsId] = useState<string | null>(null);

  const { data: wsData } = useQuery({
    queryKey: ['workspace-detail', workspace.id],
    queryFn: () =>
      apiFetch<{ workspace: WorkspaceDetail }>(`/api/v1/workspaces/${workspace.id}`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: healthData } = useQuery({
    queryKey: ['ai-health', workspace.id],
    queryFn: () =>
      apiFetch<AiHealthSnapshot>(`/api/v1/workspaces/${workspace.id}/ai/health`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: modelsData } = useQuery({
    queryKey: ['ai-models', workspace.id, aiProvider],
    queryFn: () =>
      apiFetch<{ provider: string; models: DiscoveredModel[]; source: string; discoveredAt: string; error?: string }>(
        `/api/v1/workspaces/${workspace.id}/ai/models?provider=${encodeURIComponent(aiProvider)}`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: capsData } = useQuery({
    queryKey: ['ai-caps', workspace.id],
    queryFn: () =>
      apiFetch<{
        providers: Array<{
          provider: ProviderId;
          displayName: string;
          supportsAudio: boolean;
          supportsVision: boolean;
          supportsEmbeddings: boolean;
          requiresBaseUrl?: boolean;
          recommendedLightModel: string;
          recommendedHeavyModel: string;
          recommendedEmbeddingModel: string | null;
          recommendedEmbeddingDims: number | null;
          supportedEmbeddingDims: number[];
        }>;
      }>(`/api/v1/workspaces/${workspace.id}/ai/capabilities`, { workspaceId: workspace.id }),
  });

  const { data: usageData } = useQuery({
    queryKey: ['ai-usage', workspace.id],
    queryFn: () =>
      apiFetch<UsageDashboard>(`/api/v1/workspaces/${workspace.id}/ai/usage`, { workspaceId: workspace.id }),
  });

  const { data: entitlementsData } = useQuery({
    queryKey: ['entitlements', workspace.id],
    queryFn: () =>
      apiFetch<{
        plan: { displayName: string; tier: string; maxUsers: number; maxChannels: number; maxAiRules: number; maxKnowledgeDocs: number; maxMonthlyOrders: number; monthlyAiBudgetUsd: number };
        usage: { users: number; channels: number; aiRules: number; knowledgeDocs: number; monthlyOrders: number; monthlyAiSpendUsd: string };
      }>(`/api/v1/workspaces/${workspace.id}/entitlements`, { workspaceId: workspace.id }),
  });

  // Hydrate saved workspace settings from PostgreSQL whenever workspace changes
  useEffect(() => {
    const ws = wsData?.workspace;
    if (!ws || hydratedWsId === `${ws.id}:${ws.aiConfigVersion}`) return;
    setName(ws.name);
    setPaymentAccountDetails(ws.paymentAccountDetails ?? '');
    setAiProvider(ws.aiProvider);
    setAiBaseUrl(ws.aiBaseUrl ?? '');
    setAiLightModel(ws.aiLightModel);
    setAiHeavyModel(ws.aiHeavyModel);
    setAiStructuredModel(ws.aiStructuredModel ?? '');
    setAiTranslationModel(ws.aiTranslationModel ?? '');
    setAiVisionModel(ws.aiVisionModel ?? '');
    setAiAudioModel(ws.aiAudioModel ?? '');
    setAiEmbeddingModel(ws.aiEmbeddingModel ?? '');
    setAiEmbeddingDims(ws.aiEmbeddingDims ?? 768);
    setAiFallbackPolicy(ws.aiFallbackPolicy ?? 'MANUAL');
    setAiDailyBudgetUsd(String(ws.aiDailyBudgetUsd ?? '2.00'));
    setAiMonthlyBudgetUsd(String(ws.aiMonthlyBudgetUsd ?? '50.00'));
    setAiEnabled(ws.aiEnabled);
    setHydratedWsId(`${ws.id}:${ws.aiConfigVersion}`);
  }, [wsData, hydratedWsId]);

  const wsDetail = wsData?.workspace;
  const activeProviderMeta = capsData?.providers.find((p) => p.provider === aiProvider);
  const discoveredModels = modelsData?.models ?? [];

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ workspace: WorkspaceDetail; aiConfigChanged: boolean; embeddingReindexRequired: boolean }>(
        `/api/v1/workspaces/${workspace.id}`,
        {
          method: 'PATCH',
          workspaceId: workspace.id,
          body: {
            name,
            paymentAccountDetails,
            aiProvider,
            aiBaseUrl: aiBaseUrl.trim() || null,
            aiLightModel,
            aiHeavyModel,
            aiStructuredModel: aiStructuredModel.trim() || null,
            aiTranslationModel: aiTranslationModel.trim() || null,
            aiVisionModel: aiVisionModel.trim() || null,
            aiAudioModel: aiAudioModel.trim() || null,
            aiEmbeddingModel: aiEmbeddingModel.trim() || null,
            aiEmbeddingDims: Number(aiEmbeddingDims) || 768,
            aiFallbackPolicy,
            aiDailyBudgetUsd: Number(aiDailyBudgetUsd),
            aiMonthlyBudgetUsd: Number(aiMonthlyBudgetUsd),
            aiEnabled,
            ...(aiApiKey.trim() ? { aiApiKey: aiApiKey.trim() } : {}),
          },
        },
      );
      setAiApiKey('');
      setReplacingKey(false);
      void qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['workspace-detail', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['ai-health', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['ai-caps', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['kb', workspace.id] });

      if (res.embeddingReindexRequired) {
        showToast('Settings saved! Embedding config changed — run Capability Test & Reindex KB in AI Brain.');
      } else if (res.aiConfigChanged) {
        showToast('AI configuration saved (encrypted at rest). Run Capability Verification to confirm live status.');
      } else {
        showToast('Workspace settings saved!');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  async function removeApiKey() {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: { removeAiApiKey: true },
      });
      setConfirmRemoveKey(false);
      setReplacingKey(false);
      setAiApiKey('');
      showToast('Workspace AI API key removed and previous verification cleared.');
      void qc.invalidateQueries({ queryKey: ['workspace-detail', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['ai-health', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove API key');
    }
  }

  async function refreshModels() {
    setRefreshingModels(true);
    try {
      const res = await apiFetch<{ ok: boolean; models: DiscoveredModel[]; error?: string }>(
        `/api/v1/workspaces/${workspace.id}/ai/models/refresh`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: {
            provider: aiProvider,
            ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
            ...(aiBaseUrl.trim() ? { baseUrl: aiBaseUrl.trim() } : {}),
          },
        },
      );
      void qc.invalidateQueries({ queryKey: ['ai-models', workspace.id, aiProvider] });
      void qc.invalidateQueries({ queryKey: ['ai-health', workspace.id] });
      if (res.ok) {
        showToast(`Discovered ${res.models.length} live ${aiProvider} models!`);
      } else {
        showToast(`Model refresh note: ${res.error ?? 'Using documented registry'}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Model discovery failed');
    } finally {
      setRefreshingModels(false);
    }
  }

  async function runCapabilityTest(opts?: { capability?: CapabilityKey; retryFailedOnly?: boolean }) {
    const label = opts?.capability ?? (opts?.retryFailedOnly ? 'failed' : 'all');
    setTestingCap(label);
    try {
      const res = await apiFetch<{ health: AiHealthSnapshot }>(
        `/api/v1/workspaces/${workspace.id}/ai/test-capabilities`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: {
            provider: aiProvider,
            baseUrl: aiBaseUrl.trim() || null,
            lightModel: aiLightModel,
            heavyModel: aiHeavyModel,
            structuredModel: aiStructuredModel.trim() || null,
            translationModel: aiTranslationModel.trim() || null,
            visionModel: aiVisionModel.trim() || null,
            audioModel: aiAudioModel.trim() || null,
            embeddingModel: aiEmbeddingModel.trim() || null,
            embeddingDims: Number(aiEmbeddingDims) || 768,
            ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
            ...(opts?.capability ? { capability: opts.capability } : {}),
            ...(opts?.retryFailedOnly ? { retryFailedOnly: true } : {}),
          },
        },
      );
      qc.setQueryData(['ai-health', workspace.id], res.health);
      void qc.invalidateQueries({ queryKey: ['ai-usage', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['workspace-detail', workspace.id] });
      showToast(res.health.headline);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Capability test failed');
    } finally {
      setTestingCap(null);
    }
  }

  async function applyRecommendation(capability: string, suggestedModel: string, reason: string) {
    try {
      const res = await apiFetch<{ health: AiHealthSnapshot; appliedModel: string }>(
        `/api/v1/workspaces/${workspace.id}/ai/apply-model-recommendation`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: { capability, suggestedModel, reason },
        },
      );
      qc.setQueryData(['ai-health', workspace.id], res.health);
      void qc.invalidateQueries({ queryKey: ['workspace-detail', workspace.id] });
      showToast(`Updated ${capability} model to ${res.appliedModel}. Run verification to confirm!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply recommendation');
    }
  }

  const capabilitiesList = healthData?.capabilities ?? [];
  const hasFailedCaps = capabilitiesList.some((c) => c.status === 'FAILED');

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Multi-Provider Saved Profiles & Azure OpenAI Configuration */}
      <AzureMultiProviderPanel workspace={workspace} />

      {/* Main Configuration Form */}
      <form onSubmit={saveSettings} className="tazko-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
              ⚙️ Workspace & Multimodal AI Provider Settings
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Dynamic model discovery, independent capability routing, persisted health verification, and AES-256-GCM encrypted credentials.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={refreshingModels}
              onClick={refreshModels}
              className="px-3 py-2 rounded-xl text-xs font-bold border hover:bg-black/5 disabled:opacity-50 whitespace-nowrap"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              {refreshingModels ? 'Discovering...' : '↻ Refresh Available Models'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>

        {/* Workspace Profile & Budgets */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Workspace Name</label>
            <input className="w-full px-3 py-2 text-xs tazko-input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Daily AI Budget (USD)</label>
            <input type="number" step="0.25" min="0" className="w-full px-3 py-2 text-xs tazko-input" value={aiDailyBudgetUsd} onChange={(e) => setAiDailyBudgetUsd(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Monthly AI Budget (USD)</label>
            <input type="number" step="1" min="0" className="w-full px-3 py-2 text-xs tazko-input" value={aiMonthlyBudgetUsd} onChange={(e) => setAiMonthlyBudgetUsd(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Payment Account Details (Easypaisa / JazzCash / Bank for Bills & Wasooli)</label>
          <input className="w-full px-3 py-2 text-xs tazko-input" value={paymentAccountDetails} onChange={(e) => setPaymentAccountDetails(e.target.value)} />
        </div>

        {/* Provider & API Key Status Panel */}
        <div className="p-4 rounded-2xl border space-y-3" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
              Provider & Encrypted Credentials
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {modelsData?.discoveredAt
                ? `Last Model Refresh: ${new Date(modelsData.discoveredAt).toLocaleString()} (${discoveredModels.length} models)`
                : 'Models not refreshed yet'}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">AI Provider</label>
              <select
                className="w-full px-3 py-2 text-xs font-semibold tazko-input"
                value={aiProvider}
                onChange={(e) => {
                  const next = e.target.value as ProviderId;
                  setAiProvider(next);
                  const cap = capsData?.providers.find((p) => p.provider === next);
                  if (cap) {
                    setAiLightModel(cap.recommendedLightModel);
                    setAiHeavyModel(cap.recommendedHeavyModel);
                    setAiEmbeddingModel(cap.recommendedEmbeddingModel ?? '');
                    setAiEmbeddingDims(cap.recommendedEmbeddingDims ?? 768);
                  }
                }}
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic Claude</option>
                <option value="azure_openai">Azure OpenAI</option>
                <option value="openai_compatible">OpenAI-Compatible Endpoint</option>
                <option value="local">Local Model (Ollama / vLLM)</option>
              </select>
            </div>

            {(activeProviderMeta?.requiresBaseUrl || aiBaseUrl) && (
              <div>
                <label className="block text-xs font-semibold mb-1">API Base URL (SSRF-Protected)</label>
                <input
                  className="w-full px-3 py-2 text-xs tazko-input font-mono"
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder={aiProvider === 'local' ? 'http://127.0.0.1:11434/v1' : 'https://api.example.com/v1'}
                />
              </div>
            )}
          </div>

          {/* API Key Status Card */}
          <div className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <div className="space-y-0.5 text-xs">
              <div className="font-bold flex items-center gap-2">
                {wsDetail?.hasCustomAiApiKey ? (
                  <>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px]">API Key Configured</span>
                    {wsDetail.aiCredentialFingerprint && (
                      <code className="text-[11px] font-mono opacity-75">••••{wsDetail.aiCredentialFingerprint.slice(-6)}</code>
                    )}
                  </>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px]">Not Configured</span>
                )}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Last Successful Validation:{' '}
                <strong>{wsDetail?.aiLastValidatedAt ? new Date(wsDetail.aiLastValidatedAt).toLocaleString() : 'Not validated yet'}</strong>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setReplacingKey((r) => !r);
                  setConfirmRemoveKey(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold border border-indigo-300 text-indigo-700 hover:bg-indigo-50 whitespace-nowrap"
              >
                {wsDetail?.hasCustomAiApiKey ? 'Replace API Key' : '+ Add API Key'}
              </button>
              {wsDetail?.hasCustomAiApiKey && !confirmRemoveKey && (
                <button
                  type="button"
                  onClick={() => setConfirmRemoveKey(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-rose-200 text-rose-700 hover:bg-rose-50 whitespace-nowrap"
                >
                  Remove Key
                </button>
              )}
              {confirmRemoveKey && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={removeApiKey}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-rose-600 text-white whitespace-nowrap"
                  >
                    Confirm Remove
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveKey(false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>

          {(replacingKey || !wsDetail?.hasCustomAiApiKey) && (
            <div>
              <label className="block text-xs font-semibold mb-1">
                {wsDetail?.hasCustomAiApiKey ? 'New Provider API Key (replaces stored key on Save)' : 'Provider API Key (AES-256-GCM encrypted at rest; never exposed to browser)'}
              </label>
              <input
                type="password"
                autoComplete="off"
                className="w-full px-3 py-2 text-xs tazko-input font-mono"
                value={aiApiKey}
                onChange={(e) => setAiApiKey(e.target.value)}
                placeholder="Paste provider API key (AIza... / sk-...)"
              />
            </div>
          )}
        </div>

        {/* Independent Capability-Based Model Routing */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">🎯 Independent Capability Model Routing</h2>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Each task routes strictly to a capability-compatible model
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <SearchableModelSelect
              label="Economy / Light Model (Drafts & Summaries)"
              hint="Fast low-cost model for daily replies"
              value={aiLightModel}
              onChange={setAiLightModel}
              models={discoveredModels}
              filterCapability="text"
            />
            <SearchableModelSelect
              label="Reasoning / Heavy Model (Ask TAZKO)"
              hint="Deep reasoning & Chief of Staff analysis"
              value={aiHeavyModel}
              onChange={setAiHeavyModel}
              models={discoveredModels}
              filterCapability="text"
            />
            <SearchableModelSelect
              label="Structured Extraction Model"
              hint="Order & JSON schema extraction"
              value={aiStructuredModel}
              onChange={setAiStructuredModel}
              models={discoveredModels}
              filterCapability="structuredJson"
              allowInherit
              inheritLabel={`Inherit Economy (${aiLightModel})`}
            />
            <SearchableModelSelect
              label="Translation Model"
              hint="25-language inline translation"
              value={aiTranslationModel}
              onChange={setAiTranslationModel}
              models={discoveredModels}
              filterCapability="translation"
              allowInherit
              inheritLabel={`Inherit Economy (${aiLightModel})`}
            />
            <SearchableModelSelect
              label="Vision / OCR Model"
              hint="Receipts, rate lists & paper Khata"
              value={aiVisionModel}
              onChange={setAiVisionModel}
              models={discoveredModels}
              filterCapability="vision"
              allowInherit
              inheritLabel={`Inherit Heavy (${aiHeavyModel})`}
            />
            <SearchableModelSelect
              label="Audio / Transcription Model"
              hint="Urdu / Roman Urdu voice notes"
              value={aiAudioModel}
              onChange={setAiAudioModel}
              models={discoveredModels}
              filterCapability="audio"
              allowInherit
              inheritLabel={`Inherit Heavy (${aiHeavyModel})`}
            />
          </div>

          {/* Dedicated Embedding Model & Dimensions */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="sm:col-span-2">
              <SearchableModelSelect
                label="Semantic Embedding Model (Knowledge Base RAG — Dedicated)"
                hint="Dedicated embedContent / embeddings model (never routed to text chat models)"
                value={aiEmbeddingModel}
                onChange={setAiEmbeddingModel}
                models={discoveredModels}
                filterCapability="embeddings"
                placeholder="e.g. gemini-embedding-001"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Embedding Dimensions</label>
              <select
                className="w-full px-3 py-2 text-xs font-mono font-semibold tazko-input"
                value={aiEmbeddingDims}
                onChange={(e) => setAiEmbeddingDims(Number(e.target.value))}
              >
                <option value={768}>768d (Recommended — pgvector HNSW)</option>
                <option value={1536}>1536d (High precision — pgvector HNSW)</option>
                <option value={3072}>3072d (Full Gemini/OpenAI — Exact scan)</option>
              </select>
              <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Changing model/dims prompts controlled KB reindex
              </div>
            </div>
          </div>
        </div>

        {/* Model Retirement Fallback Policy & AI Firewall Toggle */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <label className="block text-xs font-semibold mb-1">Model Retirement & Fallback Policy</label>
            <select
              className="w-full px-3 py-2 text-xs font-semibold tazko-input"
              value={aiFallbackPolicy}
              onChange={(e) => setAiFallbackPolicy(e.target.value as typeof aiFallbackPolicy)}
            >
              <option value="MANUAL">Manual Approval Required (Recommended Default)</option>
              <option value="APPROVED_LIST">Automatic Within Approved Models</option>
              <option value="SAME_PROVIDER_BUDGET">Automatic Same Provider & Budget Tier</option>
              <option value="CROSS_PROVIDER_EXPLICIT">Cross-Provider Fallback (Explicitly Authorized)</option>
            </select>
          </div>
          <div className="flex items-center">
            <label className="flex items-center gap-2.5 text-xs font-semibold cursor-pointer p-2.5 rounded-xl border w-full" style={{ borderColor: 'var(--border-subtle)' }}>
              <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} />
              <span>Enable Workspace AI Processing (uncheck for full Workspace AI Firewall)</span>
            </label>
          </div>
        </div>
      </form>

      {/* Actionable Model Retirement Recommendations */}
      {healthData && healthData.recommendations.length > 0 && (
        <div className="tazko-card p-4 border-2 border-amber-400 bg-amber-50/70 text-amber-950 space-y-2">
          <div className="font-extrabold text-sm">🔄 Actionable Model Replacement Recommendations</div>
          <div className="space-y-2">
            {healthData.recommendations.map((rec, i) => (
              <div key={i} className="p-3 rounded-xl bg-white border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold">
                    {CAP_META[rec.capability as CapabilityKey]?.label ?? rec.capability}:{' '}
                    <code className="text-rose-700 line-through">{rec.failedModel}</code> →{' '}
                    <code className="text-emerald-700 font-extrabold">{rec.suggestedModel}</code>
                  </div>
                  <div className="opacity-80 mt-0.5">{rec.reason}</div>
                </div>
                <button
                  type="button"
                  onClick={() => applyRecommendation(rec.capability, rec.suggestedModel, rec.reason)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap"
                >
                  Apply {rec.suggestedModel}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6-Capability Live Verification Cards (Persisted in PostgreSQL!) */}
      <div className="tazko-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-base">🧪 Live 6-Capability Verification Suite (Persisted)</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {healthData ? healthData.headline : 'Loading persisted verification health...'} — Tests real text, JSON schema, EN→UR translation, synthetic PNG Vision OCR, WAV Audio & numeric vector embeddings independently.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasFailedCaps && (
              <button
                type="button"
                disabled={testingCap !== null}
                onClick={() => runCapabilityTest({ retryFailedOnly: true })}
                className="px-3 py-2 rounded-xl text-xs font-bold border border-amber-400 text-amber-900 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
              >
                {testingCap === 'failed' ? 'Retrying...' : '↻ Retry Failed'}
              </button>
            )}
            <button
              type="button"
              disabled={testingCap !== null}
              onClick={() => runCapabilityTest()}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
            >
              {testingCap === 'all' ? 'Testing 6 Capabilities...' : '🔌 Test All Capabilities'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {capabilitiesList.filter((c) => c.supported || c.capability === 'embeddings').map((c) => {
            const meta = CAP_META[c.capability];
            const isTesting = testingCap === 'all' || testingCap === c.capability || (testingCap === 'failed' && c.status === 'FAILED');
            const badgeStyle =
              isTesting
                ? 'bg-indigo-100 text-indigo-800'
                : c.status === 'PASSED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : c.status === 'FAILED'
                    ? 'bg-rose-100 text-rose-800'
                    : c.status === 'STALE'
                      ? 'bg-amber-100 text-amber-900'
                      : c.status === 'BLOCKED_FIREWALL' || c.status === 'BUDGET_EXCEEDED'
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-slate-100 text-slate-700';

            return (
              <div
                key={c.capability}
                data-testid={`cap-card-${c.capability}`}
                className="p-4 rounded-2xl border flex flex-col justify-between gap-2.5"
                style={{ borderColor: c.status === 'FAILED' ? '#fda4af' : 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-xs flex items-center gap-1.5">
                      <span>{meta.icon}</span>
                      <span>{meta.label}</span>
                    </div>
                    <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full whitespace-nowrap ${badgeStyle}`}>
                      {isTesting ? 'TESTING' : c.status}
                    </span>
                  </div>

                  <div className="text-[11px] font-mono truncate" style={{ color: 'var(--text-secondary)' }}>
                    Model: <strong>{c.testedModel ?? c.configuredModel ?? '—'}</strong>
                  </div>

                  <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    <span>Latency: {c.latencyMs != null ? `${c.latencyMs}ms` : '—'}</span>
                    <span>{c.verifiedAt ? new Date(c.verifiedAt).toLocaleTimeString() : 'Not tested'}</span>
                  </div>

                  <div className={`text-[11px] leading-snug break-words ${c.status === 'FAILED' ? 'text-rose-700 font-semibold' : ''}`} style={{ color: c.status === 'FAILED' ? undefined : 'var(--text-secondary)' }}>
                    {c.errorMessage || c.detail}
                  </div>

                  {expandedCap === c.capability && c.metadata && (
                    <pre className="p-2 rounded-lg text-[10px] font-mono overflow-x-auto bg-black/5 max-h-28">
                      {JSON.stringify(c.metadata, null, 2)}
                    </pre>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <button
                    type="button"
                    onClick={() => setExpandedCap((cur) => (cur === c.capability ? null : c.capability))}
                    className="text-[11px] font-semibold underline opacity-75 hover:opacity-100 whitespace-nowrap"
                  >
                    {expandedCap === c.capability ? 'Hide Details' : 'View Details'}
                  </button>
                  {c.supported && (
                    <button
                      type="button"
                      disabled={testingCap !== null}
                      onClick={() => runCapabilityTest({ capability: c.capability })}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold border bg-white/80 hover:bg-indigo-50 text-indigo-700 border-indigo-200 disabled:opacity-50 whitespace-nowrap"
                    >
                      {c.status === 'FAILED' ? '↻ Retry' : 'Test'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* AI Usage & Cost Analytics Dashboard */}
      {usageData && (
        <div className="tazko-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-extrabold text-base">📊 AI Usage, Tokens & Cost Dashboard</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {usageData.costDisclaimer}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Requests Today</div>
              <div className="text-lg font-extrabold font-mono mt-0.5">{usageData.today.requests}</div>
              <div className="text-[10px] text-emerald-700">✓ {usageData.today.successful} • ✕ {usageData.today.failed}</div>
            </div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Input Tokens</div>
              <div className="text-lg font-extrabold font-mono mt-0.5">{usageData.today.inputTokens.toLocaleString()}</div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Total: {usageData.totals.inputTokens.toLocaleString()}</div>
            </div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Output Tokens</div>
              <div className="text-lg font-extrabold font-mono mt-0.5">{usageData.today.outputTokens.toLocaleString()}</div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Total: {usageData.totals.outputTokens.toLocaleString()}</div>
            </div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Est. Today / Budget</div>
              <div className="text-base font-extrabold font-mono mt-0.5">${Number(usageData.today.estimatedCostUsd).toFixed(4)}</div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>of ${usageData.today.dailyBudgetUsd} daily</div>
            </div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Est. Month / Budget</div>
              <div className="text-base font-extrabold font-mono mt-0.5">${Number(usageData.month.estimatedCostUsd).toFixed(4)}</div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>of ${usageData.month.monthlyBudgetUsd} monthly</div>
            </div>
            <div className="p-3 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>Avg Latency</div>
              <div className="text-lg font-extrabold font-mono mt-0.5">{usageData.today.avgLatencyMs}ms</div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>All-time: {usageData.totals.avgLatencyMs}ms</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="overflow-x-auto">
              <div className="text-xs font-bold mb-1.5">Usage by Feature</div>
              <table className="w-full text-[11px] text-left">
                <thead className="border-b uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <tr><th className="py-1.5 pr-2">Feature</th><th className="py-1.5 pr-2">Reqs</th><th className="py-1.5 pr-2">Tokens</th><th className="py-1.5 pr-2">Est. Cost</th><th className="py-1.5">Avg ms</th></tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {usageData.byFeature.slice(0, 8).map((row) => (
                    <tr key={row.key}>
                      <td className="py-1.5 pr-2 font-mono">{row.key}</td>
                      <td className="py-1.5 pr-2">{row.requests}</td>
                      <td className="py-1.5 pr-2 font-mono">{(row.inputTokens + row.outputTokens).toLocaleString()}</td>
                      <td className="py-1.5 pr-2 font-mono">${row.estimatedCostUsd}</td>
                      <td className="py-1.5 font-mono">{row.avgLatencyMs}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto">
              <div className="text-xs font-bold mb-1.5">Usage by Model & Provider</div>
              <table className="w-full text-[11px] text-left">
                <thead className="border-b uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <tr><th className="py-1.5 pr-2">Model</th><th className="py-1.5 pr-2">Reqs (OK/Fail)</th><th className="py-1.5 pr-2">Est. Cost</th><th className="py-1.5">Avg ms</th></tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {usageData.byModel.slice(0, 8).map((row) => (
                    <tr key={row.key}>
                      <td className="py-1.5 pr-2 font-mono font-semibold">{row.key}</td>
                      <td className="py-1.5 pr-2">{row.requests} ({row.success}/{row.failed})</td>
                      <td className="py-1.5 pr-2 font-mono">${row.estimatedCostUsd}</td>
                      <td className="py-1.5 font-mono">{row.avgLatencyMs}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Pilot Setup & Onboarding Checklist History (Preserved in Settings so completed checklist never clutters the dashboard!) */}
      {checklistData && (
        <div data-testid="settings-pilot-checklist" className="tazko-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm">🚀 Pilot Setup &amp; Onboarding Checklist</h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {checklistData.liveExternalChannelsCount
                  ? `${checklistData.liveExternalChannelsCount} live external channel(s) connected.`
                  : 'Sandbox setup tracked separately from live WhatsApp/Telegram/Email credentials.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
                {checklistData.completedCount} / {checklistData.totalCount} completed
              </span>
              <button
                type="button"
                onClick={() => setChecklistExpanded((v) => !v)}
                className="px-2.5 py-1 rounded-lg border text-xs font-bold"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {checklistExpanded ? 'Collapse ▲' : 'Inspect Steps ▼'}
              </button>
            </div>
          </div>
          {checklistExpanded && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {checklistData.steps.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveView(s.targetView as Parameters<typeof setActiveView>[0])}
                  className={`text-left p-2.5 rounded-xl border text-xs transition ${
                    s.completed ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'hover:border-indigo-400'
                  }`}
                  style={{ borderColor: s.completed ? undefined : 'var(--border-subtle)' }}
                >
                  <div className="font-bold">
                    {s.completed ? '✅' : '⬜'} {s.id}. {s.title}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SaaS Subscription Plan Entitlements */}
      {entitlementsData && (
        <div className="tazko-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
    </div>
  );
}
