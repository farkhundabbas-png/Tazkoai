'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, wipeAllOfflineBriefingClientCaches, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellOff,
  Calendar,
  ChevronDown,
  ChevronUp,
  Cpu,
  Fingerprint,
  Link2,
  Lock,
  Mail,
  Mic,
  Plane,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiSettingsView } from '../AiSettingsView';
import {
  formatFriendlyMailError,
  type MailCalendarAccount,
  type MailEmailAccount,
  type MailSecurityAlert,
  type MailVaultItem,
} from './mail-utils';

type DnaCategory = 'profile' | 'accounts' | 'dna' | 'voice' | 'privacy' | 'advanced_ai';

interface VoicePrefs {
  spokenLanguage: string;
  transcriptScript: 'ROMAN_URDU' | 'URDU_SCRIPT' | 'ENGLISH' | 'HINDI_SCRIPT' | 'ORIGINAL';
  aiResponseLanguage: string;
  preferredVoice: string;
  assistantStyle: 'NATURAL_FRIENDLY' | 'PROFESSIONAL' | 'EXECUTIVE';
  responseVerbosity: 'CONCISE' | 'BALANCED' | 'DETAILED';
  speakingSpeed: number;
  approvalMode: 'VISUAL_ONLY' | 'VOICE_SCOPED' | 'BOTH';
}

interface OfflineCachePayload {
  optInEnabled: boolean;
  cached: boolean;
  expired: boolean;
  expiresAt: string | null;
  spokenScript?: string | null;
  audioStatus?: 'READY' | 'UNAVAILABLE';
  audioUnavailableReason?: string | null;
  audio?: {
    base64: string;
    mimeType: string;
    source: string;
    provider?: string;
    model?: string;
    voice?: string;
    language?: string;
    durationSec: number;
  } | null;
}

export function MailDnaView({
  workspace,
  currentUserId = 'anon',
  userName,
  allWorkspaces = [],
}: {
  workspace: WorkspaceSummary;
  currentUserId?: string;
  userName?: string;
  allWorkspaces?: WorkspaceSummary[];
}) {
  const { showToast, language, setLanguage, setActiveWorkspaceId, setActiveView } = useUiStore();
  const qc = useQueryClient();

  const [activeCategory, setActiveCategory] = useState<DnaCategory>('profile');
  const [advancedExpanded, setAdvancedExpanded] = useState(false);

  // Profile state
  const browserTz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'Asia/Karachi';
  const authoritativeTz = workspace.timezone || 'Asia/Karachi';
  const [savingTz, setSavingTz] = useState(false);
  const [workingHours, setWorkingHours] = useState('09:00 – 18:00');
  const [briefingTime, setBriefingTime] = useState('08:30');
  const [quietHours, setQuietHours] = useState('22:00 – 07:00');
  const [creatingPrivateWs, setCreatingPrivateWs] = useState(false);

  const existingPrivateWorkspace = allWorkspaces.find(
    (w) => w.isPersonalPrivate && (!w.ownerUserId || w.ownerUserId === currentUserId),
  );

  // Communication DNA form
  const [dnaGreeting, setDnaGreeting] = useState('Dear');
  const [dnaClosing, setDnaClosing] = useState('Best regards');
  const [dnaFormality, setDnaFormality] = useState<'CASUAL' | 'FRIENDLY' | 'BALANCED' | 'PROFESSIONAL' | 'EXECUTIVE_FORMAL'>('PROFESSIONAL');
  const [dnaLength, setDnaLength] = useState<'VERY_SHORT' | 'CONCISE' | 'MODERATE' | 'DETAILED'>('CONCISE');
  const [dnaLang, setDnaLang] = useState('en');
  const [dnaEmoji, setDnaEmoji] = useState<'NONE' | 'MINIMAL' | 'MODERATE'>('NONE');
  const [recEmail, setRecEmail] = useState('');
  const [recName, setRecName] = useState('');
  const [recCategory, setRecCategory] = useState('VIP_CLIENT');

  // Offline briefing cache (strictly private, per user & workspace, auto-expiry)
  const offlineStorageKey = `tazko_offline_briefing_v2:${currentUserId}:${workspace.id}`;
  const [localOfflineCache, setLocalOfflineCache] = useState<{
    audioStatus: 'READY' | 'UNAVAILABLE';
    audioUnavailableReason?: string | null;
    spokenScript?: string | null;
    audio?: OfflineCachePayload['audio'];
    expiresAt: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(offlineStorageKey);
      if (!raw) {
        setLocalOfflineCache(null);
        return;
      }
      const parsed = JSON.parse(raw) as {
        ownerUserId?: string;
        workspaceId?: string;
        expiresAt?: string;
        spokenScript?: string | null;
        audioUnavailableReason?: string | null;
        audio?: OfflineCachePayload['audio'];
      };
      const expired = !parsed.expiresAt || new Date(parsed.expiresAt).getTime() < Date.now();
      if (expired || parsed.ownerUserId !== currentUserId || parsed.workspaceId !== workspace.id) {
        window.localStorage.removeItem(offlineStorageKey);
        setLocalOfflineCache(null);
        return;
      }
      const hasRealAudio = Boolean(parsed.audio?.base64 && parsed.audio.source === 'PROVIDER_TTS');
      setLocalOfflineCache({
        audioStatus: hasRealAudio ? 'READY' : 'UNAVAILABLE',
        audioUnavailableReason: parsed.audioUnavailableReason ?? null,
        spokenScript: parsed.spokenScript ?? null,
        audio: hasRealAudio ? parsed.audio : null,
        expiresAt: parsed.expiresAt!,
      });
    } catch {
      setLocalOfflineCache(null);
    }
  }, [offlineStorageKey, currentUserId, workspace.id]);

  // Queries
  const { data: emailAccountsData } = useQuery({
    queryKey: ['email-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: MailEmailAccount[] }>(`/api/v1/workspaces/${workspace.id}/email/accounts`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: calAccountsData } = useQuery({
    queryKey: ['exec-calendar-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: MailCalendarAccount[] }>(`/api/v1/workspaces/${workspace.id}/calendar/accounts`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: dnaData } = useQuery({
    queryKey: ['comm-dna', workspace.id],
    queryFn: () =>
      apiFetch<{
        profiles: Array<{
          id: string;
          channel: string;
          greetingStyle: string;
          closingStyle: string;
          formality: string;
          messageLength: string;
          preferredLanguage: string;
          emojiUsage: string;
          status: string;
        }>;
      }>(`/api/v1/workspaces/${workspace.id}/communication/dna`, { workspaceId: workspace.id }),
  });

  const { data: recipientsData } = useQuery({
    queryKey: ['comm-recipients', workspace.id],
    queryFn: () =>
      apiFetch<{
        recipients: Array<{ id: string; emailOrHandle: string; displayName: string; category: string; isVip: boolean }>;
      }>(`/api/v1/workspaces/${workspace.id}/communication/recipients`, { workspaceId: workspace.id }),
  });

  const { data: voicePrefsData } = useQuery({
    queryKey: ['voice-preferences', workspace.id],
    queryFn: () =>
      apiFetch<{ preferences: VoicePrefs }>(`/api/v1/workspaces/${workspace.id}/voice/preferences`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: voiceCaps } = useQuery({
    queryKey: ['voice-capabilities', workspace.id],
    queryFn: () =>
      apiFetch<{
        realtimeAvailable?: boolean;
        ttsAvailable?: boolean;
        ttsStatus?: 'READY' | 'CONFIGURED_UNVERIFIED' | 'FAILED' | 'NOT_CONFIGURED';
        ttsReason?: string;
        activeProvider?: string;
        notice?: string;
      }>(`/api/v1/workspaces/${workspace.id}/voice/capabilities`, { workspaceId: workspace.id }),
  });

  const { data: offlineCache } = useQuery({
    queryKey: ['exec-offline-cache', workspace.id],
    queryFn: () =>
      apiFetch<OfflineCachePayload>(`/api/v1/workspaces/${workspace.id}/executive-mail/offline-cache`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: securityAlerts } = useQuery({
    queryKey: ['exec-security-alerts', workspace.id],
    queryFn: () =>
      apiFetch<{ alerts: MailSecurityAlert[] }>(`/api/v1/workspaces/${workspace.id}/executive-mail/security-alerts`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: screenerData } = useQuery({
    queryKey: ['exec-screener', workspace.id],
    queryFn: () =>
      apiFetch<{
        firstTimeSenders: Array<{ senderEmail: string; senderName: string | null; latestSubject: string; isNewsletter: boolean }>;
        noiseNewsletters: Array<{ senderEmail: string; latestSubject: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/executive-mail/screener`, { workspaceId: workspace.id }),
  });

  const { data: vaultData } = useQuery({
    queryKey: ['exec-vault', workspace.id, 'ALL'],
    queryFn: () =>
      apiFetch<{ count: number; items: MailVaultItem[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/vault?category=ALL`,
        { workspaceId: workspace.id },
      ),
  });

  const [voiceDraft, setVoiceDraft] = useState<Partial<VoicePrefs>>({});
  const effectiveVoice: VoicePrefs = {
    spokenLanguage: voiceDraft.spokenLanguage ?? voicePrefsData?.preferences?.spokenLanguage ?? 'ur',
    transcriptScript: voiceDraft.transcriptScript ?? voicePrefsData?.preferences?.transcriptScript ?? 'ROMAN_URDU',
    aiResponseLanguage: voiceDraft.aiResponseLanguage ?? voicePrefsData?.preferences?.aiResponseLanguage ?? 'ur',
    preferredVoice: voiceDraft.preferredVoice ?? voicePrefsData?.preferences?.preferredVoice ?? 'alloy',
    assistantStyle: voiceDraft.assistantStyle ?? voicePrefsData?.preferences?.assistantStyle ?? 'NATURAL_FRIENDLY',
    responseVerbosity: voiceDraft.responseVerbosity ?? voicePrefsData?.preferences?.responseVerbosity ?? 'CONCISE',
    speakingSpeed: voiceDraft.speakingSpeed ?? voicePrefsData?.preferences?.speakingSpeed ?? 1.0,
    approvalMode: voiceDraft.approvalMode ?? voicePrefsData?.preferences?.approvalMode ?? 'BOTH',
  };

  // Actions
  async function updateWorkspaceTimezone(nextTz: string) {
    setSavingTz(true);
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: { timezone: nextTz },
      });
      await qc.invalidateQueries({ queryKey: ['me'] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-avail', workspace.id] });
      showToast(`Timezone updated to ${nextTz} (synced across Profile & Calendar).`);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not update timezone.'));
    } finally {
      setSavingTz(false);
    }
  }

  async function openOrCreatePrivatePersonalWorkspace() {
    if (existingPrivateWorkspace) {
      setActiveWorkspaceId(existingPrivateWorkspace.id);
      setActiveView('mail_talk');
      showToast(`Opened your existing private space (${existingPrivateWorkspace.name}).`);
      return;
    }
    setCreatingPrivateWs(true);
    try {
      const res = await apiFetch<{
        workspace: { id: string; name: string };
        reused?: boolean;
        message?: string;
      }>('/api/v1/workspaces', {
        method: 'POST',
        body: {
          name: `${userName?.split(' ')[0] || 'My'} Private Mail`,
          mode: 'PERSONAL_MAIL',
          businessCategory: 'PERSONAL',
          defaultLanguage: language,
          timezone: browserTz || authoritativeTz,
        },
      });
      await qc.invalidateQueries({ queryKey: ['me'] });
      if (res.workspace?.id) {
        setActiveWorkspaceId(res.workspace.id);
        setActiveView('mail_talk');
      }
      showToast(
        res.message ??
          (res.reused
            ? 'Opened your existing private personal workspace.'
            : 'Dedicated private personal workspace created.'),
      );
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not open private workspace.'));
    } finally {
      setCreatingPrivateWs(false);
    }
  }

  async function saveDna(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/communication/dna`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          channel: 'EMAIL',
          greetingStyle: dnaGreeting,
          closingStyle: dnaClosing,
          formality: dnaFormality,
          messageLength: dnaLength,
          preferredLanguage: dnaLang,
          emojiUsage: dnaEmoji,
          approveImmediately: true,
        },
      });
      void qc.invalidateQueries({ queryKey: ['comm-dna', workspace.id] });
      showToast('Communication DNA saved.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not save Communication DNA.'));
    }
  }

  async function saveRecipient(e: React.FormEvent) {
    e.preventDefault();
    if (!recEmail.trim() || !recName.trim()) return;
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/communication/recipients`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          emailOrHandle: recEmail.trim(),
          displayName: recName.trim(),
          category: recCategory,
          formality: 'EXECUTIVE_FORMAL',
        },
      });
      setRecEmail('');
      setRecName('');
      void qc.invalidateQueries({ queryKey: ['comm-recipients', workspace.id] });
      showToast('Recipient preference saved.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not save recipient.'));
    }
  }

  async function saveVoicePreferences(patch?: Partial<VoicePrefs>) {
    const payload = { ...effectiveVoice, ...(patch ?? {}) };
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/voice/preferences`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: payload,
      });
      void qc.invalidateQueries({ queryKey: ['voice-preferences', workspace.id] });
      showToast('Voice & approval preferences saved.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not save voice preferences.'));
    }
  }

  async function toggleOfflineCache(optInEnabled: boolean) {
    try {
      const res = await apiFetch<OfflineCachePayload & { ownerUserId?: string; briefing?: unknown }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/offline-cache`,
        { method: 'POST', workspaceId: workspace.id, body: { optInEnabled, ttlMinutes: 240 } },
      );
      if (typeof window !== 'undefined') {
        wipeAllOfflineBriefingClientCaches();
        if (optInEnabled && res.briefing && res.expiresAt) {
          const hasRealAudio = Boolean(res.audio?.base64 && res.audio.source === 'PROVIDER_TTS');
          window.localStorage.setItem(
            offlineStorageKey,
            JSON.stringify({
              ownerUserId: res.ownerUserId ?? currentUserId,
              workspaceId: workspace.id,
              expiresAt: res.expiresAt,
              briefing: res.briefing,
              spokenScript: res.spokenScript,
              audioStatus: hasRealAudio ? 'READY' : 'UNAVAILABLE',
              audioUnavailableReason: res.audioUnavailableReason ?? null,
              audio: hasRealAudio ? res.audio : null,
            }),
          );
          setLocalOfflineCache({
            audioStatus: hasRealAudio ? 'READY' : 'UNAVAILABLE',
            audioUnavailableReason: res.audioUnavailableReason ?? null,
            spokenScript: res.spokenScript ?? null,
            audio: hasRealAudio ? res.audio : null,
            expiresAt: res.expiresAt,
          });
        } else {
          setLocalOfflineCache(null);
        }
      }
      void qc.invalidateQueries({ queryKey: ['exec-offline-cache', workspace.id] });
      showToast(
        optInEnabled
          ? res.audioStatus === 'READY'
            ? 'Private offline spoken briefing ready for 4 hours.'
            : 'Private text briefing cached. Spoken offline audio requires a TTS deployment.'
          : 'Offline briefing cache wiped.',
      );
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Unable to update offline briefing cache.'));
    }
  }

  async function toggleMailboxAi(account: MailEmailAccount) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts/${account.id}`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: { aiProcessingAllowed: !(account.aiProcessingAllowed ?? true) },
      });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      showToast('Mailbox AI permission updated.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not update mailbox privacy setting.'));
    }
  }

  async function removeEmailAccount(accountId: string) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts/${accountId}`, {
        method: 'DELETE',
        workspaceId: workspace.id,
      });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      showToast('Mailbox disconnected.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not remove mailbox.'));
    }
  }

  async function decideSender(senderEmail: string, decision: 'APPROVED' | 'MUTED_NOISE' | 'BLOCKED') {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/executive-mail/screener/decide`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { senderEmail, decision },
      });
      void qc.invalidateQueries({ queryKey: ['exec-screener', workspace.id] });
      showToast(`Sender rule updated (${decision.replace(/_/g, ' ').toLowerCase()}).`);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not update sender rule.'));
    }
  }

  async function runSafeUnsubscribe(senderEmail: string) {
    try {
      const res = await apiFetch<{ notice: string }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/screener/unsubscribe`,
        { method: 'POST', workspaceId: workspace.id, body: { senderEmail, confirmUnsubscribe: true } },
      );
      void qc.invalidateQueries({ queryKey: ['exec-screener', workspace.id] });
      showToast(res.notice);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Unsubscribe unavailable for this sender.'));
    }
  }

  const categories: Array<{ id: DnaCategory; label: string; description: string; icon: typeof User }> = [
    { id: 'profile', label: 'Personal Profile', description: 'Identity, language & private space', icon: User },
    { id: 'accounts', label: 'Connected Accounts', description: 'Mailboxes & calendars', icon: Link2 },
    { id: 'dna', label: 'Communication DNA', description: 'Writing tone, signatures & VIPs', icon: Fingerprint },
    { id: 'voice', label: 'Voice Preferences', description: 'Language, voice & briefings', icon: Mic },
    { id: 'privacy', label: 'Privacy & Security', description: 'Offline cache, alerts & vault', icon: Shield },
    { id: 'advanced_ai', label: 'Advanced AI Settings', description: 'Providers, models & TTS setup', icon: Cpu },
  ];

  const emailAccounts = emailAccountsData?.accounts ?? [];
  const calAccounts = calAccountsData?.accounts ?? [];
  const isOfflineCached = Boolean(offlineCache?.cached || localOfflineCache);
  const activeOfflineAudio =
    offlineCache?.audio?.source === 'PROVIDER_TTS'
      ? offlineCache.audio
      : localOfflineCache?.audio?.source === 'PROVIDER_TTS'
        ? localOfflineCache.audio
        : null;
  const offlineScript = offlineCache?.spokenScript ?? localOfflineCache?.spokenScript ?? null;
  const offlineUnavailableMessage = formatFriendlyMailError(
    offlineCache?.audioUnavailableReason ?? localOfflineCache?.audioUnavailableReason ?? null,
    'Offline spoken audio is not active yet. Configure an Azure OpenAI or OpenAI text-to-speech deployment under Advanced AI Settings.',
  );

  return (
    <div data-testid="mail-dna-control-center" className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
          My DNA &amp; Personal Controls
        </h1>
        <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
          Shape how TAZKO speaks, writes, protects your privacy, and connects to your personal accounts.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Category Navigation (6 clean sections) */}
        <aside className="lg:col-span-4 xl:col-span-3 flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {categories.map((cat) => {
            const Icon = cat.icon;
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                data-testid={`dna-category-${cat.id}`}
                onClick={() => setActiveCategory(cat.id)}
                className={`flex items-center gap-3 px-3.5 py-3 rounded-2xl border text-left transition shrink-0 lg:shrink min-h-[48px] ${
                  active ? 'border-indigo-500 shadow-xs' : 'hover:border-indigo-300'
                }`}
                style={{
                  background: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                  borderColor: active ? undefined : 'var(--border-subtle)',
                }}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-600' : ''}`} />
                <div className="min-w-0">
                  <div className="text-xs font-bold whitespace-nowrap lg:whitespace-normal">{cat.label}</div>
                  <div className="text-[11px] hidden lg:block truncate" style={{ color: 'var(--text-muted)' }}>
                    {cat.description}
                  </div>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Active Category Content */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4 min-w-0">
          {/* 1. PERSONAL PROFILE */}
          {activeCategory === 'profile' && (
            <section
              className="rounded-3xl border p-6 space-y-5"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-extrabold text-base">Personal Profile</h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    Your personal workspace settings, language, and schedule boundaries.
                  </p>
                </div>
                {workspace.isPersonalPrivate && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700">
                    <Lock className="w-3 h-3" />
                    <span>Private Space</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1">Display Name</label>
                  <input
                    type="text"
                    readOnly
                    value={userName || workspace.name}
                    className="w-full px-3 py-2 text-sm tazko-input opacity-80"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Interface Language</label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  >
                    <option value="ur">Roman Urdu / Urdu</option>
                    <option value="en">English</option>
                    <option value="ar">Arabic</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Timezone (Profile &amp; Calendar)</label>
                  <select
                    data-testid="dna-timezone-select"
                    disabled={savingTz}
                    value={authoritativeTz}
                    onChange={(e) => void updateWorkspaceTimezone(e.target.value)}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  >
                    {Array.from(
                      new Set([
                        authoritativeTz,
                        browserTz,
                        'Asia/Dubai',
                        'Asia/Karachi',
                        'Asia/Riyadh',
                        'Europe/London',
                        'America/New_York',
                        'America/Los_Angeles',
                        'Asia/Singapore',
                        'UTC',
                      ]),
                    )
                      .filter(Boolean)
                      .map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Working Hours</label>
                  <input
                    type="text"
                    value={workingHours}
                    onChange={(e) => setWorkingHours(e.target.value)}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  />
                </div>
              </div>

              {!workspace.isPersonalPrivate && (
                <div
                  className="p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-indigo-600" />
                      <span>
                        {existingPrivateWorkspace
                          ? `Your private personal space is ready (${existingPrivateWorkspace.name})`
                          : 'Need a strictly private personal workspace?'}
                      </span>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {existingPrivateWorkspace
                        ? 'Switch directly into your existing isolated personal workspace without creating duplicates.'
                        : 'Create one isolated personal space that never shares emails, calendars, or credentials with business teams.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="open-or-create-private-ws-btn"
                    disabled={creatingPrivateWs}
                    onClick={() => void openOrCreatePrivatePersonalWorkspace()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shrink-0 disabled:opacity-60"
                  >
                    {creatingPrivateWs
                      ? 'Opening...'
                      : existingPrivateWorkspace
                        ? 'Open My Private Space'
                        : 'Create Private Space'}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 2. CONNECTED ACCOUNTS */}
          {activeCategory === 'accounts' && (
            <section
              className="rounded-3xl border p-6 space-y-5"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <h2 className="font-extrabold text-base">Connected Accounts</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Review every connected mailbox and calendar, sync status, and privacy scope.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                  <Mail className="w-3.5 h-3.5" />
                  <span>Email Accounts ({emailAccounts.length})</span>
                </div>
                {emailAccounts.length === 0 ? (
                  <p className="text-xs p-4 rounded-2xl border" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    No email accounts connected yet. Open Smart Inbox to connect Gmail, Outlook, or IMAP/SMTP.
                  </p>
                ) : (
                  emailAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {acc.displayName}{' '}
                          <span className="font-normal" style={{ color: 'var(--text-muted)' }}>
                            ({acc.emailAddress || acc.provider})
                          </span>
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {acc.ownershipScope === 'PRIVATE_USER' ? 'Private mailbox' : 'Shared workspace mailbox'} ·{' '}
                          {acc.lastSyncedAt ? `Synced ${new Date(acc.lastSyncedAt).toLocaleString()}` : acc.status}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeEmailAccount(acc.id)}
                        aria-label={`Disconnect ${acc.displayName}`}
                        className="p-2 rounded-xl text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Calendars ({calAccounts.length})</span>
                </div>
                {calAccounts.length === 0 ? (
                  <p className="text-xs p-4 rounded-2xl border" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    No calendars connected yet. Open Calendar to connect Google Calendar or Outlook.
                  </p>
                ) : (
                  calAccounts.map((c) => (
                    <div
                      key={c.id}
                      className="p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">{c.displayName}</div>
                        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {c.provider === 'GOOGLE_CALENDAR' ? 'Google Calendar' : 'Outlook Calendar'} ·{' '}
                          {c.status === 'CONNECTED' ? 'Live' : 'Local test mode'} · {c.timezone}
                        </div>
                      </div>
                      <RefreshCw className="w-3.5 h-3.5 opacity-60" />
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          {/* 3. COMMUNICATION DNA */}
          {activeCategory === 'dna' && (
            <div className="space-y-4">
              <form
                onSubmit={saveDna}
                className="rounded-3xl border p-6 space-y-4"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <h2 className="font-extrabold text-base">Communication DNA</h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    TAZKO applies your tone, greeting style, and signature automatically when drafting emails.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Greeting Style</label>
                    <input
                      type="text"
                      value={dnaGreeting}
                      onChange={(e) => setDnaGreeting(e.target.value)}
                      className="w-full px-3 py-2 text-sm tazko-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Sign-Off / Closing</label>
                    <input
                      type="text"
                      value={dnaClosing}
                      onChange={(e) => setDnaClosing(e.target.value)}
                      className="w-full px-3 py-2 text-sm tazko-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Formality</label>
                    <select
                      value={dnaFormality}
                      onChange={(e) => setDnaFormality(e.target.value as typeof dnaFormality)}
                      className="w-full px-3 py-2 text-sm tazko-input"
                    >
                      <option value="CASUAL">Warm &amp; Casual</option>
                      <option value="FRIENDLY">Friendly</option>
                      <option value="BALANCED">Balanced</option>
                      <option value="PROFESSIONAL">Professional</option>
                      <option value="EXECUTIVE_FORMAL">Executive Formal</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Preferred Length</label>
                    <select
                      value={dnaLength}
                      onChange={(e) => setDnaLength(e.target.value as typeof dnaLength)}
                      className="w-full px-3 py-2 text-sm tazko-input"
                    >
                      <option value="VERY_SHORT">Very Short</option>
                      <option value="CONCISE">Concise</option>
                      <option value="MODERATE">Moderate</option>
                      <option value="DETAILED">Detailed</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Default Email Language</label>
                    <select
                      value={dnaLang}
                      onChange={(e) => setDnaLang(e.target.value)}
                      className="w-full px-3 py-2 text-sm tazko-input"
                    >
                      <option value="en">English</option>
                      <option value="ur">Roman Urdu / Urdu</option>
                      <option value="ar">Arabic</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Emoji Usage</label>
                    <select
                      value={dnaEmoji}
                      onChange={(e) => setDnaEmoji(e.target.value as typeof dnaEmoji)}
                      className="w-full px-3 py-2 text-sm tazko-input"
                    >
                      <option value="NONE">None (Recommended for email)</option>
                      <option value="MINIMAL">Minimal</option>
                      <option value="MODERATE">Moderate</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {(dnaData?.profiles.length ?? 0) > 0 ? `${dnaData!.profiles.length} saved style profile(s)` : 'Ready to save'}
                  </span>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                  >
                    Save Communication DNA
                  </button>
                </div>
              </form>

              {/* VIP Contacts & Recipient Tone Preferences */}
              <form
                onSubmit={saveRecipient}
                className="rounded-3xl border p-6 space-y-3.5"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <h3 className="font-extrabold text-sm">VIP Contacts &amp; Recipient Preferences</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={recName}
                    onChange={(e) => setRecName(e.target.value)}
                    placeholder="Contact name"
                    className="px-3 py-2 text-xs tazko-input"
                  />
                  <input
                    type="email"
                    value={recEmail}
                    onChange={(e) => setRecEmail(e.target.value)}
                    placeholder="email@company.com"
                    className="px-3 py-2 text-xs tazko-input"
                  />
                  <select
                    value={recCategory}
                    onChange={(e) => setRecCategory(e.target.value)}
                    className="px-3 py-2 text-xs tazko-input"
                  >
                    <option value="VIP_CLIENT">VIP Client</option>
                    <option value="SENIOR_MANAGEMENT">Executive / Board</option>
                    <option value="PARTNER">Partner / Legal</option>
                    <option value="FAMILY">Personal / Family</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl border text-xs font-bold hover:border-indigo-400"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  + Save Recipient Preference
                </button>
                {(recipientsData?.recipients.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {recipientsData!.recipients.map((r) => (
                      <span
                        key={r.id}
                        className="px-3 py-1 rounded-full text-xs border"
                        style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                      >
                        <strong>{r.displayName}</strong> · {r.category.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                )}
              </form>
            </div>
          )}

          {/* 4. VOICE PREFERENCES */}
          {activeCategory === 'voice' && (
            <section
              className="rounded-3xl border p-6 space-y-5"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <h2 className="font-extrabold text-base">Voice Preferences</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Customize conversation language, transcript script, voice personality, and briefing schedule.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1">Spoken Language</label>
                  <select
                    value={effectiveVoice.spokenLanguage}
                    onChange={(e) => setVoiceDraft((d) => ({ ...d, spokenLanguage: e.target.value }))}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  >
                    <option value="ur">Urdu / Roman Urdu</option>
                    <option value="en">English</option>
                    <option value="ar">Arabic</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Transcript Script</label>
                  <select
                    value={effectiveVoice.transcriptScript}
                    onChange={(e) =>
                      setVoiceDraft((d) => ({
                        ...d,
                        transcriptScript: e.target.value as VoicePrefs['transcriptScript'],
                      }))
                    }
                    className="w-full px-3 py-2 text-sm tazko-input"
                  >
                    <option value="ROMAN_URDU">Roman Urdu (Latin)</option>
                    <option value="ENGLISH">English</option>
                    <option value="URDU_SCRIPT">Urdu Script</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Assistant Voice</label>
                  <select
                    value={effectiveVoice.preferredVoice}
                    onChange={(e) => setVoiceDraft((d) => ({ ...d, preferredVoice: e.target.value }))}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  >
                    <option value="alloy">Alloy (Warm &amp; Clear)</option>
                    <option value="coral">Coral (Expressive)</option>
                    <option value="shimmer">Shimmer (Calm)</option>
                    <option value="verse">Verse (Executive)</option>
                    <option value="sage">Sage (Steady)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Conversation Tone</label>
                  <select
                    value={effectiveVoice.assistantStyle}
                    onChange={(e) =>
                      setVoiceDraft((d) => ({
                        ...d,
                        assistantStyle: e.target.value as VoicePrefs['assistantStyle'],
                      }))
                    }
                    className="w-full px-3 py-2 text-sm tazko-input"
                  >
                    <option value="NATURAL_FRIENDLY">Natural &amp; Warm</option>
                    <option value="PROFESSIONAL">Professional</option>
                    <option value="EXECUTIVE">Crisp Executive</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Speaking Speed ({effectiveVoice.speakingSpeed.toFixed(2)}x)
                  </label>
                  <input
                    type="range"
                    min={0.85}
                    max={1.2}
                    step={0.05}
                    value={effectiveVoice.speakingSpeed}
                    onChange={(e) => setVoiceDraft((d) => ({ ...d, speakingSpeed: Number(e.target.value) }))}
                    className="w-full accent-indigo-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Morning Briefing Time</label>
                  <input
                    type="time"
                    value={briefingTime}
                    onChange={(e) => setBriefingTime(e.target.value)}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Quiet Hours</label>
                  <input
                    type="text"
                    value={quietHours}
                    onChange={(e) => setQuietHours(e.target.value)}
                    className="w-full px-3 py-2 text-sm tazko-input"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => void saveVoicePreferences()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                >
                  Save Voice Preferences
                </button>
              </div>
            </section>
          )}

          {/* 5. PRIVACY & SECURITY (Offline Cache moved cleanly here from Talk!) */}
          {activeCategory === 'privacy' && (
            <div className="space-y-4">
              {/* Approval & Isolation Policy */}
              <section
                className="rounded-3xl border p-6 space-y-4"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-extrabold text-base">Privacy &amp; Approval Controls</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Private mailboxes stay isolated to your account and never send messages without explicit approval.
                    </p>
                  </div>
                  <Lock className="w-5 h-5 text-indigo-600 shrink-0" />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Outbound Approval Requirement</label>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ['VISUAL_ONLY', 'Visual Button Only'],
                        ['VOICE_SCOPED', 'Scoped Voice Confirmation'],
                        ['BOTH', 'Both Visual & Scoped Voice'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setVoiceDraft((d) => ({ ...d, approvalMode: mode }));
                          void saveVoicePreferences({ approvalMode: mode });
                        }}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-semibold ${
                          effectiveVoice.approvalMode === mode ? 'bg-indigo-600 text-white border-indigo-600' : ''
                        }`}
                        style={effectiveVoice.approvalMode === mode ? undefined : { borderColor: 'var(--border-subtle)' }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {emailAccounts.length > 0 && (
                  <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="text-xs font-bold">AI Reading Permission Per Mailbox</div>
                    {emailAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex items-center justify-between gap-2 p-3 rounded-2xl border text-xs"
                        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                      >
                        <span className="font-semibold truncate">{acc.displayName}</span>
                        <button
                          type="button"
                          onClick={() => void toggleMailboxAi(acc)}
                          className={`px-3 py-1 rounded-full text-[11px] font-bold ${
                            acc.aiProcessingAllowed !== false
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {acc.aiProcessingAllowed !== false ? 'AI Allowed' : 'AI Paused'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Private Offline Spoken Briefing Cache */}
              <section
                data-testid="offline-cache-card"
                className="rounded-3xl border p-6 space-y-3.5"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-extrabold text-sm flex items-center gap-1.5">
                      <Plane className="w-4 h-4 text-indigo-600" />
                      <span>Private Offline Spoken Briefing Cache</span>
                    </h3>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                      Opt-in 4-hour private briefing cache for flights and offline listening. Automatically wipes when you sign out or switch workspaces.
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                      isOfflineCached ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isOfflineCached ? 'Active (4h)' : 'Off by default'}
                  </span>
                </div>

                <div>
                  <button
                    type="button"
                    data-testid="toggle-offline-cache-btn"
                    onClick={() => void toggleOfflineCache(!offlineCache?.optInEnabled)}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                  >
                    {offlineCache?.optInEnabled ? 'Wipe & Disable Offline Cache' : 'Enable & Cache Offline Briefing'}
                  </button>
                </div>

                {isOfflineCached &&
                  (activeOfflineAudio?.base64 ? (
                    <div
                      data-testid="offline-audio-player-box"
                      className="p-3.5 rounded-2xl border space-y-2"
                      style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <Volume2 className="w-4 h-4 text-indigo-600" />
                          <span>Spoken briefing cached privately</span>
                        </span>
                        {offlineCache?.expiresAt && (
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            Expires {new Date(offlineCache.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                      <audio
                        data-testid="offline-briefing-audio"
                        controls
                        className="w-full h-9"
                        src={`data:${activeOfflineAudio.mimeType};base64,${activeOfflineAudio.base64}`}
                      />
                      {offlineScript && (
                        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {offlineScript}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div
                      data-testid="offline-audio-unavailable"
                      className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50/80 text-amber-950 text-xs space-y-2"
                    >
                      <div className="font-bold flex items-center gap-1.5">
                        <VolumeX className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>Text briefing cached privately · Spoken audio needs TTS setup</span>
                      </div>
                      <p className="leading-relaxed">{offlineUnavailableMessage}</p>
                      {offlineScript && (
                        <div className="p-2.5 rounded-xl bg-white/90 border border-amber-200 text-slate-800">
                          {offlineScript}
                        </div>
                      )}
                    </div>
                  ))}
              </section>

              {/* Security Alerts, Screener & Personal Vault */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <section
                  data-testid="dna-security-alerts-card"
                  className="rounded-3xl border p-5 space-y-3"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-sm flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-rose-600" />
                      <span>Security Alerts</span>
                    </h3>
                    {emailAccounts.length === 0 ? (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                        Mailbox required
                      </span>
                    ) : (
                      <span className="text-xs font-bold">{securityAlerts?.alerts.length ?? 0}</span>
                    )}
                  </div>
                  {emailAccounts.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Connect a mailbox in Smart Inbox to scan inbound emails for impersonation and suspicious payment-change risks.
                    </p>
                  ) : (securityAlerts?.alerts.length ?? 0) === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      No impersonation or suspicious payment-change alerts detected across your connected mailboxes.
                    </p>
                  ) : (
                    securityAlerts!.alerts.slice(0, 3).map((a) => (
                      <div
                        key={a.threadId + a.alertType}
                        className="p-3 rounded-2xl border border-rose-200 bg-rose-50/70 text-rose-950 text-xs space-y-0.5"
                      >
                        <div className="font-bold">{a.subject}</div>
                        <div>{a.explanation}</div>
                      </div>
                    ))
                  )}
                </section>

                <section
                  data-testid="dna-screener-vault-card"
                  className="rounded-3xl border p-5 space-y-3"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-sm flex items-center gap-1.5">
                      <BellOff className="w-4 h-4 text-indigo-600" />
                      <span>Sender Screener &amp; Vault</span>
                    </h3>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {emailAccounts.length === 0 ? 'Mailbox required' : `${vaultData?.count ?? 0} vault records`}
                    </span>
                  </div>
                  {emailAccounts.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Connect a mailbox in Smart Inbox to screen first-time senders, filter newsletters, and extract bills &amp; travel bookings.
                    </p>
                  ) : (screenerData?.firstTimeSenders.length ?? 0) === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      No unscreened first-time senders waiting. Local Mute and RFC 8058 Safe Unsubscribe are tracked separately.
                    </p>
                  ) : (
                    screenerData!.firstTimeSenders.slice(0, 3).map((s) => (
                      <div
                        key={s.senderEmail}
                        className="p-2.5 rounded-xl border text-xs space-y-1.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="font-semibold truncate">{s.senderEmail}</div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void decideSender(s.senderEmail, 'APPROVED')}
                            className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold text-[11px]"
                          >
                            Allow
                          </button>
                          <button
                            type="button"
                            onClick={() => void decideSender(s.senderEmail, 'MUTED_NOISE')}
                            className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold text-[11px]"
                          >
                            Mute Locally
                          </button>
                          {s.isNewsletter && (
                            <button
                              type="button"
                              onClick={() => void runSafeUnsubscribe(s.senderEmail)}
                              className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold text-[11px]"
                            >
                              Safe Unsubscribe
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </section>
              </div>
            </div>
          )}

          {/* 6. ADVANCED AI SETTINGS (Collapsible progressive disclosure) */}
          {activeCategory === 'advanced_ai' && (
            <section
              className="rounded-3xl border p-6 space-y-4"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-1">
                <h2 className="font-extrabold text-base">Advanced AI &amp; Speech Providers</h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Your assistant clearly distinguishes live conversational voice from offline spoken briefing generation.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div
                  data-testid="dna-realtime-status-card"
                  className="p-3.5 rounded-2xl border space-y-1"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Live Realtime Voice</span>
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {voiceCaps?.realtimeAvailable
                      ? 'Ready for live voice conversations'
                      : workspace.isPersonalPrivate
                        ? 'Not configured in this private workspace yet. Open Provider Profiles below to add your credentials (business workspace keys are never shared automatically).'
                        : 'Connect Azure OpenAI Realtime or Gemini below'}
                  </div>
                </div>
                <div
                  data-testid="dna-tts-status-card"
                  className="p-3.5 rounded-2xl border space-y-1"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Offline Spoken TTS</span>
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {voiceCaps?.ttsStatus === 'READY'
                      ? 'Verified TTS deployment ready for offline briefings'
                      : voiceCaps?.ttsReason ||
                        'Not configured — optional: deploy and configure a TTS model (e.g. tts-1) under Provider Profiles below.'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                data-testid="dna-toggle-advanced-ai-btn"
                onClick={() => setAdvancedExpanded((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-3 rounded-2xl border text-xs font-bold hover:border-indigo-400"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <span>{advancedExpanded ? 'Hide Provider Profiles & Model Routing' : 'Open Provider Profiles & Model Routing'}</span>
                {advancedExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {advancedExpanded && (
                <div className="pt-2">
                  <AiSettingsView workspace={workspace} />
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
