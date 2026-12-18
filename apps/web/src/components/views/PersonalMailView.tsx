'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, wipeAllOfflineBriefingClientCaches, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AiSettingsView } from './AiSettingsView';
import { SmartEmailAndDnaView } from './SmartEmailAndDnaView';

export type PersonalMailTab = 'talk' | 'inbox' | 'calendar' | 'dna';

interface CalendarAccountRow {
  id: string;
  provider: string;
  displayName: string;
  emailAddress: string | null;
  ownershipScope: string;
  isPrivate: boolean;
  status: string;
  timezone: string;
}

interface CalendarEventRow {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  timezone: string;
  location: string | null;
  meetingLink: string | null;
  attendees: Array<{ email?: string; name?: string }>;
  calendarName: string;
  provider: string;
}

interface MeetingProposalRow {
  id: string;
  title: string;
  proposedStartAt: string;
  proposedEndAt: string;
  timezone: string;
  status: string;
  version: number;
}

interface WaitingOnItem {
  threadId: string;
  subject: string;
  recipientEmail: string;
  hoursWaiting: number;
  isOverdue: boolean;
  suggestedFollowUp: string;
}

interface SecurityAlertRow {
  threadId: string;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  alertType: string;
  severity: string;
  explanation: string;
  evidenceQuote: string;
}

interface AttachmentRow {
  id: string;
  filename: string;
  mimeType: string;
  subject: string;
  fromEmail: string;
  hasExtractedText: boolean;
}

interface VaultItemRow {
  id: string;
  category: string;
  title: string;
  vendor: string | null;
  referenceCode: string | null;
  amount: string | null;
  status: string;
  evidenceQuote: string | null;
}

interface EmailThreadBrief {
  id: string;
  subject: string;
  priority: string;
  needsReply: boolean;
  unreadCount: number;
  snippet: string | null;
  lastMessageAt: string;
  account?: { displayName: string; ownershipScope: string };
}

export function PersonalMailView({
  workspace,
  activeTab,
  onOpenVoice,
  embeddedInPro = false,
  currentUserId = 'anon',
}: {
  workspace: WorkspaceSummary;
  activeTab: PersonalMailTab;
  onOpenVoice: () => void;
  embeddedInPro?: boolean;
  currentUserId?: string;
}) {
  const { showToast, language } = useUiStore();
  const qc = useQueryClient();

  const [inboxSection, setInboxSection] = useState<'executive' | 'full_mailbox'>('executive');
  const [localOfflineCache, setLocalOfflineCache] = useState<{
    audioStatus: 'READY' | 'UNAVAILABLE';
    audioUnavailableReason?: string | null;
    spokenScript?: string | null;
    audio?: {
      base64: string;
      mimeType: string;
      source: string;
      provider?: string;
      model?: string;
      voice?: string;
      language?: string;
    } | null;
    expiresAt: string;
  } | null>(null);
  const offlineStorageKey = `tazko_offline_briefing_v2:${currentUserId}:${workspace.id}`;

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
        } | null;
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

  // Local interactive states
  const [calRange, setCalRange] = useState<'today' | 'tomorrow' | '7d'>('today');
  const [newCalName, setNewCalName] = useState('Personal Calendar (Local/Sandbox)');
  const [newCalProvider, setNewCalProvider] = useState<'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR'>('GOOGLE_CALENDAR');
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);
  const [proposalTitle, setProposalTitle] = useState('');
  const [proposalAttendee, setProposalAttendee] = useState('');
  const [preMeetingBrief, setPreMeetingBrief] = useState<{
    found: boolean;
    message?: string;
    event?: { title: string; startAt: string };
    relatedEmailThreads?: Array<{ id: string; subject: string; summary: string | null }>;
    openCommitments?: Array<{ id: string; customerName: string; summary: string }>;
  } | null>(null);

  // Smart Inbox states
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [xrayAttId, setXrayAttId] = useState<string>('');
  const [xrayQuestion, setXrayQuestion] = useState('');
  const [xrayAnswer, setXrayAnswer] = useState<{
    filename: string;
    answer: string;
    grounded: boolean;
    citations: Array<{ paragraphIndex: number; quote: string }>;
    keyHighlights: Array<{ tag: string; quote: string }>;
  } | null>(null);
  const [guardrailBody, setGuardrailBody] = useState('');
  const [guardrailTo, setGuardrailTo] = useState('');
  const [guardrailWarnings, setGuardrailWarnings] = useState<Array<{ code: string; severity: string; title: string; detail: string }>>([]);

  // DNA & Vault states
  const [vaultFilter, setVaultFilter] = useState<string>('ALL');
  const [relQuery, setRelQuery] = useState('');
  const [relResult, setRelResult] = useState<{
    query: string;
    authorizedEmailsCount: number;
    recentAuthorizedEmails: Array<{ threadId: string; subject: string; fromEmail: string; accountLabel: string; preview: string }>;
    chatAndBusinessRecords: Array<{ name: string; khataBalance: string; channels: Array<{ channel: string; lastPreview: string | null }> }>;
  } | null>(null);
  const [showAiSettingsInDna, setShowAiSettingsInDna] = useState(false);

  // Queries
  const { data: waitingOn } = useQuery({
    queryKey: ['exec-waiting-on', workspace.id],
    queryFn: () =>
      apiFetch<{ itemsCount: number; overdueCount: number; items: WaitingOnItem[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/waiting-on`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: securityAlerts } = useQuery({
    queryKey: ['exec-security-alerts', workspace.id],
    queryFn: () =>
      apiFetch<{ alerts: SecurityAlertRow[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/security-alerts`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: schedule } = useQuery({
    queryKey: ['exec-calendar-schedule', workspace.id, calRange],
    queryFn: () =>
      apiFetch<{
        timezone: string;
        label: string;
        connectedCalendarsCount: number;
        events: CalendarEventRow[];
        pendingProposals: MeetingProposalRow[];
      }>(`/api/v1/workspaces/${workspace.id}/calendar/schedule?range=${calRange}`, { workspaceId: workspace.id }),
  });

  const { data: calAccounts } = useQuery({
    queryKey: ['exec-calendar-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: CalendarAccountRow[] }>(`/api/v1/workspaces/${workspace.id}/calendar/accounts`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: availability } = useQuery({
    queryKey: ['exec-calendar-avail', workspace.id],
    queryFn: () =>
      apiFetch<{ dateKey: string; timezone: string; availableSlots: Array<{ startAt: string; endAt: string; label: string }> }>(
        `/api/v1/workspaces/${workspace.id}/calendar/availability?duration=30`,
        { workspaceId: workspace.id },
      ),
    enabled: activeTab === 'calendar',
  });

  const { data: threadsData } = useQuery({
    queryKey: ['exec-email-threads', workspace.id],
    queryFn: () =>
      apiFetch<{ threads: EmailThreadBrief[] }>(`/api/v1/workspaces/${workspace.id}/email/threads`, {
        workspaceId: workspace.id,
      }),
    enabled: activeTab === 'talk' || activeTab === 'inbox',
  });

  const { data: threeLineData } = useQuery({
    queryKey: ['exec-three-line', workspace.id, selectedThreadId],
    queryFn: () =>
      apiFetch<{
        subject: string;
        threeLineSummary: { actionNeeded: string; keyDecisions: string[]; openQuestions: string[] };
      }>(`/api/v1/workspaces/${workspace.id}/executive-mail/threads/${selectedThreadId}/three-line-summary`, {
        workspaceId: workspace.id,
      }),
    enabled: Boolean(selectedThreadId),
  });

  const { data: attachmentsData } = useQuery({
    queryKey: ['exec-attachments', workspace.id],
    queryFn: () =>
      apiFetch<{ attachments: AttachmentRow[] }>(`/api/v1/workspaces/${workspace.id}/executive-mail/attachments`, {
        workspaceId: workspace.id,
      }),
    enabled: activeTab === 'inbox',
  });

  const { data: screenerData } = useQuery({
    queryKey: ['exec-screener', workspace.id],
    queryFn: () =>
      apiFetch<{
        firstTimeSenders: Array<{ senderEmail: string; senderName: string | null; latestSubject: string; isNewsletter: boolean }>;
        noiseNewsletters: Array<{ senderEmail: string; latestSubject: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/executive-mail/screener`, { workspaceId: workspace.id }),
    enabled: activeTab === 'inbox',
  });

  const { data: vaultData } = useQuery({
    queryKey: ['exec-vault', workspace.id, vaultFilter],
    queryFn: () =>
      apiFetch<{ count: number; items: VaultItemRow[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/vault?category=${vaultFilter}`,
        { workspaceId: workspace.id },
      ),
    enabled: activeTab === 'talk' || activeTab === 'dna',
  });

  const { data: offlineCache } = useQuery({
    queryKey: ['exec-offline-cache', workspace.id],
    queryFn: () =>
      apiFetch<{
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
      }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/offline-cache`,
        { workspaceId: workspace.id },
      ),
    enabled: activeTab === 'talk' || activeTab === 'dna',
  });

  const { data: emailAccounts } = useQuery({
    queryKey: ['exec-email-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: Array<{ id: string; provider: string; displayName: string; emailAddress: string | null; ownershipScope: string; status: string }> }>(
        `/api/v1/workspaces/${workspace.id}/email/accounts`,
        { workspaceId: workspace.id },
      ),
    enabled: activeTab === 'dna' || activeTab === 'talk',
  });

  function playExecutiveBriefingAloud() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const priorityCount = (threadsData?.threads ?? []).filter((t) => ['URGENT', 'IMPORTANT'].includes(t.priority)).length;
    const waitCount = waitingOn?.itemsCount ?? 0;
    const secCount = securityAlerts?.alerts.length ?? 0;
    const mtgCount = schedule?.events.length ?? 0;
    const text =
      language === 'en'
        ? `Good day. You have ${priorityCount} priority email threads, ${mtgCount} meetings scheduled today, ${waitCount} sent emails waiting on replies, and ${secCount} security alerts.`
        : `Assalam-o-Alaikum. Aaj aapke ${priorityCount} zaroori emails hain, ${mtgCount} meetings scheduled hain, ${waitCount} emails jawab ke intezar mein hain, aur ${secCount} security alerts hain.`;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    window.speechSynthesis.speak(u);
  }

  async function toggleOfflineCache(optInEnabled: boolean) {
    try {
      const res = await apiFetch<{
        optInEnabled: boolean;
        cached: boolean;
        ownerUserId?: string;
        briefing?: unknown;
        spokenScript?: string;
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
        expiresAt?: string;
      }>(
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
            ? 'Private offline spoken briefing generated & cached (4h expiry, wipes on logout).'
            : 'Private offline text briefing cached (spoken TTS audio currently unavailable).'
          : 'Offline briefing cache wiped.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update offline cache');
    }
  }

  async function syncCalendar(accountId: string) {
    try {
      const res = await apiFetch<{ ok: boolean; mode: string; syncedCount: number; notice?: string; error?: string }>(
        `/api/v1/workspaces/${workspace.id}/calendar/accounts/${accountId}/sync`,
        { method: 'POST', workspaceId: workspace.id },
      );
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-avail', workspace.id] });
      showToast(res.notice ?? (res.ok ? `Synced ${res.syncedCount} events (${res.mode}).` : res.error ?? 'Calendar sync failed'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Calendar sync failed');
    }
  }

  async function executeSafeUnsubscribe(senderEmail: string) {
    try {
      const res = await apiFetch<{ ok: boolean; executionStatus: string; notice: string }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/screener/unsubscribe`,
        { method: 'POST', workspaceId: workspace.id, body: { senderEmail, confirmUnsubscribe: true } },
      );
      void qc.invalidateQueries({ queryKey: ['exec-screener', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-email-threads', workspace.id] });
      showToast(`[${res.executionStatus}] ${res.notice}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Safe unsubscribe failed');
    }
  }

  async function startCalendarOAuth(provider: 'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR') {
    try {
      const res = await apiFetch<{ configured: boolean; authUrl: string | null; complianceNotice: string; missingEnv?: string[] }>(
        `/api/v1/workspaces/${workspace.id}/calendar/oauth/start?provider=${provider}&scopePreset=READ_WRITE_EVENTS`,
        { workspaceId: workspace.id },
      );
      if (res.configured && res.authUrl) {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
      } else {
        setOauthNotice(`${res.complianceNotice} ${res.missingEnv ? `(Missing env: ${res.missingEnv.join(', ')})` : ''}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Calendar OAuth start failed');
    }
  }

  async function addLocalSandboxCalendar() {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/calendar/accounts`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          provider: newCalProvider,
          displayName: newCalName || 'Personal Calendar',
          ownershipScope: 'PRIVATE_USER',
          scopePreset: 'READ_WRITE_EVENTS',
          timezone: 'Asia/Karachi',
        },
      });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-avail', workspace.id] });
      showToast('Private calendar added in sandbox/local mode (ready for availability & meeting proposals).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add calendar');
    }
  }

  async function submitMeetingProposal(startAt: string, endAt: string) {
    if (!proposalTitle.trim()) {
      showToast('Enter a meeting title first.');
      return;
    }
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/calendar/proposals`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          title: proposalTitle.trim(),
          attendees: proposalAttendee.includes('@') ? [{ email: proposalAttendee.trim() }] : [],
          proposedStartAt: startAt,
          proposedEndAt: endAt,
          timezone: availability?.timezone ?? 'Asia/Karachi',
        },
      });
      setProposalTitle('');
      setProposalAttendee('');
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      showToast('Meeting proposal created — explicit approval required before booking.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to propose meeting');
    }
  }

  async function approveProposal(proposalId: string, version: number) {
    try {
      const res = await apiFetch<{ notice: string }>(
        `/api/v1/workspaces/${workspace.id}/calendar/proposals/${proposalId}/approve`,
        { method: 'POST', workspaceId: workspace.id, body: { expectedVersion: version } },
      );
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-avail', workspace.id] });
      showToast(res.notice);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval blocked');
    }
  }

  async function loadPreMeetingBrief(eventId?: string) {
    try {
      const res = await apiFetch<NonNullable<typeof preMeetingBrief>>(
        `/api/v1/workspaces/${workspace.id}/calendar/pre-meeting-briefing${eventId ? `?eventId=${eventId}` : ''}`,
        { workspaceId: workspace.id },
      );
      setPreMeetingBrief(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load pre-meeting briefing');
    }
  }

  async function runAttachmentXray() {
    const id = xrayAttId || attachmentsData?.attachments[0]?.id;
    if (!id) {
      showToast('No authorized email attachments found yet.');
      return;
    }
    try {
      const res = await apiFetch<NonNullable<typeof xrayAnswer>>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/attachments/${id}/xray`,
        { method: 'POST', workspaceId: workspace.id, body: { question: xrayQuestion } },
      );
      setXrayAnswer(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Attachment X-Ray failed');
    }
  }

  async function runOutboundGuardrails() {
    try {
      const res = await apiFetch<{ warnings: typeof guardrailWarnings }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/outbound-guardrails`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: {
            mode: guardrailTo.split(',').length > 2 ? 'REPLY_ALL' : 'NEW',
            bodyPlain: guardrailBody,
            to: guardrailTo.split(',').map((s) => s.trim()).filter(Boolean),
            attachmentCount: 0,
          },
        },
      );
      setGuardrailWarnings(res.warnings);
      if (res.warnings.length === 0) showToast('All outbound guardrails clear (no forgotten attachment, blast, or tone warnings).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Guardrail check failed');
    }
  }

  async function decideSender(senderEmail: string, decision: 'APPROVED' | 'MUTED_NOISE' | 'BLOCKED' | 'UNSUBSCRIBED') {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/executive-mail/screener/decide`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { senderEmail, decision },
      });
      void qc.invalidateQueries({ queryKey: ['exec-screener', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-email-threads', workspace.id] });
      showToast(`Sender ${senderEmail} marked ${decision}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update sender rule');
    }
  }

  async function runRelationshipSearch() {
    if (!relQuery.trim()) return;
    try {
      const res = await apiFetch<NonNullable<typeof relResult>>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/relationship-memory?q=${encodeURIComponent(relQuery.trim())}`,
        { workspaceId: workspace.id },
      );
      setRelResult(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Relationship lookup failed');
    }
  }

  return (
    <div data-testid={`personal-mail-view-${activeTab}`} className="space-y-5">
      {/* ===================================================================== */}
      {/* TAB 1: TALK (Voice-First Executive Chief of Staff)                     */}
      {/* ===================================================================== */}
      {activeTab === 'talk' && (
        <>
          <section className="tazko-card p-5 sm:p-6 bg-gradient-to-br from-indigo-600 to-violet-700 text-white border-0 shadow-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/15">
                  🔒 {workspace.isPersonalPrivate ? 'Private Personal Chief of Staff' : 'Executive Mail Chief of Staff'}
                </div>
                <h1 className="text-xl sm:text-2xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
                  {embeddedInPro ? 'Executive Mail & Calendar Intelligence' : `${workspace.name} — Voice Chief of Staff`}
                </h1>
                <p className="text-xs sm:text-sm text-indigo-100 max-w-2xl">
                  Speak naturally in Roman Urdu or English to triage emails, inspect PDF contracts, check free calendar slots, get pre-meeting briefs, and manage your private vault — with explicit approval before every send or invite.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="mail-hero-talk-btn"
                  onClick={onOpenVoice}
                  className="px-4 py-2.5 rounded-xl bg-white text-indigo-700 font-extrabold text-xs sm:text-sm shadow hover:bg-indigo-50 transition"
                >
                  🎙️ Talk to TAZKO
                </button>
                <button
                  type="button"
                  onClick={playExecutiveBriefingAloud}
                  className="px-3.5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs sm:text-sm border border-white/25 transition"
                >
                  🔊 60s Briefing
                </button>
              </div>
            </div>
          </section>

          {/* Executive KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="tazko-card p-4">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Priority Threads</div>
              <div className="text-2xl font-extrabold mt-1">
                {(threadsData?.threads ?? []).filter((t) => ['URGENT', 'IMPORTANT'].includes(t.priority)).length}
              </div>
            </div>
            <div className="tazko-card p-4">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Today&apos;s Meetings</div>
              <div className="text-2xl font-extrabold mt-1">{schedule?.events.length ?? 0}</div>
            </div>
            <div className="tazko-card p-4">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Waiting-On Replies</div>
              <div className="text-2xl font-extrabold mt-1 text-amber-600">{waitingOn?.itemsCount ?? 0}</div>
            </div>
            <div className="tazko-card p-4">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Security Alerts</div>
              <div className={`text-2xl font-extrabold mt-1 ${(securityAlerts?.alerts.length ?? 0) > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                {securityAlerts?.alerts.length ?? 0}
              </div>
            </div>
          </div>

          {/* Security Alerts Banner */}
          {(securityAlerts?.alerts.length ?? 0) > 0 && (
            <section data-testid="mail-security-alerts" className="tazko-card p-4 border-2 border-rose-300 bg-rose-50/70 space-y-2">
              <div className="font-extrabold text-sm text-rose-900">🛡️ Email Security Guardrails — High-Risk Alerts</div>
              {securityAlerts!.alerts.slice(0, 3).map((a) => (
                <div key={a.threadId + a.alertType} className="p-3 rounded-xl bg-white border border-rose-200 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-rose-800">{a.alertType.replace(/_/g, ' ')}</span>
                    <span className="font-mono text-[11px] text-slate-600">{a.fromEmail}</span>
                  </div>
                  <div className="font-semibold text-slate-900">{a.subject}</div>
                  <div className="text-slate-700">{a.explanation}</div>
                </div>
              ))}
            </section>
          )}

          {/* Waiting-On Radar & Private Offline Briefing Cache */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="tazko-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-sm">⏳ Waiting-On Follow-Up Radar</h2>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                  {waitingOn?.overdueCount ?? 0} overdue
                </span>
              </div>
              {(waitingOn?.items.length ?? 0) === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  All sent emails have been answered or no outbound threads are pending follow-up.
                </p>
              ) : (
                <div className="space-y-2">
                  {waitingOn!.items.slice(0, 4).map((w) => (
                    <div key={w.threadId} className="p-3 rounded-xl border text-xs space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold truncate">{w.subject}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${w.isOverdue ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700'}`}>
                          {w.hoursWaiting}h waiting
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>To: {w.recipientEmail}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section data-testid="offline-cache-card" className="tazko-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-sm">✈️ Private Offline Briefing Cache</h2>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${offlineCache?.cached ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>
                  {offlineCache?.cached ? 'Opted-In · Cached' : 'Disabled (Private Default)'}
                </span>
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Opt-in private summary cache for flights/offline reading. Strictly scoped to your user account, expires automatically in 4 hours, and wipes instantly on logout or workspace switch.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="toggle-offline-cache-btn"
                  onClick={() => void toggleOfflineCache(!offlineCache?.optInEnabled)}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  {offlineCache?.optInEnabled ? '🧹 Wipe & Disable Offline Cache' : '✓ Enable & Refresh 4h Cache'}
                </button>
              </div>
              {offlineCache?.expiresAt && offlineCache.cached && (
                <div className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                  Expires: {new Date(offlineCache.expiresAt).toLocaleString()}
                </div>
              )}
              {(() => {
                const isCached = Boolean(offlineCache?.cached || localOfflineCache);
                if (!isCached) return null;
                const activeAudio =
                  offlineCache?.audio?.source === 'PROVIDER_TTS'
                    ? offlineCache.audio
                    : localOfflineCache?.audio?.source === 'PROVIDER_TTS'
                      ? localOfflineCache.audio
                      : null;
                const script = offlineCache?.spokenScript ?? localOfflineCache?.spokenScript ?? null;
                const unavailableReason =
                  offlineCache?.audioUnavailableReason ??
                  localOfflineCache?.audioUnavailableReason ??
                  'Spoken audio unavailable — configure an Azure OpenAI or OpenAI TTS deployment in Settings & AI.';

                if (activeAudio?.base64) {
                  return (
                    <div data-testid="offline-audio-player-box" className="p-2.5 rounded-xl border space-y-1.5" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-bold">
                        <span>🔊 Private Spoken Briefing Ready ({activeAudio.language === 'en' ? 'English' : 'Urdu'})</span>
                        <span className="font-mono px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                          {activeAudio.provider || 'PROVIDER_TTS'} · {activeAudio.voice || 'alloy'}
                        </span>
                      </div>
                      <audio
                        data-testid="offline-briefing-audio"
                        controls
                        className="w-full h-8"
                        src={`data:${activeAudio.mimeType};base64,${activeAudio.base64}`}
                      />
                      {script && <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{script}</p>}
                    </div>
                  );
                }

                return (
                  <div
                    data-testid="offline-audio-unavailable"
                    className="p-2.5 rounded-xl border border-amber-200 bg-amber-50/80 text-amber-950 space-y-1.5 text-[11px]"
                  >
                    <div className="font-extrabold">🔇 Spoken Briefing Audio Unavailable (Text Cached Privately)</div>
                    <div>{unavailableReason}</div>
                    {script && (
                      <div className="p-2 rounded-lg bg-white/90 border border-amber-200 text-slate-800">
                        {script}
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SMART INBOX (Full Mailbox + Executive Triage, X-Ray, Screener)  */}
      {/* ===================================================================== */}
      {activeTab === 'inbox' && (
        <div className="space-y-4">
          {!embeddedInPro && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="mail-inbox-mode-executive"
                onClick={() => setInboxSection('executive')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  inboxSection === 'executive' ? 'bg-violet-600 text-white border-violet-600' : ''
                }`}
                style={inboxSection === 'executive' ? undefined : { background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                ✨ Executive Triage, X-Ray &amp; Guardrails
              </button>
              <button
                type="button"
                data-testid="mail-inbox-mode-mailbox"
                onClick={() => setInboxSection('full_mailbox')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  inboxSection === 'full_mailbox' ? 'bg-indigo-600 text-white border-indigo-600' : ''
                }`}
                style={inboxSection === 'full_mailbox' ? undefined : { background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                📬 Full Mailbox, Threads, Compose &amp; Accounts
              </button>
            </div>
          )}

          {!embeddedInPro && inboxSection === 'full_mailbox' ? (
            <SmartEmailAndDnaView workspace={workspace} onOpenVoice={onOpenVoice} hideExecutiveTabs />
          ) : (
            <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Priority Threads + 3-Line Executive Summary */}
            <section className="tazko-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-sm">📥 Priority Smart Inbox &amp; 3-Line Summary</h2>
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {threadsData?.threads.length ?? 0} authorized threads
                </span>
              </div>
              {(threadsData?.threads.length ?? 0) === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Connect a Gmail, Outlook, or IMAP/SMTP mailbox in My DNA to triage threads with 3-line executive summaries.
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {threadsData!.threads.slice(0, 12).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedThreadId(t.id)}
                      className={`w-full text-left p-3 rounded-xl border text-xs transition ${
                        selectedThreadId === t.id ? 'border-indigo-500 bg-indigo-50/50' : ''
                      }`}
                      style={selectedThreadId === t.id ? undefined : { borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold truncate">{t.subject}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 shrink-0">
                          {t.priority}
                        </span>
                      </div>
                      <div className="truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>{t.snippet}</div>
                    </button>
                  ))}
                </div>
              )}

              {threeLineData && (
                <div data-testid="three-line-summary-card" className="p-3.5 rounded-xl bg-indigo-50/80 border border-indigo-200 text-xs space-y-1.5">
                  <div className="font-extrabold text-indigo-950">✨ 3-Line Executive Summary — {threeLineData.subject}</div>
                  <div><strong>1. Action Needed:</strong> {threeLineData.threeLineSummary.actionNeeded}</div>
                  <div>
                    <strong>2. Key Decisions:</strong>{' '}
                    {threeLineData.threeLineSummary.keyDecisions.join(' · ') || 'None recorded yet'}
                  </div>
                  <div>
                    <strong>3. Open Questions:</strong>{' '}
                    {threeLineData.threeLineSummary.openQuestions.join(' · ') || 'None open'}
                  </div>
                </div>
              )}
            </section>

            {/* Attachment & Contract X-Ray */}
            <section className="tazko-card p-4 space-y-3">
              <h2 className="font-extrabold text-sm">📄 Attachment &amp; Contract X-Ray (Grounded Citations)</h2>
              <select
                className="w-full px-3 py-2 text-xs tazko-input"
                value={xrayAttId}
                onChange={(e) => setXrayAttId(e.target.value)}
              >
                <option value="">Select authorized email attachment ({attachmentsData?.attachments.length ?? 0})</option>
                {(attachmentsData?.attachments ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.filename} — {a.subject}
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <input
                  className="flex-1 px-3 py-2 text-xs tazko-input"
                  value={xrayQuestion}
                  onChange={(e) => setXrayQuestion(e.target.value)}
                  placeholder="Ask e.g. 'What is the renewal notice period or penalty clause?'"
                />
                <button
                  type="button"
                  onClick={() => void runAttachmentXray()}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold whitespace-nowrap"
                >
                  🔍 X-Ray
                </button>
              </div>
              {xrayAnswer && (
                <div data-testid="attachment-xray-result" className="p-3 rounded-xl border text-xs space-y-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                  <div className="font-bold">{xrayAnswer.filename}</div>
                  <div>{xrayAnswer.answer}</div>
                  {xrayAnswer.citations.length > 0 && (
                    <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="text-[10px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>Citations</div>
                      {xrayAnswer.citations.map((c, idx) => (
                        <div key={idx} className="text-[11px] italic">
                          &ldquo;{c.quote}&rdquo; (Paragraph {c.paragraphIndex})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Outbound Guardrails Pre-Send Tester & First-Time Sender Screener */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="tazko-card p-4 space-y-3">
              <h2 className="font-extrabold text-sm">🛡️ Outbound Safeguards (Attachment · Reply-All · Tone Guard)</h2>
              <input
                className="w-full px-3 py-2 text-xs tazko-input"
                value={guardrailTo}
                onChange={(e) => setGuardrailTo(e.target.value)}
                placeholder="Recipients (comma-separated emails)"
              />
              <textarea
                rows={3}
                className="w-full px-3 py-2 text-xs tazko-input"
                value={guardrailBody}
                onChange={(e) => setGuardrailBody(e.target.value)}
                placeholder="Type draft to test forgotten attachment, reply-all blast, or tone warnings..."
              />
              <button
                type="button"
                data-testid="run-guardrails-btn"
                onClick={() => void runOutboundGuardrails()}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
              >
                Check Safeguards
              </button>
              {guardrailWarnings.length > 0 && (
                <div data-testid="guardrail-warnings-list" className="space-y-1.5">
                  {guardrailWarnings.map((w) => (
                    <div key={w.code} className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs">
                      <div className="font-bold">⚠️ {w.title}</div>
                      <div>{w.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="tazko-card p-4 space-y-3">
              <h2 className="font-extrabold text-sm">🚪 First-Time Sender Gatekeeper &amp; Noise Filter</h2>
              {(screenerData?.firstTimeSenders.length ?? 0) === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  No unscreened first-time senders waiting in your gatekeeper queue.
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {screenerData!.firstTimeSenders.slice(0, 8).map((s) => (
                    <div key={s.senderEmail} className="p-2.5 rounded-xl border text-xs space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="font-bold truncate">{s.senderName || s.senderEmail}</div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>{s.latestSubject}</div>
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" onClick={() => void decideSender(s.senderEmail, 'APPROVED')} className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]">✓ Allow</button>
                        <button type="button" onClick={() => void decideSender(s.senderEmail, 'MUTED_NOISE')} className="px-2 py-1 rounded-lg bg-slate-200 text-slate-900 font-bold text-[11px]">🔇 Mute Locally</button>
                        <button type="button" onClick={() => void executeSafeUnsubscribe(s.senderEmail)} className="px-2 py-1 rounded-lg bg-amber-100 text-amber-900 font-bold text-[11px]">🚫 Safe Unsubscribe (RFC 8058)</button>
                        <button type="button" onClick={() => void decideSender(s.senderEmail, 'BLOCKED')} className="px-2 py-1 rounded-lg bg-rose-100 text-rose-800 font-bold text-[11px]">✕ Block</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: CALENDAR (Google/Outlook OAuth, Availability, Proposals, Brief) */}
      {/* ===================================================================== */}
      {activeTab === 'calendar' && (
        <div className="space-y-4">
          <section className="tazko-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-extrabold text-sm">📅 Connected Calendars ({calAccounts?.accounts.length ?? 0})</h2>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void startCalendarOAuth('GOOGLE_CALENDAR')}
                  className="px-3 py-1.5 rounded-xl border text-xs font-bold hover:bg-black/5"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  🔗 Connect Google Calendar
                </button>
                <button
                  type="button"
                  onClick={() => void startCalendarOAuth('MICROSOFT_CALENDAR')}
                  className="px-3 py-1.5 rounded-xl border text-xs font-bold hover:bg-black/5"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  🔗 Connect Outlook Calendar
                </button>
              </div>
            </div>
            {oauthNotice && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs">{oauthNotice}</div>
            )}
            <div className="flex flex-wrap gap-2 items-center">
              <select
                className="px-2.5 py-1.5 text-xs tazko-input"
                value={newCalProvider}
                onChange={(e) => setNewCalProvider(e.target.value as 'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR')}
              >
                <option value="GOOGLE_CALENDAR">Google Calendar (Sandbox/Local)</option>
                <option value="MICROSOFT_CALENDAR">Microsoft Outlook Calendar (Sandbox/Local)</option>
              </select>
              <input
                className="flex-1 min-w-[180px] px-3 py-1.5 text-xs tazko-input"
                value={newCalName}
                onChange={(e) => setNewCalName(e.target.value)}
                placeholder="Calendar display name"
              />
              <button
                type="button"
                data-testid="add-sandbox-calendar-btn"
                onClick={() => void addLocalSandboxCalendar()}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold"
              >
                + Add Private Calendar
              </button>
            </div>
            {(calAccounts?.accounts.length ?? 0) > 0 && (
              <div className="flex flex-wrap gap-2">
                {calAccounts!.accounts.map((c) => (
                  <div key={c.id} className="px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                    <span className="font-bold">{c.displayName}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">{c.status}</span>
                    {c.isPrivate && <span className="text-[10px] font-bold text-emerald-700">🔒 Private</span>}
                    <button
                      type="button"
                      onClick={() => void syncCalendar(c.id)}
                      className="px-2 py-0.5 rounded-lg border text-[10px] font-bold hover:bg-black/5"
                    >
                      🔄 Sync
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Schedule & Pre-Meeting Briefing */}
            <section className="tazko-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-extrabold text-sm">🗓️ Schedule ({schedule?.label ?? 'Today'})</h2>
                <div className="flex gap-1">
                  {(['today', 'tomorrow', '7d'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setCalRange(r)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold ${calRange === r ? 'bg-indigo-600 text-white' : 'border'}`}
                      style={calRange === r ? undefined : { borderColor: 'var(--border-subtle)' }}
                    >
                      {r === 'today' ? 'Today' : r === 'tomorrow' ? 'Tomorrow' : '7d'}
                    </button>
                  ))}
                </div>
              </div>
              {(schedule?.events.length ?? 0) === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No scheduled events in this window.</p>
              ) : (
                <div className="space-y-2">
                  {schedule!.events.map((ev) => (
                    <div key={ev.id} className="p-3 rounded-xl border text-xs space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{ev.title}</span>
                        <button
                          type="button"
                          onClick={() => void loadPreMeetingBrief(ev.id)}
                          className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-800 font-bold text-[11px]"
                        >
                          🎙️ Pre-Meeting Brief
                        </button>
                      </div>
                      <div className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {new Date(ev.startAt).toLocaleString()} – {new Date(ev.endAt).toLocaleTimeString()}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {preMeetingBrief && (
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs space-y-1.5">
                  <div className="font-extrabold text-indigo-950">
                    🎙️ Pre-Meeting Brief {preMeetingBrief.event ? `— ${preMeetingBrief.event.title}` : ''}
                  </div>
                  {!preMeetingBrief.found ? (
                    <div>{preMeetingBrief.message}</div>
                  ) : (
                    <>
                      <div>Related Emails: {preMeetingBrief.relatedEmailThreads?.length ?? 0}</div>
                      <div>Open Commitments: {preMeetingBrief.openCommitments?.length ?? 0}</div>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* Deterministic Free/Busy Slot Finder + Approval-Gated Meeting Proposals */}
            <section className="tazko-card p-4 space-y-3">
              <h2 className="font-extrabold text-sm">✨ Free/Busy Slot Finder &amp; Meeting Proposals</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  className="px-3 py-1.5 text-xs tazko-input"
                  value={proposalTitle}
                  onChange={(e) => setProposalTitle(e.target.value)}
                  placeholder="Meeting title (e.g. Q1 Review)"
                />
                <input
                  className="px-3 py-1.5 text-xs tazko-input"
                  value={proposalAttendee}
                  onChange={(e) => setProposalAttendee(e.target.value)}
                  placeholder="Attendee email (optional)"
                />
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
                  Open Working-Hour Slots ({availability?.timezone ?? 'Asia/Karachi'})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(availability?.availableSlots ?? []).slice(0, 4).map((slot) => (
                    <button
                      key={slot.startAt}
                      type="button"
                      onClick={() => void submitMeetingProposal(slot.startAt, slot.endAt)}
                      className="px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold hover:border-indigo-500"
                      style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                    >
                      + {slot.label}
                    </button>
                  ))}
                </div>
              </div>

              {(schedule?.pendingProposals.length ?? 0) > 0 && (
                <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="text-xs font-extrabold">Pending Approval Proposals</div>
                  {schedule!.pendingProposals.map((p) => (
                    <div key={p.id} className="p-2.5 rounded-xl border border-amber-300 bg-amber-50/70 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{p.title}</div>
                        <div className="font-mono text-[10px]">{new Date(p.proposedStartAt).toLocaleString()}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void approveProposal(p.id, p.version)}
                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                      >
                        ✓ Approve &amp; Book
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: MY DNA (Vault, Relationship Memory, Privacy & AI Settings)      */}
      {/* ===================================================================== */}
      {activeTab === 'dna' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Personal Vault */}
            <section className="tazko-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-extrabold text-sm">🧳 Travel, Bookings, Subscriptions &amp; Bills Vault</h2>
                <select
                  className="px-2 py-1 text-xs tazko-input"
                  value={vaultFilter}
                  onChange={(e) => setVaultFilter(e.target.value)}
                >
                  <option value="ALL">All Categories</option>
                  <option value="TRAVEL">Travel</option>
                  <option value="BOOKING">Bookings</option>
                  <option value="SUBSCRIPTION">Subscriptions</option>
                  <option value="BILL">Bills</option>
                </select>
              </div>
              {(vaultData?.items.length ?? 0) === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  No travel itineraries, hotel bookings, subscriptions, or bills extracted from authorized emails yet.
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {vaultData!.items.map((v) => (
                    <div key={v.id} className="p-3 rounded-xl border text-xs space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{v.title}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">{v.category}</span>
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        {v.vendor ?? 'Vendor'}{v.referenceCode ? ` · Ref: ${v.referenceCode}` : ''}{v.amount ? ` · ${v.amount}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Authorized Cross-Channel Relationship Memory */}
            <section className="tazko-card p-4 space-y-3">
              <h2 className="font-extrabold text-sm">🧠 Authorized Cross-Channel Relationship Memory</h2>
              <div className="flex gap-2">
                <input
                  className="flex-1 px-3 py-2 text-xs tazko-input"
                  value={relQuery}
                  onChange={(e) => setRelQuery(e.target.value)}
                  placeholder="Search person name or email (strictly respects private mailbox boundaries)"
                />
                <button
                  type="button"
                  onClick={() => void runRelationshipSearch()}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                >
                  Lookup
                </button>
              </div>
              {relResult && (
                <div className="p-3 rounded-xl border text-xs space-y-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                  <div className="font-bold">
                    {relResult.query}: {relResult.authorizedEmailsCount} authorized email(s) · {relResult.chatAndBusinessRecords.length} business/chat record(s)
                  </div>
                  {relResult.recentAuthorizedEmails.slice(0, 3).map((em) => (
                    <div key={em.threadId + em.subject} className="p-2 rounded-lg bg-white border text-[11px]">
                      <div className="font-bold">{em.subject}</div>
                      <div className="opacity-75">{em.accountLabel} · {em.preview}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Connected Private Mailboxes & AI Settings Toggle */}
          <section className="tazko-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-extrabold text-sm">🔐 Connected Email Accounts &amp; AI Settings</h2>
              <button
                type="button"
                onClick={() => setShowAiSettingsInDna((v) => !v)}
                className="px-3 py-1.5 rounded-xl border text-xs font-bold"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                {showAiSettingsInDna ? 'Hide AI & Provider Settings' : '⚙️ Configure AI Providers & Voice'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {(emailAccounts?.accounts ?? []).length === 0 ? (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>No email accounts connected yet.</span>
              ) : (
                emailAccounts!.accounts.map((acc) => (
                  <div key={acc.id} className="px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                    <span className="font-bold">{acc.displayName}</span>
                    <span className="text-[10px] font-mono">{acc.provider} · {acc.status}</span>
                    <span className="text-[10px] font-bold text-emerald-700">
                      {acc.ownershipScope === 'PRIVATE_USER' ? '🔒 Private' : '👥 Shared'}
                    </span>
                  </div>
                ))
              )}
            </div>
            {showAiSettingsInDna && <AiSettingsView workspace={workspace} />}
          </section>
        </div>
      )}
    </div>
  );
}
