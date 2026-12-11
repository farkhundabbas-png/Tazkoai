'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

type ProviderId = 'gemini' | 'azure_openai' | 'openai' | 'anthropic' | 'openai_compatible' | 'local';

interface SavedProviderProfile {
  id: string;
  provider: ProviderId;
  displayName: string;
  enabled: boolean;
  isPrimary: boolean;
  isApprovedFallback: boolean;
  endpoint: string | null;
  region: string | null;
  apiVersion: string | null;
  authMethod: 'API_KEY' | 'ENTRA_ID';
  hasCredentials: boolean;
  credentialFingerprint: string | null;
  lightModel: string | null;
  heavyModel: string | null;
  structuredModel: string | null;
  translationModel: string | null;
  visionModel: string | null;
  audioModel: string | null;
  embeddingModel: string | null;
  embeddingDims: number;
  ttsModel: string | null;
  ttsVoice: string | null;
  realtimeModel: string | null;
  dailyBudgetUsd: string;
  monthlyBudgetUsd: string;
  lastValidatedAt: string | null;
}

const PROVIDER_LIST: Array<{ id: ProviderId; label: string; icon: string; badge: string }> = [
  { id: 'gemini', label: 'Google Gemini', icon: '✨', badge: '6 Capabilities' },
  { id: 'azure_openai', label: 'Azure OpenAI', icon: '☁️', badge: '8 Capabilities + Realtime Voice' },
  { id: 'openai', label: 'OpenAI', icon: '🤖', badge: '8 Capabilities + Realtime Voice' },
  { id: 'anthropic', label: 'Anthropic Claude', icon: '🧠', badge: 'Text + Vision' },
  { id: 'openai_compatible', label: 'OpenAI-Compatible', icon: '🔌', badge: 'Custom HTTPS' },
  { id: 'local', label: 'Local (Ollama/vLLM)', icon: '💻', badge: 'Self-Hosted' },
];

export function AzureMultiProviderPanel({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [editingProvider, setEditingProvider] = useState<ProviderId | null>(null);
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('eastus2');
  const [apiVersion, setApiVersion] = useState('2024-10-21');
  const [authMethod, setAuthMethod] = useState<'API_KEY' | 'ENTRA_ID'>('API_KEY');
  const [apiKey, setApiKey] = useState('');
  const [entraTenantId, setEntraTenantId] = useState('');
  const [entraClientId, setEntraClientId] = useState('');
  const [entraClientSecret, setEntraClientSecret] = useState('');
  const [lightModel, setLightModel] = useState('gpt-4o-mini');
  const [heavyModel, setHeavyModel] = useState('gpt-4o');
  const [structuredModel, setStructuredModel] = useState('');
  const [translationModel, setTranslationModel] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [audioModel, setAudioModel] = useState('whisper');
  const [embeddingModel, setEmbeddingModel] = useState('text-embedding-3-small');
  const [embeddingDims, setEmbeddingDims] = useState(1536);
  const [ttsModel, setTtsModel] = useState('tts-1');
  const [ttsVoice, setTtsVoice] = useState('alloy');
  const [realtimeModel, setRealtimeModel] = useState('gpt-realtime');
  const [isApprovedFallback, setIsApprovedFallback] = useState(false);
  const [dailyBudgetUsd, setDailyBudgetUsd] = useState('2.00');
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState('50.00');
  const [saving, setSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [profileTestResults, setProfileTestResults] = useState<Record<string, { status: string; testedModel: string | null; detail: string; latencyMs: number }> | null>(null);
  const [showAzureGuide, setShowAzureGuide] = useState(false);

  const { data } = useQuery({
    queryKey: ['ai-profiles', workspace.id],
    queryFn: () =>
      apiFetch<{ primaryProvider: string; profiles: SavedProviderProfile[] }>(
        `/api/v1/workspaces/${workspace.id}/ai/profiles`,
        { workspaceId: workspace.id },
      ),
  });

  const profiles = data?.profiles ?? [];
  const profileByProvider = new Map(profiles.map((p) => [p.provider, p]));

  function openEditor(provider: ProviderId) {
    const existing = profileByProvider.get(provider);
    setEditingProvider(provider);
    setProfileTestResults(null);
    setApiKey('');
    setEntraTenantId('');
    setEntraClientId('');
    setEntraClientSecret('');
    setEndpoint(existing?.endpoint ?? (provider === 'azure_openai' ? '' : provider === 'local' ? 'http://127.0.0.1:11434/v1' : ''));
    setRegion(existing?.region ?? 'eastus2');
    setApiVersion(existing?.apiVersion ?? (provider === 'azure_openai' ? '2024-10-21' : ''));
    setAuthMethod(existing?.authMethod ?? 'API_KEY');
    setLightModel(existing?.lightModel ?? (provider === 'azure_openai' ? 'gpt-4o-mini' : provider === 'gemini' ? 'gemini-3.5-flash-lite' : 'gpt-4.1-mini'));
    setHeavyModel(existing?.heavyModel ?? (provider === 'azure_openai' ? 'gpt-4o' : provider === 'gemini' ? 'gemini-3.5-flash' : 'gpt-4.1'));
    setStructuredModel(existing?.structuredModel ?? '');
    setTranslationModel(existing?.translationModel ?? '');
    setVisionModel(existing?.visionModel ?? '');
    setAudioModel(existing?.audioModel ?? (provider === 'azure_openai' ? 'whisper' : provider === 'openai' ? 'whisper-1' : ''));
    setEmbeddingModel(existing?.embeddingModel ?? (provider === 'gemini' ? 'gemini-embedding-001' : 'text-embedding-3-small'));
    setEmbeddingDims(existing?.embeddingDims ?? (provider === 'gemini' ? 768 : 1536));
    setTtsModel(existing?.ttsModel ?? (provider === 'azure_openai' ? 'tts-1' : provider === 'openai' ? 'gpt-4o-mini-tts' : ''));
    setTtsVoice(existing?.ttsVoice ?? 'alloy');
    setRealtimeModel(existing?.realtimeModel ?? (provider === 'azure_openai' || provider === 'openai' ? 'gpt-realtime' : ''));
    setIsApprovedFallback(Boolean(existing?.isApprovedFallback));
    setDailyBudgetUsd(existing?.dailyBudgetUsd ?? '2.00');
    setMonthlyBudgetUsd(existing?.monthlyBudgetUsd ?? '50.00');
  }

  async function saveProfile(setAsPrimary = false) {
    if (!editingProvider) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/profiles/${editingProvider}`, {
        method: 'PUT',
        workspaceId: workspace.id,
        body: {
          setAsPrimary,
          isApprovedFallback,
          endpoint: endpoint.trim() || null,
          region: region.trim() || null,
          apiVersion: apiVersion.trim() || null,
          authMethod,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(entraTenantId.trim() ? { entraTenantId: entraTenantId.trim() } : {}),
          ...(entraClientId.trim() ? { entraClientId: entraClientId.trim() } : {}),
          ...(entraClientSecret.trim() ? { entraClientSecret: entraClientSecret.trim() } : {}),
          lightModel: lightModel.trim() || null,
          heavyModel: heavyModel.trim() || null,
          structuredModel: structuredModel.trim() || null,
          translationModel: translationModel.trim() || null,
          visionModel: visionModel.trim() || null,
          audioModel: audioModel.trim() || null,
          embeddingModel: embeddingModel.trim() || null,
          embeddingDims: Number(embeddingDims) || 768,
          ttsModel: ttsModel.trim() || null,
          ttsVoice: ttsVoice.trim() || 'alloy',
          realtimeModel: realtimeModel.trim() || null,
          dailyBudgetUsd: Number(dailyBudgetUsd),
          monthlyBudgetUsd: Number(monthlyBudgetUsd),
        },
      });
      setApiKey('');
      setEntraClientSecret('');
      showToast(
        setAsPrimary
          ? `${editingProvider} saved & enabled as Primary Provider (other saved profiles preserved)!`
          : `${editingProvider} profile saved (existing Gemini profile preserved)!`,
      );
      void qc.invalidateQueries({ queryKey: ['ai-profiles', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['workspace-detail', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['ai-health', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['voice-caps', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save provider profile');
    } finally {
      setSaving(false);
    }
  }

  async function testProfile(provider: ProviderId) {
    setTestingProvider(provider);
    try {
      const res = await apiFetch<{ results: Record<string, { status: string; testedModel: string | null; detail: string; latencyMs: number }> }>(
        `/api/v1/workspaces/${workspace.id}/ai/profiles/${provider}/test-capabilities`,
        { method: 'POST', workspaceId: workspace.id, body: {} },
      );
      setProfileTestResults(res.results);
      const passed = Object.values(res.results).filter((r) => r.status === 'PASSED').length;
      showToast(`${provider} capability verification complete: ${passed} passed`);
      void qc.invalidateQueries({ queryKey: ['ai-health', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['ai-profiles', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Profile test failed');
    } finally {
      setTestingProvider(null);
    }
  }

  async function setPrimary(provider: ProviderId) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/profiles/${provider}`, {
        method: 'PUT',
        workspaceId: workspace.id,
        body: { setAsPrimary: true },
      });
      showToast(`Primary provider switched to ${provider} (previous provider profile preserved)!`);
      void qc.invalidateQueries({ queryKey: ['ai-profiles', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['workspace-detail', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['ai-health', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to switch primary provider');
    }
  }

  async function disconnectProfile(provider: ProviderId) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/ai/profiles/${provider}`, {
        method: 'DELETE',
        workspaceId: workspace.id,
      });
      if (editingProvider === provider) setEditingProvider(null);
      showToast(`${provider} profile disconnected`);
      void qc.invalidateQueries({ queryKey: ['ai-profiles', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Disconnect failed');
    }
  }

  return (
    <div data-testid="multi-provider-profiles-card" className="tazko-card p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-extrabold text-base">☁️ Multi-Provider Profiles & Azure OpenAI (Realtime Voice Ready)</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Save Google Gemini and Azure OpenAI side-by-side without overwriting credentials. Assign independent deployments for Economy, Heavy, Vision, Audio, Embeddings, TTS &amp; Realtime Voice.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAzureGuide((v) => !v)}
          className="px-3 py-1.5 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 whitespace-nowrap"
        >
          {showAzureGuide ? 'Hide Azure Portal Guide' : '📘 Azure Portal Setup Guide'}
        </button>
      </div>

      {showAzureGuide && (
        <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-indigo-950 text-xs space-y-1.5">
          <div className="font-extrabold">Microsoft Azure OpenAI / Foundry Setup Checklist</div>
          <ol className="list-decimal list-inside space-y-1">
            <li>Open <strong>portal.azure.com</strong> or <strong>ai.azure.com</strong> → select your Azure OpenAI / AI Services resource.</li>
            <li>Copy the <strong>Endpoint</strong> (<code>https://&lt;your-resource&gt;.openai.azure.com</code>) and <strong>API Key</strong> (or Service Principal for Microsoft Entra ID).</li>
            <li>Check <strong>Deployments</strong> and note your exact custom <strong>Deployment Names</strong> (Azure routes by deployment name, e.g. <code>gpt-4o-mini</code>, <code>gpt-4o</code>, <code>whisper</code>, <code>text-embedding-3-small</code>, <code>tts-1</code>, <code>gpt-realtime</code>).</li>
            <li>Click <strong>Configure</strong> on <strong>Azure OpenAI</strong> below — your existing Google Gemini profile stays 100% preserved!</li>
          </ol>
        </div>
      )}

      {/* Provider Profile Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {PROVIDER_LIST.map((p) => {
          const saved = profileByProvider.get(p.id);
          const isPrimary = saved?.isPrimary || data?.primaryProvider === p.id;
          return (
            <div
              key={p.id}
              data-testid={`provider-profile-${p.id}`}
              className="p-3.5 rounded-2xl border flex flex-col justify-between gap-2.5"
              style={{
                borderColor: isPrimary ? '#6366f1' : 'var(--border-subtle)',
                background: 'var(--bg-subtle)',
              }}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <span>{p.icon}</span>
                    <span>{p.label}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {isPrimary && (
                      <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">
                        PRIMARY
                      </span>
                    )}
                    {saved?.isApprovedFallback && !isPrimary && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900">
                        FALLBACK
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {p.badge}
                </div>
                <div className="text-[11px] font-semibold">
                  {saved?.hasCredentials ? (
                    <span className="text-emerald-700">
                      ✅ Configured {saved.credentialFingerprint ? `(•••${saved.credentialFingerprint.slice(-4)})` : ''}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>⚪ Not Configured</span>
                  )}
                </div>
                {saved?.endpoint && (
                  <div className="text-[10px] font-mono truncate opacity-75">{saved.endpoint}</div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => openEditor(p.id)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap"
                >
                  {saved?.hasCredentials ? 'Edit' : 'Configure'}
                </button>
                {saved?.hasCredentials && (
                  <button
                    type="button"
                    disabled={testingProvider === p.id}
                    onClick={() => testProfile(p.id)}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-white/80 text-indigo-700 border-indigo-200 whitespace-nowrap"
                  >
                    {testingProvider === p.id ? 'Testing...' : 'Test'}
                  </button>
                )}
                {saved?.hasCredentials && !isPrimary && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPrimary(p.id)}
                      className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-emerald-50 text-emerald-800 border-emerald-200 whitespace-nowrap"
                    >
                      Set Primary
                    </button>
                    <button
                      type="button"
                      onClick={() => disconnectProfile(p.id)}
                      className="px-2 py-1 rounded-lg text-[11px] font-bold text-rose-700 whitespace-nowrap"
                    >
                      Disconnect
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Dedicated Azure OpenAI / Multi-Provider Profile Editor */}
      {editingProvider && (
        <div
          data-testid="provider-profile-editor"
          className="p-4 rounded-2xl border-2 border-indigo-400 space-y-4"
          style={{ background: 'var(--bg-surface)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-extrabold text-sm">
              Configure {PROVIDER_LIST.find((p) => p.id === editingProvider)?.label} Profile
              {editingProvider === 'azure_openai' && ' (Deployment Names & Realtime Voice)'}
            </h3>
            <button type="button" onClick={() => setEditingProvider(null)} className="text-xs font-bold">
              ✕ Close
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {(editingProvider === 'azure_openai' || editingProvider === 'openai_compatible' || editingProvider === 'local') && (
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">
                  {editingProvider === 'azure_openai' ? 'Azure Resource Endpoint (HTTPS)' : 'API Endpoint URL'}
                </label>
                <input
                  className="w-full px-3 py-2 tazko-input font-mono text-xs"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder={
                    editingProvider === 'azure_openai'
                      ? 'https://my-tazko-openai.openai.azure.com'
                      : 'https://api.example.com/v1'
                  }
                />
              </div>
            )}
            {editingProvider === 'azure_openai' && (
              <>
                <div>
                  <label className="block font-semibold mb-1">Azure Region</label>
                  <input className="w-full px-3 py-2 tazko-input text-xs" value={region} onChange={(e) => setRegion(e.target.value)} placeholder="eastus2 / swedencentral" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">API Version</label>
                  <input className="w-full px-3 py-2 tazko-input font-mono text-xs" value={apiVersion} onChange={(e) => setApiVersion(e.target.value)} placeholder="2024-10-21" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Authentication Method</label>
                  <select className="w-full px-3 py-2 tazko-input text-xs font-semibold" value={authMethod} onChange={(e) => setAuthMethod(e.target.value as 'API_KEY' | 'ENTRA_ID')}>
                    <option value="API_KEY">Azure API Key (`api-key`)</option>
                    <option value="ENTRA_ID">Microsoft Entra ID (OAuth2)</option>
                  </select>
                </div>
              </>
            )}
          </div>

          {/* Credentials */}
          {authMethod === 'ENTRA_ID' && editingProvider === 'azure_openai' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Entra Tenant ID</label>
                <input className="w-full px-3 py-2 tazko-input font-mono text-xs" value={entraTenantId} onChange={(e) => setEntraTenantId(e.target.value)} placeholder="xxxxxxxx-xxxx-..." />
              </div>
              <div>
                <label className="block font-semibold mb-1">Entra Client ID</label>
                <input className="w-full px-3 py-2 tazko-input font-mono text-xs" value={entraClientId} onChange={(e) => setEntraClientId(e.target.value)} placeholder="xxxxxxxx-xxxx-..." />
              </div>
              <div>
                <label className="block font-semibold mb-1">Entra Client Secret (Encrypted)</label>
                <input type="password" className="w-full px-3 py-2 tazko-input font-mono text-xs" value={entraClientSecret} onChange={(e) => setEntraClientSecret(e.target.value)} placeholder="Leave blank to keep stored" />
              </div>
            </div>
          ) : (
            <div className="text-xs">
              <label className="block font-semibold mb-1">
                {editingProvider === 'azure_openai' ? 'Azure OpenAI API Key (AES-256-GCM encrypted — leave blank to keep stored)' : 'Provider API Key (AES-256-GCM encrypted)'}
              </label>
              <input
                type="password"
                autoComplete="off"
                className="w-full px-3 py-2 tazko-input font-mono text-xs"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste secret key..."
              />
            </div>
          )}

          {/* 9 Independent Deployment / Model Names */}
          <div className="space-y-2">
            <div className="text-xs font-bold">
              {editingProvider === 'azure_openai'
                ? 'Azure Deployment Names (use your exact Azure deployment names for each capability)'
                : 'Independent Capability Models'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div><label className="block text-[11px] font-semibold mb-0.5">Economy Deployment</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={lightModel} onChange={(e) => setLightModel(e.target.value)} /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Heavy Reasoning</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={heavyModel} onChange={(e) => setHeavyModel(e.target.value)} /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Structured JSON (opt)</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={structuredModel} onChange={(e) => setStructuredModel(e.target.value)} placeholder="Inherit Economy" /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Translation (opt)</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={translationModel} onChange={(e) => setTranslationModel(e.target.value)} placeholder="Inherit Economy" /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Vision / OCR (opt)</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={visionModel} onChange={(e) => setVisionModel(e.target.value)} placeholder="Inherit Heavy" /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Audio / Whisper STT</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={audioModel} onChange={(e) => setAudioModel(e.target.value)} /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Embeddings Deployment</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={embeddingModel} onChange={(e) => setEmbeddingModel(e.target.value)} /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Text-to-Speech (TTS)</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={ttsModel} onChange={(e) => setTtsModel(e.target.value)} placeholder="tts-1 / gpt-4o-mini-tts" /></div>
              <div><label className="block text-[11px] font-semibold mb-0.5">Realtime Voice (WebRTC)</label><input className="w-full px-2.5 py-1.5 tazko-input font-mono text-xs" value={realtimeModel} onChange={(e) => setRealtimeModel(e.target.value)} placeholder="gpt-realtime" /></div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input type="checkbox" checked={isApprovedFallback} onChange={(e) => setIsApprovedFallback(e.target.checked)} />
              Explicitly approve as fallback provider (never transfers data unless enabled)
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => saveProfile(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold border border-indigo-300 text-indigo-700 hover:bg-indigo-50 whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'Save Profile (Keep Current Primary)'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => saveProfile(true)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                Save &amp; Enable as Primary
              </button>
            </div>
          </div>

          {profileTestResults && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {Object.entries(profileTestResults).map(([cap, r]) => (
                <div key={cap} className="p-2 rounded-xl border" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
                  <div className="font-bold uppercase text-[10px]">{cap}</div>
                  <div className={`font-mono font-extrabold ${r.status === 'PASSED' ? 'text-emerald-700' : r.status === 'FAILED' ? 'text-rose-700' : 'opacity-70'}`}>
                    {r.status}
                  </div>
                  <div className="text-[10px] opacity-80 line-clamp-2">{r.detail}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
