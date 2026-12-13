'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

export interface AiCapabilityHealthItem {
  capability: 'text' | 'structuredJson' | 'translation' | 'vision' | 'audio' | 'embeddings' | 'tts' | 'realtime';
  supported: boolean;
  configuredModel: string | null;
  testedModel: string | null;
  status: string;
  latencyMs: number | null;
  verifiedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  detail: string;
  metadata: Record<string, unknown> | null;
  recommendations: Array<{
    capability: string;
    failedModel: string;
    suggestedModel: string;
    reason: string;
    requiresReindex?: boolean;
    costTier: string;
  }>;
  freshness: 'FRESH' | 'AGING' | 'STALE' | 'UNVERIFIED';
}

export interface AiHealthSnapshot {
  workspaceId: string;
  workspaceName: string;
  overallStatus:
    | 'AI_ACTIVE'
    | 'AI_PARTIALLY_ACTIVE'
    | 'AI_NOT_CONFIGURED'
    | 'AI_CONNECTION_FAILED'
    | 'AI_DISABLED'
    | 'AI_BUDGET_EXHAUSTED'
    | 'AI_RATE_LIMITED'
    | 'AI_VERIFICATION_REQUIRED';
  headline: string;
  passedCount: number;
  failedCount: number;
  totalSupported: number;
  aiEnabled: boolean;
  provider: string;
  providerDisplayName: string;
  configVersion: number;
  credentials: {
    configured: boolean;
    customWorkspaceKey: boolean;
    fingerprint: string | null;
    lastValidatedAt: string | null;
  };
  models: {
    lightModel: string;
    heavyModel: string;
    structuredModel: string | null;
    translationModel: string | null;
    visionModel: string | null;
    audioModel: string | null;
    embeddingModel: string | null;
    embeddingDims: number;
  };
  fallbackPolicy: string;
  capabilities: AiCapabilityHealthItem[];
  usage: {
    todayRequests: number;
    todaySpendUsd: number;
    dailyBudgetUsd: number;
    monthSpendUsd: number;
    monthlyBudgetUsd: number;
    budgetExceeded: boolean;
  };
  lastVerificationAt: string | null;
  lastModelRefreshAt: string | null;
  discoveredModelCount: number;
  recentError: {
    capability: string;
    code: string | null;
    message: string | null;
    at: string | null;
  } | null;
  recommendations: Array<{
    capability: string;
    failedModel: string;
    suggestedModel: string;
    reason: string;
    requiresReindex?: boolean;
    costTier: string;
  }>;
}

const CAP_SHORT_LABEL: Record<string, string> = {
  text: 'Text',
  structuredJson: 'JSON',
  translation: 'Translate',
  vision: 'Vision',
  audio: 'Audio',
  embeddings: 'Embed',
  tts: 'TTS',
  realtime: 'Realtime',
};

function getStatusVisual(health: AiHealthSnapshot | undefined) {
  if (!health) {
    return {
      icon: '◌',
      shortLabel: 'AI Status',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      dotClass: 'bg-slate-400',
    };
  }
  switch (health.overallStatus) {
    case 'AI_ACTIVE':
      return {
        icon: '✓',
        shortLabel: `AI Active (${health.passedCount}/${health.totalSupported})`,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dotClass: 'bg-emerald-500',
      };
    case 'AI_PARTIALLY_ACTIVE':
      return {
        icon: '◐',
        shortLabel: `AI Partially Active — ${health.passedCount}/${health.totalSupported}`,
        badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
        dotClass: 'bg-amber-500',
      };
    case 'AI_CONNECTION_FAILED':
      return {
        icon: '✕',
        shortLabel: 'AI Connection Failed',
        badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
        dotClass: 'bg-rose-500',
      };
    case 'AI_DISABLED':
      return {
        icon: '🔒',
        shortLabel: 'AI Disabled',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
        dotClass: 'bg-slate-500',
      };
    case 'AI_BUDGET_EXHAUSTED':
      return {
        icon: '⚠',
        shortLabel: 'AI Budget Exhausted',
        badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
        dotClass: 'bg-rose-500',
      };
    case 'AI_RATE_LIMITED':
      return {
        icon: '⏱',
        shortLabel: 'AI Rate Limited',
        badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
        dotClass: 'bg-amber-500',
      };
    case 'AI_VERIFICATION_REQUIRED':
      return {
        icon: '◌',
        shortLabel: 'AI Verification Required',
        badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
        dotClass: 'bg-indigo-500',
      };
    case 'AI_NOT_CONFIGURED':
    default:
      return {
        icon: '○',
        shortLabel: 'AI Not Configured',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
        dotClass: 'bg-slate-400',
      };
  }
}

export function AiHealthIndicator({ workspace }: { workspace: WorkspaceSummary }) {
  const { setActiveView, showToast } = useUiStore();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const canConfigure = ['SUPER_ADMIN', 'OWNER', 'ADMIN'].includes(workspace.role);

  const { data: health, isLoading } = useQuery({
    queryKey: ['ai-health', workspace.id],
    queryFn: () =>
      apiFetch<AiHealthSnapshot>(`/api/v1/workspaces/${workspace.id}/ai/health`, {
        workspaceId: workspace.id,
      }),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  async function recheckConnection() {
    if (!canConfigure || rechecking) return;
    setRechecking(true);
    try {
      const res = await apiFetch<{ health: AiHealthSnapshot }>(
        `/api/v1/workspaces/${workspace.id}/ai/test-capabilities`,
        { method: 'POST', workspaceId: workspace.id, body: {} },
      );
      qc.setQueryData(['ai-health', workspace.id], res.health);
      void qc.invalidateQueries({ queryKey: ['ai-usage', workspace.id] });
      showToast(res.health.headline);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI health recheck failed');
    } finally {
      setRechecking(false);
    }
  }

  const visual = getStatusVisual(health);
  const isDukan = workspace.mode === 'DUKAN';
  const dukanSimpleLabel = !health
    ? 'AI'
    : health.overallStatus === 'AI_ACTIVE'
      ? 'AI Ready'
      : health.overallStatus === 'AI_PARTIALLY_ACTIVE'
        ? 'AI Partial'
        : health.overallStatus === 'AI_DISABLED'
          ? 'AI Off'
          : 'AI Setup';
  const budgetPct =
    health && health.usage.dailyBudgetUsd > 0
      ? Math.min(100, Math.round((health.usage.todaySpendUsd / health.usage.dailyBudgetUsd) * 100))
      : 0;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="ai-health-indicator"
        aria-expanded={open}
        aria-label={health?.headline ?? 'AI Health Status'}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${visual.badgeClass}`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${visual.dotClass}`} aria-hidden="true" />
        <span aria-hidden="true">{visual.icon}</span>
        <span className="hidden sm:inline">{isLoading ? 'Checking AI...' : isDukan ? dukanSimpleLabel : visual.shortLabel}</span>
        <span className="sm:hidden">
          {isDukan ? dukanSimpleLabel : health ? `AI ${health.passedCount}/${health.totalSupported}` : 'AI'}
        </span>
      </button>

      {open && health && (
        <div
          data-testid="ai-health-popover"
          role="dialog"
          aria-label="Workspace AI Health Details"
          className="fixed sm:absolute right-3 sm:right-0 top-14 sm:top-11 z-50 w-[calc(100vw-24px)] sm:w-96 rounded-2xl border shadow-2xl p-4 space-y-3"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--text-muted)' }}>
                {health.workspaceName}
              </div>
              <div className="font-extrabold text-sm leading-snug mt-0.5">{health.headline}</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs font-bold px-1.5 py-0.5 rounded hover:bg-black/5 shrink-0"
              aria-label="Close AI health popover"
            >
              ✕
            </button>
          </div>

          {/* Provider & Credentials */}
          <div
            className="p-2.5 rounded-xl border text-xs space-y-1"
            style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>Active Provider</span>
              <span className="font-bold">{health.providerDisplayName}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>Credentials</span>
              <span className="font-semibold">
                {health.credentials.configured
                  ? `✅ Configured${health.credentials.fingerprint ? ` (•••${health.credentials.fingerprint.slice(-4)})` : ''}`
                  : '⚪ Not Configured'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>Last Verified</span>
              <span className="font-mono text-[11px]">
                {health.lastVerificationAt ? new Date(health.lastVerificationAt).toLocaleString() : 'Never'}
              </span>
            </div>
          </div>

          {/* Active Models */}
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="p-2 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div style={{ color: 'var(--text-muted)' }}>Economy</div>
              <div className="font-mono font-bold truncate" title={health.models.lightModel}>{health.models.lightModel}</div>
            </div>
            <div className="p-2 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div style={{ color: 'var(--text-muted)' }}>Heavy</div>
              <div className="font-mono font-bold truncate" title={health.models.heavyModel}>{health.models.heavyModel}</div>
            </div>
            <div className="p-2 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div style={{ color: 'var(--text-muted)' }}>Vision / Audio</div>
              <div className="font-mono font-bold truncate" title={`${health.models.visionModel ?? '—'} / ${health.models.audioModel ?? '—'}`}>
                {health.models.visionModel ?? '—'}
              </div>
            </div>
            <div className="p-2 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
              <div style={{ color: 'var(--text-muted)' }}>Embedding</div>
              <div className="font-mono font-bold truncate" title={health.models.embeddingModel ?? 'None'}>
                {health.models.embeddingModel ? `${health.models.embeddingModel} (${health.models.embeddingDims}d)` : 'None'}
              </div>
            </div>
          </div>

          {/* 6-Capability Matrix */}
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
              Capability Verification ({health.passedCount}/{health.totalSupported})
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-[11px]">
              {health.capabilities.filter((c) => c.supported).map((c) => {
                const pill =
                  c.status === 'PASSED'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : c.status === 'FAILED'
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : c.status === 'STALE'
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200';
                const sym = c.status === 'PASSED' ? '✓' : c.status === 'FAILED' ? '✕' : c.status === 'STALE' ? '↻' : '•';
                return (
                  <div key={c.capability} className={`px-2 py-1 rounded-lg border font-semibold flex items-center justify-between gap-1 ${pill}`}>
                    <span>{CAP_SHORT_LABEL[c.capability] ?? c.capability}</span>
                    <span>{sym}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Daily Usage vs Budget */}
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--text-muted)' }}>Today&apos;s Est. Usage ({health.usage.todayRequests} req)</span>
              <span className="font-mono font-bold">
                ${health.usage.todaySpendUsd.toFixed(4)} / ${health.usage.dailyBudgetUsd.toFixed(2)}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full overflow-hidden bg-slate-200">
              <div
                className={`h-full rounded-full ${budgetPct >= 90 ? 'bg-rose-500' : budgetPct >= 70 ? 'bg-amber-500' : 'bg-indigo-600'}`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          {/* Recent Sanitized Error */}
          {health.recentError && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-[11px] space-y-0.5">
              <div className="font-bold">
                ⚠️ Recent Error ({CAP_SHORT_LABEL[health.recentError.capability] ?? health.recentError.capability}
                {health.recentError.code ? ` • ${health.recentError.code}` : ''})
              </div>
              <div className="break-words">{health.recentError.message}</div>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setActiveView('settings');
              }}
              className="flex-1 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap"
            >
              ⚙️ Open AI Settings
            </button>
            {canConfigure && (
              <button
                type="button"
                disabled={rechecking || !health.aiEnabled || !health.credentials.configured}
                onClick={recheckConnection}
                className="px-3 py-2 rounded-xl text-xs font-bold border hover:bg-black/5 disabled:opacity-50 whitespace-nowrap"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                {rechecking ? 'Testing...' : '↻ Recheck AI'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
