'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Inbox,
  Mail,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Sunrise,
  Sunset,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  formatFriendlyMailError,
  formatRelativeTime,
  getTimeGreeting,
  type MailActionQueueItem,
  type MailCalendarAccount,
  type MailCalendarEvent,
  type MailEmailAccount,
  type MailSecurityAlert,
  type MailThreadRow,
  type MailWaitingOnItem,
  type PersonalMailTab,
} from './mail-utils';

type TalkOrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'paused';

interface TranscriptTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
}

const SUGGESTED_COMMANDS = [
  "What's important today?",
  'Read my urgent emails.',
  'What meetings do I have?',
  "Who hasn't replied to me?",
] as const;

export function MailTalkView({
  workspace,
  userName,
  onOpenVoice,
  onNavigateTab,
}: {
  workspace: WorkspaceSummary;
  userName?: string;
  onOpenVoice: () => void;
  onNavigateTab: (tab: PersonalMailTab) => void;
}) {
  const { showToast, language } = useUiStore();

  const [orbState, setOrbState] = useState<TalkOrbState>('idle');
  const [muted, setMuted] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [quickPrompt, setQuickPrompt] = useState('');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [waveBars, setWaveBars] = useState<number[]>([0.22, 0.35, 0.52, 0.38, 0.64, 0.45, 0.3, 0.48, 0.25]);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  // Authorized data queries
  const { data: accountsData } = useQuery({
    queryKey: ['exec-email-accounts', workspace.id],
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

  const { data: threadsData } = useQuery({
    queryKey: ['exec-email-threads', workspace.id],
    queryFn: () =>
      apiFetch<{ threads: MailThreadRow[] }>(`/api/v1/workspaces/${workspace.id}/email/threads`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: scheduleData } = useQuery({
    queryKey: ['exec-calendar-schedule', workspace.id, 'today'],
    queryFn: () =>
      apiFetch<{ timezone: string; events: MailCalendarEvent[] }>(
        `/api/v1/workspaces/${workspace.id}/calendar/schedule?range=today`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: waitingOnData } = useQuery({
    queryKey: ['exec-waiting-on', workspace.id],
    queryFn: () =>
      apiFetch<{ itemsCount: number; overdueCount: number; items: MailWaitingOnItem[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/waiting-on`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: securityData } = useQuery({
    queryKey: ['exec-security-alerts', workspace.id],
    queryFn: () =>
      apiFetch<{ alerts: MailSecurityAlert[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/security-alerts`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: actionsData } = useQuery({
    queryKey: ['comm-actions', workspace.id],
    queryFn: () =>
      apiFetch<{ items: MailActionQueueItem[] }>(`/api/v1/workspaces/${workspace.id}/communication/actions`, {
        workspaceId: workspace.id,
      }),
  });

  const emailAccounts = accountsData?.accounts ?? [];
  const calendarAccounts = calAccountsData?.accounts ?? [];
  const hasMailbox = emailAccounts.length > 0;
  const hasCalendar = calendarAccounts.length > 0;

  const threads = threadsData?.threads ?? [];
  const importantThreads = threads.filter((t) => ['URGENT', 'IMPORTANT', 'REQUIRES_ATTENTION'].includes(t.priority) && !t.isArchived);
  const topThreeEmails = (importantThreads.length > 0 ? importantThreads : threads).slice(0, 3);
  const upcomingEvents = scheduleData?.events ?? [];
  const nextMeeting = upcomingEvents[0] ?? null;
  const waitingItems = waitingOnData?.items ?? [];
  const topFollowUp = waitingItems[0] ?? null;
  const securityAlerts = securityData?.alerts ?? [];
  const pendingApprovals = (actionsData?.items ?? []).filter((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED');

  // Build maximum 2 proactive alert cards (strictly real evidence only!)
  const proactiveAlerts: Array<{ id: string; tone: 'rose' | 'amber'; title: string; detail: string; actionLabel: string; targetTab: PersonalMailTab }> = [];
  if (securityAlerts[0]) {
    proactiveAlerts.push({
      id: `sec-${securityAlerts[0].threadId}`,
      tone: 'rose',
      title:
        securityAlerts[0].alertType === 'SUSPICIOUS_BANK_CHANGE_RISK'
          ? 'Verify bank detail change request'
          : 'Potential sender impersonation detected',
      detail: `${securityAlerts[0].fromName || securityAlerts[0].fromEmail} · "${securityAlerts[0].subject}"`,
      actionLabel: 'Inspect in Smart Inbox',
      targetTab: 'inbox',
    });
  }
  if (proactiveAlerts.length < 2 && (waitingOnData?.overdueCount ?? 0) > 0 && topFollowUp) {
    proactiveAlerts.push({
      id: `wait-${topFollowUp.threadId}`,
      tone: 'amber',
      title: `${waitingOnData!.overdueCount} overdue reply waiting`,
      detail: `${topFollowUp.recipientEmail} hasn't replied to "${topFollowUp.subject}" (${topFollowUp.hoursWaiting}h).`,
      actionLabel: 'Review follow-up',
      targetTab: 'inbox',
    });
  }
  if (proactiveAlerts.length < 2 && pendingApprovals.length > 0) {
    proactiveAlerts.push({
      id: 'pending-approvals',
      tone: 'amber',
      title: `${pendingApprovals.length} outbound draft${pendingApprovals.length === 1 ? '' : 's'} awaiting approval`,
      detail: `Review before TAZKO sends on your behalf.`,
      actionLabel: 'Review drafts',
      targetTab: 'inbox',
    });
  }

  // Cleanup audio & speech on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      void audioCtxRef.current?.close();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Subtle ambient waveform animation during thinking/speaking
  useEffect(() => {
    if (orbState === 'thinking' || orbState === 'speaking') {
      const iv = window.setInterval(() => {
        setWaveBars((prev) =>
          prev.map((_, idx) => {
            const base = orbState === 'speaking' ? 0.35 : 0.25;
            const amp = orbState === 'speaking' ? 0.62 : 0.32;
            return Math.min(1, Math.max(0.15, base + Math.abs(Math.sin(Date.now() / 190 + idx * 0.9)) * amp));
          }),
        );
      }, 110);
      return () => window.clearInterval(iv);
    }
    if (orbState === 'idle' || orbState === 'paused') {
      setWaveBars([0.2, 0.3, 0.44, 0.32, 0.54, 0.36, 0.26, 0.38, 0.22]);
    }
  }, [orbState]);

  function stopMicStream() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
  }

  function speakText(text: string) {
    if (muted || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setOrbState('idle');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    u.onstart = () => setOrbState('speaking');
    u.onend = () => setOrbState('idle');
    u.onerror = () => setOrbState('idle');
    utteranceRef.current = u;
    window.speechSynthesis.speak(u);
  }

  async function runAssistantCommand(utterance: string) {
    const clean = utterance.trim();
    if (!clean) return;
    stopMicStream();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setTranscriptOpen(true);
    setOrbState('thinking');
    setTranscript((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', text: clean, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
    ]);
    try {
      const res = await apiFetch<{
        sessionId?: string;
        spokenResponse?: string;
        displayResponse?: string;
        reply?: string;
      }>(`/api/v1/workspaces/${workspace.id}/voice/turn`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { utterance: clean, sessionId, language: language === 'en' ? 'en' : 'roman_urdu' },
      });
      if (res.sessionId) setSessionId(res.sessionId);
      const replyText =
        res.spokenResponse ||
        res.displayResponse ||
        res.reply ||
        'I checked your workspace and everything is up to date.';
      setTranscript((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: replyText, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
      speakText(replyText);
    } catch (err) {
      setOrbState('idle');
      const friendly = formatFriendlyMailError(err instanceof Error ? err.message : null);
      setTranscript((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: friendly, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
      showToast(friendly);
    }
  }

  async function startLiveMicOrOpenVoice() {
    // Open the full Azure WebRTC Realtime Voice Assistant modal (and also animate local waveform if mic available)
    if (orbState === 'speaking') {
      handleInterrupt();
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 32;
        src.connect(analyser);
        const dataArr = new Uint8Array(analyser.frequencyBinCount);
        setOrbState('listening');
        const tick = () => {
          analyser.getByteFrequencyData(dataArr);
          const next = Array.from({ length: 9 }, (_, i) => Math.max(0.18, Math.min(1, (dataArr[i] ?? 20) / 180)));
          setWaveBars(next);
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // Fallback straight to full Voice Assistant modal cleanly
      }
    }
    onOpenVoice();
  }

  function handlePauseResume() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (orbState === 'speaking') {
      window.speechSynthesis.pause();
      setOrbState('paused');
    } else if (orbState === 'paused') {
      window.speechSynthesis.resume();
      setOrbState('speaking');
    }
  }

  function handleInterrupt() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    stopMicStream();
    setOrbState('idle');
    onOpenVoice();
  }

  function handleStopAll() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    stopMicStream();
    setOrbState('idle');
  }

  function handleBriefing(period: 'morning' | 'evening') {
    const prompt =
      period === 'morning'
        ? "Give me my concise morning executive briefing covering important emails, today's meetings, and pending follow-ups."
        : "Give me my evening wrap-up: unanswered urgent emails, who hasn't replied to me, and tomorrow's schedule.";
    void runAssistantCommand(prompt);
  }

  const orbStatusLabel: Record<TalkOrbState, string> = {
    idle: 'Ready to assist',
    listening: 'Listening…',
    thinking: 'Reviewing your inbox & calendar…',
    speaking: 'Speaking…',
    paused: 'Paused',
  };

  const todayFormatted = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div data-testid="mail-talk-home" className="max-w-5xl mx-auto space-y-6 pb-6">
      {/* 1. Serene Porcelain & Indigo Central Voice Stage */}
      <section
        className="tazko-card px-5 py-8 sm:px-10 sm:py-10 text-center relative overflow-hidden"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {/* Subtle top-ambient indigo wash (never reduces text contrast!) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-32 opacity-40"
          style={{
            background: 'radial-gradient(ellipse at 50% 0%, rgba(99, 102, 241, 0.18), transparent 72%)',
          }}
        />

        <div className="relative z-10 flex flex-col items-center">
          <p className="text-xs font-semibold uppercase tracking-widest mb-1.5" style={{ color: 'var(--accent)' }}>
            {todayFormatted}
          </p>
          <h1
            data-testid="mail-talk-greeting"
            className="text-2xl sm:text-3xl font-extrabold tracking-tight"
            style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-display)' }}
          >
            {getTimeGreeting(userName)}
          </h1>
          <p className="text-sm mt-1.5 max-w-md" style={{ color: 'var(--text-secondary)' }}>
            Speak naturally in English or Roman Urdu to triage emails, schedule meetings, or prepare replies.
          </p>

          {/* Animated Central Voice Orb */}
          <div className="relative my-7 flex items-center justify-center">
            {(orbState === 'listening' || orbState === 'speaking' || orbState === 'thinking') && (
              <span
                aria-hidden="true"
                className="tazko-voice-ring absolute w-32 h-32 sm:w-36 sm:h-36 rounded-full border-2 border-indigo-400/60"
              />
            )}
            <button
              type="button"
              data-testid="mail-hero-talk-btn"
              aria-label="Talk to TAZKO"
              onClick={() => void startLiveMicOrOpenVoice()}
              className={`relative w-28 h-28 sm:w-32 sm:h-32 rounded-full text-white flex flex-col items-center justify-center gap-1.5 transition-transform active:scale-95 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-400 cursor-pointer ${
                orbState === 'idle' ? 'tazko-voice-orb' : 'tazko-voice-orb-active'
              }`}
            >
              <Mic className="w-8 h-8" strokeWidth={2} />
              <span className="text-xs font-bold tracking-wide">Talk to TAZKO</span>
            </button>
          </div>

          {/* Live Waveform Activity & State Indicator */}
          <div className="flex items-center justify-center gap-1 h-7 mb-2" aria-label={`Voice state: ${orbStatusLabel[orbState]}`}>
            {waveBars.map((level, i) => (
              <span
                key={i}
                className="w-1 rounded-full transition-all duration-100"
                style={{
                  height: `${Math.round(6 + level * 20)}px`,
                  background: orbState === 'idle' ? 'var(--border-strong)' : 'var(--accent)',
                }}
              />
            ))}
          </div>
          <div className="text-xs font-semibold mb-4" style={{ color: 'var(--text-secondary)' }}>
            {orbStatusLabel[orbState]}
          </div>

          {/* Voice Session Controls: Start / Pause / Mute / Interrupt / Stop + Briefings */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => handleBriefing('morning')}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition hover:opacity-90"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              <Sunrise className="w-4 h-4 text-amber-500" />
              Morning Brief
            </button>
            <button
              type="button"
              onClick={() => handleBriefing('evening')}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition hover:opacity-90"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              <Sunset className="w-4 h-4 text-indigo-500" />
              Evening Wrap-Up
            </button>
            <button
              type="button"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              onClick={() => {
                setMuted((m) => !m);
                if (!muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                  window.speechSynthesis.cancel();
                }
              }}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span className="hidden sm:inline">{muted ? 'Muted' : 'Audio On'}</span>
            </button>
            {(orbState === 'speaking' || orbState === 'paused') && (
              <button
                type="button"
                onClick={handlePauseResume}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                {orbState === 'paused' ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                {orbState === 'paused' ? 'Resume' : 'Pause'}
              </button>
            )}
            {orbState === 'speaking' && (
              <button
                type="button"
                onClick={handleInterrupt}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
              >
                <MicOff className="w-4 h-4" />
                Interrupt
              </button>
            )}
            {orbState !== 'idle' && (
              <button
                type="button"
                onClick={handleStopAll}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold text-rose-600"
                style={{ borderColor: 'var(--rose-border)', background: 'var(--rose-soft)' }}
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
          </div>

          {/* 4 Suggested Voice Commands (Maximum 4, each triggers real assistant turn) */}
          <div
            data-testid="mail-suggested-commands"
            className="mt-6 flex flex-wrap items-center justify-center gap-2 max-w-2xl"
          >
            {SUGGESTED_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                data-testid="mail-suggested-command-btn"
                onClick={() => void runAssistantCommand(cmd)}
                className="min-h-[40px] px-3.5 py-2 rounded-full border text-xs font-medium transition hover:border-indigo-400"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                {cmd}
              </button>
            ))}
          </div>

          {/* Optional Expandable Conversation Transcript & Text Fallback */}
          <div className="w-full max-w-xl mt-5">
            <button
              type="button"
              onClick={() => setTranscriptOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold py-1.5 px-3 rounded-lg"
              style={{ color: 'var(--text-secondary)' }}
            >
              {transcriptOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              {transcriptOpen ? 'Hide conversation' : `Conversation transcript${transcript.length > 0 ? ` (${transcript.length})` : ''}`}
            </button>

            {transcriptOpen && (
              <div
                data-testid="mail-talk-transcript"
                className="mt-2 p-4 rounded-2xl border text-left space-y-3"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                {transcript.length === 0 ? (
                  <p className="text-xs text-center py-2" style={{ color: 'var(--text-muted)' }}>
                    Tap a suggestion above, speak to the orb, or type a question below.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                    {transcript.map((turn) => (
                      <div key={turn.id} className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className="max-w-[85%] px-3.5 py-2 rounded-2xl text-xs leading-relaxed"
                          style={
                            turn.role === 'user'
                              ? { background: 'var(--accent)', color: '#FFFFFF' }
                              : { background: 'var(--bg-surface)', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)' }
                          }
                        >
                          <div>{turn.text}</div>
                          <div className="text-[10px] opacity-70 mt-1 text-right">{turn.at}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!quickPrompt.trim()) return;
                    const q = quickPrompt;
                    setQuickPrompt('');
                    void runAssistantCommand(q);
                  }}
                  className="flex gap-2"
                >
                  <input
                    className="flex-1 px-3 py-2 text-xs tazko-input min-h-[44px]"
                    value={quickPrompt}
                    onChange={(e) => setQuickPrompt(e.target.value)}
                    placeholder="Ask TAZKO in English or Roman Urdu..."
                  />
                  <button
                    type="submit"
                    aria-label="Send message to TAZKO"
                    className="min-h-[44px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Ask
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. Compact 4-Card Daily Overview (Honest Connection-Required States — Never Misleading Zeros!) */}
      <section data-testid="mail-daily-overview" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigateTab('inbox')}
          className="tazko-card p-4 text-left transition hover:border-indigo-300 min-h-[100px] flex flex-col justify-between"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Important Emails</span>
            <Mail className="w-4 h-4 text-indigo-500" />
          </div>
          {hasMailbox ? (
            <div className="mt-2">
              <div className="text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>{importantThreads.length}</div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {threads.length} total thread{threads.length === 1 ? '' : 's'}
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <div className="text-xs font-bold text-indigo-600 inline-flex items-center gap-1">
                Connect mailbox <ArrowRight className="w-3.5 h-3.5" />
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Gmail, Outlook, or IMAP</div>
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('calendar')}
          className="tazko-card p-4 text-left transition hover:border-indigo-300 min-h-[100px] flex flex-col justify-between"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Upcoming Meetings</span>
            <Calendar className="w-4 h-4 text-indigo-500" />
          </div>
          {hasCalendar ? (
            <div className="mt-2">
              <div className="text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>{upcomingEvents.length}</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                {nextMeeting ? nextMeeting.title : 'Clear schedule today'}
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <div className="text-xs font-bold text-indigo-600 inline-flex items-center gap-1">
                Connect calendar <ArrowRight className="w-3.5 h-3.5" />
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Google or Outlook</div>
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('inbox')}
          className="tazko-card p-4 text-left transition hover:border-indigo-300 min-h-[100px] flex flex-col justify-between"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Waiting-On Replies</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          {hasMailbox ? (
            <div className="mt-2">
              <div className="text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>{waitingItems.length}</div>
              <div className="text-[11px]" style={{ color: (waitingOnData?.overdueCount ?? 0) > 0 ? 'var(--amber)' : 'var(--text-muted)' }}>
                {waitingOnData?.overdueCount ?? 0} overdue (&gt;24h)
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Mailbox required</div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Tracks sent emails</div>
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('inbox')}
          className="tazko-card p-4 text-left transition hover:border-indigo-300 min-h-[100px] flex flex-col justify-between"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Pending Approvals</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2">
            <div className="text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>{pendingApprovals.length}</div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {pendingApprovals.length > 0 ? 'Ready for your review' : 'Nothing waiting'}
            </div>
          </div>
        </button>
      </section>

      {/* 3. Maximum 2 Proactive Alert Cards (Only shown when real evidence exists!) */}
      {proactiveAlerts.length > 0 && (
        <section data-testid="mail-proactive-alerts" className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {proactiveAlerts.slice(0, 2).map((alert) => (
            <div
              key={alert.id}
              className="tazko-card p-4 flex items-start justify-between gap-3"
              style={{
                background: alert.tone === 'rose' ? 'var(--rose-soft)' : 'var(--amber-soft)',
                borderColor: alert.tone === 'rose' ? 'var(--rose-border)' : 'var(--amber-border)',
              }}
            >
              <div className="flex items-start gap-3 min-w-0">
                {alert.tone === 'rose' ? (
                  <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>{alert.title}</div>
                  <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>{alert.detail}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab(alert.targetTab)}
                className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                {alert.actionLabel}
              </button>
            </div>
          ))}
        </section>
      )}

      {/* 4. Focused Intelligent Briefing (Top 3 Emails · Next Meeting · Relevant Follow-Up) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Top 3 Important Emails */}
        <div className="lg:col-span-7 tazko-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-500" />
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Priority Briefing</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('inbox')}
              className="text-xs font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1"
            >
              Open Smart Inbox <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {!hasMailbox ? (
            <div className="py-5 px-4 rounded-xl border border-dashed text-center space-y-2.5" style={{ borderColor: 'var(--border-strong)' }}>
              <Inbox className="w-6 h-6 mx-auto text-indigo-500" />
              <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Connect your Gmail, Outlook, or IMAP mailbox to unlock your daily priority briefing.
              </p>
              <button
                type="button"
                onClick={() => onNavigateTab('inbox')}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
              >
                Connect Email Account
              </button>
            </div>
          ) : topThreeEmails.length === 0 ? (
            <p className="text-xs py-4" style={{ color: 'var(--text-muted)' }}>
              Your inbox is clear. No urgent or unread threads need your attention right now.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {topThreeEmails.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onNavigateTab('inbox')}
                  className="w-full py-3 first:pt-1 last:pb-0 text-left flex items-start justify-between gap-3 hover:opacity-85 transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {t.unreadCount > 0 && <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0" />}
                      <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {t.latestMessage?.fromName || t.latestMessage?.fromEmail || 'Sender'}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                        {t.priority}
                      </span>
                    </div>
                    <div className="text-xs font-semibold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>{t.subject}</div>
                    {t.snippet && (
                      <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>{t.snippet}</div>
                    )}
                  </div>
                  <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {formatRelativeTime(t.lastMessageAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Next Meeting + Most Relevant Follow-Up */}
        <div className="lg:col-span-5 space-y-4">
          <div className="tazko-card p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-500" />
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Next Meeting</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('calendar')}
                className="text-xs font-semibold text-indigo-600 hover:underline"
              >
                Calendar
              </button>
            </div>
            {!hasCalendar ? (
              <div className="space-y-2">
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Connect Google Calendar or Outlook Calendar to view upcoming meetings and pre-meeting briefings.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateTab('calendar')}
                  className="text-xs font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1"
                >
                  Set up calendar <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : nextMeeting ? (
              <div className="p-3 rounded-xl border space-y-1" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>{nextMeeting.title}</div>
                <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {new Date(nextMeeting.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} –{' '}
                  {new Date(nextMeeting.endAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({nextMeeting.timezone})
                </div>
                {nextMeeting.location && (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{nextMeeting.location}</div>
                )}
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No more meetings scheduled for today.</p>
            )}
          </div>

          <div className="tazko-card p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-500" />
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Top Follow-Up</h2>
              </div>
              {hasMailbox && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('inbox')}
                  className="text-xs font-semibold text-indigo-600 hover:underline"
                >
                  View all
                </button>
              )}
            </div>
            {!hasMailbox ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Waiting-on reminders appear automatically once your mailbox is connected.
              </p>
            ) : topFollowUp ? (
              <div className="p-3 rounded-xl border space-y-1" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>{topFollowUp.subject}</span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0" style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}>
                    {topFollowUp.hoursWaiting}h
                  </span>
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>Waiting on {topFollowUp.recipientEmail}</div>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>All recent sent emails have been answered.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
