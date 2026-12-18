'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar as CalendarIcon,
  Check,
  Clock,
  ExternalLink,
  Globe,
  Link2,
  MapPin,
  Mic,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatFriendlyMailError,
  type MailCalendarAccount,
  type MailCalendarEvent,
  type MailMeetingProposal,
} from './mail-utils';

type CalendarViewMode = 'today' | 'week' | 'month' | 'agenda';

interface PreMeetingBrief {
  found: boolean;
  message?: string;
  event?: { title: string; startAt: string; location?: string | null; meetingLink?: string | null };
  relatedEmailThreads?: Array<{ id: string; subject: string; summary: string | null }>;
  openCommitments?: Array<{ id: string; customerName: string; summary: string }>;
}

export function MailCalendarView({
  workspace,
  onOpenVoice,
}: {
  workspace: WorkspaceSummary;
  onOpenVoice: () => void;
}) {
  const { showToast, language } = useUiStore();
  const qc = useQueryClient();

  const [viewMode, setViewMode] = useState<CalendarViewMode>('today');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [slotsOpen, setSlotsOpen] = useState(false);
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);

  // Create Meeting Proposal Form
  const [propTitle, setPropTitle] = useState('');
  const [propAttendee, setPropAttendee] = useState('');
  const [propStart, setPropStart] = useState('');
  const [propEnd, setPropEnd] = useState('');
  const [propBusy, setPropBusy] = useState(false);

  // Local Sandbox Calendar Form
  const [sandboxName, setSandboxName] = useState('Personal Calendar (Local Test)');
  const [sandboxProvider, setSandboxProvider] = useState<'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR'>('GOOGLE_CALENDAR');

  // Pre-meeting AI briefing
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [preMeetingBrief, setPreMeetingBrief] = useState<PreMeetingBrief | null>(null);

  const apiRange = viewMode === 'today' ? 'today' : '7d';

  const { data: schedule } = useQuery({
    queryKey: ['exec-calendar-schedule', workspace.id, apiRange],
    queryFn: () =>
      apiFetch<{
        timezone: string;
        label: string;
        connectedCalendarsCount: number;
        events: MailCalendarEvent[];
        pendingProposals: MailMeetingProposal[];
      }>(`/api/v1/workspaces/${workspace.id}/calendar/schedule?range=${apiRange}`, { workspaceId: workspace.id }),
  });

  const { data: calAccountsData } = useQuery({
    queryKey: ['exec-calendar-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: MailCalendarAccount[] }>(`/api/v1/workspaces/${workspace.id}/calendar/accounts`, {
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
  });

  const accounts = calAccountsData?.accounts ?? [];
  const events = schedule?.events ?? [];
  const pendingProposals = schedule?.pendingProposals ?? [];
  const timezone = schedule?.timezone ?? availability?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Karachi';

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? events[0] ?? null,
    [events, selectedEventId],
  );

  const googleAccounts = accounts.filter((a) => a.provider === 'GOOGLE_CALENDAR');
  const outlookAccounts = accounts.filter((a) => a.provider === 'MICROSOFT_CALENDAR');

  const isLiveAccount = (acc: MailCalendarAccount) => acc.status === 'CONNECTED' || acc.status === 'ACTIVE';

  // Month grid helper (current month)
  const monthDays = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateStr: string }> = [];
    for (let i = 0; i < firstDay; i++) cells.push({ day: null, dateStr: `pad-${i}` });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, dateStr });
    }
    return { label: now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), cells, today: now.getDate() };
  }, []);

  // Week days helper (next 7 days)
  const weekDays = useMemo(() => {
    const days: Array<{ key: string; weekday: string; dayNum: number; events: MailCalendarEvent[] }> = [];
    const base = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      days.push({
        key,
        weekday: d.toLocaleDateString(undefined, { weekday: 'short' }),
        dayNum: d.getDate(),
        events: events.filter((ev) => ev.startAt.slice(0, 10) === key),
      });
    }
    return days;
  }, [events]);

  async function startCalendarOAuth(provider: 'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR') {
    setOauthNotice(null);
    try {
      const res = await apiFetch<{ configured: boolean; authUrl: string | null; complianceNotice: string; missingEnv?: string[] }>(
        `/api/v1/workspaces/${workspace.id}/calendar/oauth/start?provider=${provider}&scopePreset=READ_WRITE_EVENTS`,
        { workspaceId: workspace.id },
      );
      if (res.configured && res.authUrl) {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
        showToast(`Opening secure ${provider === 'GOOGLE_CALENDAR' ? 'Google' : 'Microsoft'} Calendar sign-in...`);
      } else {
        setManageOpen(true);
        setOauthNotice(
          `${provider === 'GOOGLE_CALENDAR' ? 'Google' : 'Microsoft'} Calendar OAuth is not configured yet on this deployment. You can add a local test calendar below for availability and proposal testing.`,
        );
      }
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Unable to start calendar sign-in.'));
    }
  }

  async function addLocalSandboxCalendar() {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/calendar/accounts`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          provider: sandboxProvider,
          displayName: sandboxName.trim() || 'Personal Calendar (Local Test)',
          ownershipScope: 'PRIVATE_USER',
          scopePreset: 'READ_WRITE_EVENTS',
          timezone,
        },
      });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-avail', workspace.id] });
      showToast('Local test calendar added (sandbox mode — live invites require OAuth).');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not add calendar.'));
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
      showToast(res.notice ?? (res.ok ? `Synced ${res.syncedCount} events.` : res.error ?? 'Calendar sync failed.'));
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Calendar sync failed.'));
    }
  }

  async function disconnectCalendar(accountId: string) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/calendar/accounts/${accountId}`, {
        method: 'DELETE',
        workspaceId: workspace.id,
      });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      showToast('Calendar disconnected.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not disconnect calendar.'));
    }
  }

  async function submitProposal(e: React.FormEvent) {
    e.preventDefault();
    if (!propTitle.trim() || !propStart || !propEnd) {
      showToast('Enter a title, start time, and end time.');
      return;
    }
    setPropBusy(true);
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/calendar/proposals`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          title: propTitle.trim(),
          attendees: propAttendee.includes('@') ? [{ email: propAttendee.trim() }] : [],
          proposedStartAt: new Date(propStart).toISOString(),
          proposedEndAt: new Date(propEnd).toISOString(),
          timezone,
        },
      });
      setPropTitle('');
      setPropAttendee('');
      setPropStart('');
      setPropEnd('');
      setCreateOpen(false);
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      showToast('Meeting proposal saved — approve explicitly below to book.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not create meeting proposal.'));
    } finally {
      setPropBusy(false);
    }
  }

  async function approveProposal(p: MailMeetingProposal) {
    try {
      const res = await apiFetch<{ notice: string }>(
        `/api/v1/workspaces/${workspace.id}/calendar/proposals/${p.id}/approve`,
        { method: 'POST', workspaceId: workspace.id, body: { expectedVersion: p.version } },
      );
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-avail', workspace.id] });
      showToast(res.notice);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Booking blocked — slot may no longer be available.'));
    }
  }

  async function cancelProposal(proposalId: string) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/calendar/proposals/${proposalId}/cancel`, {
        method: 'POST',
        workspaceId: workspace.id,
      });
      void qc.invalidateQueries({ queryKey: ['exec-calendar-schedule', workspace.id] });
      showToast('Meeting proposal cancelled.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not cancel proposal.'));
    }
  }

  async function loadPreMeetingBrief(eventId?: string) {
    setBriefingBusy(true);
    try {
      const res = await apiFetch<PreMeetingBrief>(
        `/api/v1/workspaces/${workspace.id}/calendar/pre-meeting-briefing${eventId ? `?eventId=${eventId}` : ''}`,
        { workspaceId: workspace.id },
      );
      setPreMeetingBrief(res);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not prepare pre-meeting briefing.'));
    } finally {
      setBriefingBusy(false);
    }
  }

  function speakPreMeetingBrief() {
    if (!preMeetingBrief?.event || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const text = `Upcoming meeting: ${preMeetingBrief.event.title}. ${
      preMeetingBrief.relatedEmailThreads?.length
        ? `You have ${preMeetingBrief.relatedEmailThreads.length} related email threads.`
        : 'No prior email threads found.'
    } ${
      preMeetingBrief.openCommitments?.length
        ? `There are ${preMeetingBrief.openCommitments.length} open commitments to remember.`
        : ''
    }`;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    window.speechSynthesis.speak(u);
  }

  function pickSlotForNewMeeting(startAt: string, endAt: string) {
    const toLocalInput = (iso: string) => {
      const d = new Date(iso);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    setPropStart(toLocalInput(startAt));
    setPropEnd(toLocalInput(endAt));
    setSlotsOpen(false);
    setCreateOpen(true);
  }

  return (
    <div data-testid="mail-calendar-workspace" className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
              Calendar
            </h1>
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <Globe className="w-3 h-3 text-indigo-600" />
              <span>{timezone}</span>
            </span>
          </div>

          {/* Connection Status Pills (Honest Live vs Local/Sandbox vs Disconnected) */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium ${
                googleAccounts.some(isLiveAccount)
                  ? 'bg-emerald-50 text-emerald-700'
                  : googleAccounts.length > 0
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-slate-100 text-slate-600'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              Google Calendar:{' '}
              {googleAccounts.some(isLiveAccount) ? 'Live' : googleAccounts.length > 0 ? 'Local Test' : 'Not connected'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium ${
                outlookAccounts.some(isLiveAccount)
                  ? 'bg-emerald-50 text-emerald-700'
                  : outlookAccounts.length > 0
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-slate-100 text-slate-600'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              Outlook Calendar:{' '}
              {outlookAccounts.some(isLiveAccount) ? 'Live' : outlookAccounts.length > 0 ? 'Local Test' : 'Not connected'}
            </span>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSlotsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold hover:border-indigo-400 min-h-[40px]"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <Clock className="w-3.5 h-3.5 text-indigo-600" />
            <span>Find Free Slots</span>
          </button>
          <button
            type="button"
            onClick={onOpenVoice}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold hover:border-indigo-400 min-h-[40px]"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <Mic className="w-3.5 h-3.5 text-indigo-600" />
            <span>Voice Scheduler</span>
          </button>
          <button
            type="button"
            onClick={() => setManageOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold hover:border-indigo-400 min-h-[40px]"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Connect</span>
          </button>
          <button
            type="button"
            data-testid="calendar-new-meeting-btn"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>New Meeting</span>
          </button>
        </div>
      </div>

      {/* View Switcher: Today / Week / Month / Agenda */}
      <div
        className="inline-flex items-center p-1 rounded-2xl border gap-1"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {(
          [
            ['today', 'Today'],
            ['week', 'Week'],
            ['month', 'Month'],
            ['agenda', 'Agenda'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`calendar-view-${id}`}
            onClick={() => setViewMode(id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              viewMode === id ? 'bg-indigo-600 text-white shadow-xs' : ''
            }`}
            style={viewMode === id ? undefined : { color: 'var(--text-secondary)' }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Collapsible Manage / Connect Calendars Drawer */}
      {manageOpen && (
        <section
          className="rounded-3xl border p-5 space-y-4"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-sm">Connected Calendars</h2>
            <button type="button" onClick={() => setManageOpen(false)} aria-label="Close calendar connections">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void startCalendarOAuth('GOOGLE_CALENDAR')}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
            >
              Connect Google Calendar
            </button>
            <button
              type="button"
              onClick={() => void startCalendarOAuth('MICROSOFT_CALENDAR')}
              className="px-4 py-2 rounded-xl border text-xs font-bold hover:border-indigo-400"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Connect Outlook Calendar
            </button>
          </div>

          {oauthNotice && (
            <div className="p-3 rounded-xl text-xs bg-amber-50 border border-amber-200 text-amber-950">
              {oauthNotice}
            </div>
          )}

          {accounts.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="p-3 rounded-2xl border flex items-center justify-between gap-2 text-xs"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">{acc.displayName}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {acc.provider === 'GOOGLE_CALENDAR' ? 'Google' : 'Outlook'} ·{' '}
                      {isLiveAccount(acc) ? 'Live synced' : 'Local test mode'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void syncCalendar(acc.id)}
                      aria-label="Sync calendar"
                      className="p-1.5 rounded-lg border"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void disconnectCalendar(acc.id)}
                      aria-label="Disconnect calendar"
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Clearly Separated Local Test / Sandbox Calendar Option */}
          <div
            className="pt-3 border-t flex flex-col sm:flex-row sm:items-center gap-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <select
              value={sandboxProvider}
              onChange={(e) => setSandboxProvider(e.target.value as 'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR')}
              className="px-3 py-2 rounded-xl text-xs tazko-input"
            >
              <option value="GOOGLE_CALENDAR">Google (Local Test)</option>
              <option value="MICROSOFT_CALENDAR">Outlook (Local Test)</option>
            </select>
            <input
              type="text"
              value={sandboxName}
              onChange={(e) => setSandboxName(e.target.value)}
              placeholder="Calendar label"
              className="flex-1 px-3 py-2 rounded-xl text-xs tazko-input"
            />
            <button
              type="button"
              data-testid="add-sandbox-calendar-btn"
              onClick={() => void addLocalSandboxCalendar()}
              className="px-3.5 py-2 rounded-xl border text-xs font-bold hover:border-indigo-400 shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              + Add Local Test Calendar
            </button>
          </div>
        </section>
      )}

      {/* Collapsible Free Slots Finder */}
      {slotsOpen && (
        <section
          className="rounded-3xl border p-5 space-y-3"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-extrabold text-sm">Available 30-Minute Slots Today</h2>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Click any slot to propose a meeting. Availability is re-checked live before booking.
              </p>
            </div>
            <button type="button" onClick={() => setSlotsOpen(false)} aria-label="Close free slots">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(availability?.availableSlots ?? []).slice(0, 10).map((slot) => (
              <button
                key={slot.startAt}
                type="button"
                onClick={() => pickSlotForNewMeeting(slot.startAt, slot.endAt)}
                className="px-3 py-2 rounded-xl border text-xs font-semibold hover:border-indigo-500 hover:text-indigo-700 transition"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                {slot.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Pending Meeting Proposals Awaiting Explicit Approval */}
      {pendingProposals.length > 0 && (
        <section
          className="rounded-3xl border border-indigo-200 p-4 space-y-2.5"
          style={{ background: 'var(--bg-subtle)' }}
        >
          <div className="flex items-center gap-2 text-xs font-extrabold text-indigo-700">
            <Sparkles className="w-4 h-4" />
            <span>Meeting Proposals Awaiting Your Approval ({pendingProposals.length})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingProposals.map((p) => (
              <div
                key={p.id}
                className="p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0">
                  <div className="font-bold truncate">{p.title}</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {new Date(p.proposedStartAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void approveProposal(p)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 text-white font-bold text-[11px]"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Approve &amp; Book</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelProposal(p.id)}
                    aria-label="Cancel proposal"
                    className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Main Split: Schedule Views (Left/Center) + Selected Event Details & AI Brief (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          className="lg:col-span-7 xl:col-span-8 rounded-3xl border p-5 space-y-4"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {accounts.length === 0 && events.length === 0 ? (
            <div className="py-12 text-center space-y-4 max-w-md mx-auto">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <CalendarIcon className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="font-extrabold text-base">Connect your calendar</h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Link Google Calendar or Outlook to view your schedule, find free slots by voice, and get pre-meeting briefs before every call.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void startCalendarOAuth('GOOGLE_CALENDAR')}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                >
                  Connect Google
                </button>
                <button
                  type="button"
                  onClick={() => void startCalendarOAuth('MICROSOFT_CALENDAR')}
                  className="px-4 py-2 rounded-xl border text-xs font-bold"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Connect Outlook
                </button>
                <button
                  type="button"
                  data-testid="add-sandbox-calendar-btn"
                  onClick={() => void addLocalSandboxCalendar()}
                  className="px-4 py-2 rounded-xl border text-xs font-semibold"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  Try Local Test Calendar
                </button>
              </div>
            </div>
          ) : viewMode === 'week' ? (
            <div className="grid grid-cols-1 sm:grid-cols-7 gap-2">
              {weekDays.map((d) => (
                <div
                  key={d.key}
                  className="rounded-2xl border p-2.5 space-y-2 min-h-[140px]"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                >
                  <div className="text-center pb-1.5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="text-[10px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
                      {d.weekday}
                    </div>
                    <div className="text-sm font-extrabold">{d.dayNum}</div>
                  </div>
                  <div className="space-y-1">
                    {d.events.length === 0 ? (
                      <div className="text-[10px] text-center py-2" style={{ color: 'var(--text-muted)' }}>
                        Clear
                      </div>
                    ) : (
                      d.events.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelectedEventId(ev.id)}
                          className={`w-full text-left p-1.5 rounded-lg text-[11px] font-semibold truncate ${
                            selectedEvent?.id === ev.id ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-800'
                          }`}
                        >
                          {new Date(ev.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} {ev.title}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : viewMode === 'month' ? (
            <div className="space-y-3">
              <div className="font-bold text-sm">{monthDays.label}</div>
              <div className="grid grid-cols-7 gap-1.5 text-center">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d} className="text-[10px] font-bold uppercase py-1" style={{ color: 'var(--text-muted)' }}>
                    {d}
                  </div>
                ))}
                {monthDays.cells.map((cell) => {
                  const dayEvents = cell.day ? events.filter((ev) => ev.startAt.slice(0, 10) === cell.dateStr) : [];
                  return (
                    <div
                      key={cell.dateStr}
                      className={`min-h-[60px] p-1.5 rounded-xl border text-left ${
                        cell.day === monthDays.today ? 'border-indigo-500' : ''
                      }`}
                      style={{
                        borderColor: cell.day === monthDays.today ? undefined : 'var(--border-subtle)',
                        background: cell.day ? 'var(--bg-subtle)' : 'transparent',
                      }}
                    >
                      {cell.day && (
                        <>
                          <div className="text-[11px] font-bold">{cell.day}</div>
                          {dayEvents.slice(0, 2).map((ev) => (
                            <button
                              key={ev.id}
                              type="button"
                              onClick={() => setSelectedEventId(ev.id)}
                              className="mt-0.5 block w-full text-left truncate text-[10px] px-1 py-0.5 rounded bg-indigo-100 text-indigo-800 font-medium"
                            >
                              {ev.title}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : events.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CalendarIcon className="w-7 h-7 mx-auto opacity-40" />
              <div className="font-bold text-sm">
                {viewMode === 'today' ? 'No meetings scheduled today' : 'No upcoming meetings in this range'}
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Use Find Free Slots or Voice Scheduler to book time when needed.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {events.map((ev) => {
                const isSelected = selectedEvent?.id === ev.id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setSelectedEventId(ev.id);
                      setPreMeetingBrief(null);
                    }}
                    className={`w-full text-left p-4 rounded-2xl border transition flex items-start justify-between gap-3 ${
                      isSelected ? 'border-indigo-500 shadow-xs' : 'hover:border-indigo-300'
                    }`}
                    style={{
                      background: isSelected ? 'var(--bg-active)' : 'var(--bg-subtle)',
                      borderColor: isSelected ? undefined : 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="font-bold text-sm truncate">{ev.title}</div>
                      <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-indigo-600" />
                          {new Date(ev.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} –{' '}
                          {new Date(ev.endAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {ev.location && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin className="w-3.5 h-3.5" />
                            {ev.location}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 shrink-0">
                      {ev.calendarName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Event Detail & Pre-Meeting AI Briefing */}
        <aside
          className="lg:col-span-5 xl:col-span-4 rounded-3xl border p-5 space-y-4"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {!selectedEvent ? (
            <div className="py-10 text-center space-y-2">
              <Sparkles className="w-6 h-6 mx-auto text-indigo-600 opacity-70" />
              <h3 className="font-bold text-sm">Meeting Intelligence</h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Select any meeting to inspect participants, related emails, open commitments, and a spoken pre-meeting brief.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                  {selectedEvent.calendarName}
                </span>
                <h2 className="font-extrabold text-lg leading-snug" style={{ fontFamily: 'var(--font-display)' }}>
                  {selectedEvent.title}
                </h2>
                <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                  <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span>
                    {new Date(selectedEvent.startAt).toLocaleString([], {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    ({selectedEvent.timezone || timezone})
                  </span>
                </div>
              </div>

              {(selectedEvent.location || selectedEvent.meetingLink) && (
                <div className="space-y-1.5 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  {selectedEvent.location && (
                    <div className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span>{selectedEvent.location}</span>
                    </div>
                  )}
                  {selectedEvent.meetingLink && (
                    <a
                      href={selectedEvent.meetingLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:underline"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Join meeting link</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}

              {selectedEvent.attendees.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <Users className="w-3.5 h-3.5" />
                    <span>Participants ({selectedEvent.attendees.length})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedEvent.attendees.map((a, idx) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium border"
                        style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                      >
                        {a.name || a.email}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Pre-Meeting AI Briefing */}
              <div className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="calendar-premeeting-brief-btn"
                    disabled={briefingBusy}
                    onClick={() => void loadPreMeetingBrief(selectedEvent.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{briefingBusy ? 'Preparing brief...' : 'Pre-Meeting AI Brief'}</span>
                  </button>
                  {preMeetingBrief?.found && (
                    <button
                      type="button"
                      onClick={speakPreMeetingBrief}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border text-xs font-semibold"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Listen</span>
                    </button>
                  )}
                </div>

                {preMeetingBrief && (
                  <div
                    className="p-3.5 rounded-2xl border text-xs space-y-2"
                    style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                  >
                    {preMeetingBrief.message && <p>{preMeetingBrief.message}</p>}
                    <div>
                      <div className="font-bold text-[11px] uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>
                        Related Email History
                      </div>
                      {(preMeetingBrief.relatedEmailThreads?.length ?? 0) === 0 ? (
                        <p style={{ color: 'var(--text-muted)' }}>No prior email threads matched participants.</p>
                      ) : (
                        preMeetingBrief.relatedEmailThreads!.slice(0, 3).map((t) => (
                          <div key={t.id} className="truncate font-medium">
                            · {t.subject}
                          </div>
                        ))
                      )}
                    </div>
                    {(preMeetingBrief.openCommitments?.length ?? 0) > 0 && (
                      <div>
                        <div className="font-bold text-[11px] uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>
                          Open Commitments
                        </div>
                        {preMeetingBrief.openCommitments!.slice(0, 3).map((c) => (
                          <div key={c.id} className="text-[11px]">
                            · {c.customerName}: {c.summary}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Create Meeting Proposal Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={submitProposal}
            className="w-full max-w-md rounded-3xl border p-6 space-y-4 shadow-2xl"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base" style={{ fontFamily: 'var(--font-display)' }}>
                Propose New Meeting
              </h2>
              <button type="button" onClick={() => setCreateOpen(false)} aria-label="Close new meeting modal">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Proposals require your explicit approval before sending calendar invites.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Meeting Title</label>
                <input
                  type="text"
                  required
                  value={propTitle}
                  onChange={(e) => setPropTitle(e.target.value)}
                  placeholder="e.g. Q2 Strategy Sync"
                  className="w-full px-3 py-2 text-sm tazko-input"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Participant Email (optional)</label>
                <input
                  type="email"
                  value={propAttendee}
                  onChange={(e) => setPropAttendee(e.target.value)}
                  placeholder="colleague@company.com"
                  className="w-full px-3 py-2 text-sm tazko-input"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold mb-1">Start</label>
                  <input
                    type="datetime-local"
                    required
                    value={propStart}
                    onChange={(e) => setPropStart(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs tazko-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">End</label>
                  <input
                    type="datetime-local"
                    required
                    value={propEnd}
                    onChange={(e) => setPropEnd(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs tazko-input"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl border text-xs font-semibold"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={propBusy}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-60"
              >
                {propBusy ? 'Creating...' : 'Create Proposal'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
