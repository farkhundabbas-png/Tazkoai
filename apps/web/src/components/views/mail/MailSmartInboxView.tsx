'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  BellOff,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileSearch,
  FileText,
  Forward,
  History,
  Inbox,
  Loader2,
  Mail,
  MailCheck,
  MailOpen,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldBan,
  Sparkles,
  Star,
  Ticket,
  Trash2,
  UserCheck,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  formatFriendlyMailError,
  formatRelativeTime,
  type MailActionQueueItem,
  type MailEmailAccount,
  type MailSecurityAlert,
  type MailThreadRow,
  type MailVaultItem,
  type MailWaitingOnItem,
} from './mail-utils';

type InboxFilter =
  | 'all'
  | 'inbox'
  | 'sent'
  | 'drafts'
  | 'archive'
  | 'spam'
  | 'trash'
  | 'important'
  | 'unread'
  | 'waiting'
  | 'meetings'
  | 'vault'
  | 'noise';

interface FolderCounts {
  inbox: number;
  sent: number;
  drafts: number;
  archive: number;
  spam: number;
  trash: number;
  all: number;
  important: number;
  unread: number;
  noise: number;
}

interface ThreadDetail {
  id: string;
  subject: string;
  account: { id: string; provider: string; displayName: string; emailAddress: string | null; signaturePreview: string };
  priority: string;
  priorityReason: string | null;
  needsReply: boolean;
  intelligence: {
    originalRequest: string | null;
    latestRequest: string | null;
    incrementalSummary: string | null;
    openQuestions: string[];
    deadlines: string[];
  };
  messages: Array<{
    id: string;
    direction: string;
    fromEmail: string;
    fromName: string | null;
    toRecipients: string[];
    ccRecipients: string[];
    subject: string;
    bodyPlain: string;
    latestVisibleText: string;
    bodyHtmlSanitized: string | null;
    hasQuotedContent: boolean;
    receivedAt: string;
    attachments: Array<{
      id: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      summary: string | null;
      hasExtractedText: boolean;
    }>;
  }>;
}

interface GuardrailWarning {
  code: string;
  severity: string;
  title: string;
  detail: string;
}

export function MailSmartInboxView({
  workspace,
  onOpenVoice,
}: {
  workspace: WorkspaceSummary;
  onOpenVoice: () => void;
}) {
  const { showToast, language } = useUiStore();
  const qc = useQueryClient();

  const [activeFilter, setActiveFilter] = useState<InboxFilter>('inbox');
  const [accountFilterId, setAccountFilterId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pageSize] = useState(40);
  const [extraThreads, setExtraThreads] = useState<MailThreadRow[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncRangeSelection, setSyncRangeSelection] = useState<Record<string, string>>({});
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [showHtml, setShowHtml] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 260);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    setExtraThreads([]);
  }, [activeFilter, accountFilterId, debouncedSearch, workspace.id]);

  // Contextual AI panels inside selected thread (hidden until user clicks)
  const [openContextPanel, setOpenContextPanel] = useState<'none' | 'summary' | 'xray' | 'relationship'>('none');
  const [xrayAttachmentId, setXrayAttachmentId] = useState<string>('');
  const [xrayQuestion, setXrayQuestion] = useState('');
  const [xrayBusy, setXrayBusy] = useState(false);
  const [xrayResult, setXrayResult] = useState<{
    filename: string;
    answer: string;
    grounded: boolean;
    citations: Array<{ paragraphIndex: number; quote: string }>;
    keyHighlights: Array<{ tag: string; quote: string }>;
  } | null>(null);
  const [relBusy, setRelBusy] = useState(false);
  const [relData, setRelData] = useState<{
    query: string;
    authorizedEmailsCount: number;
    recentAuthorizedEmails: Array<{ threadId: string; subject: string; fromEmail: string; accountLabel: string; preview: string }>;
    chatAndBusinessRecords: Array<{ name: string; khataBalance: string; channels: Array<{ channel: string; lastPreview: string | null }> }>;
  } | null>(null);

  // Composer / Reply / Forward / Schedule modal
  const [composerOpen, setComposerOpen] = useState(false);
  const [composeMode, setComposeMode] = useState<'NEW' | 'REPLY' | 'REPLY_ALL' | 'FORWARD'>('NEW');
  const [composeAccountId, setComposeAccountId] = useState('');
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeBcc, setComposeBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeInstruction, setComposeInstruction] = useState('');
  const [composeScheduleAt, setComposeScheduleAt] = useState('');
  const [composeBusy, setComposeBusy] = useState(false);
  const [guardrailWarnings, setGuardrailWarnings] = useState<GuardrailWarning[]>([]);

  // Connect Account Drawer (Gmail / Outlook / IMAP)
  const [connectModal, setConnectModal] = useState<'none' | 'GMAIL' | 'OUTLOOK' | 'IMAP_SMTP'>('none');
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);
  const [accName, setAccName] = useState('');
  const [accEmail, setAccEmail] = useState('');
  const [accImapHost, setAccImapHost] = useState('');
  const [accSmtpHost, setAccSmtpHost] = useState('');
  const [accBusy, setAccBusy] = useState(false);

  // Pending Approvals slide-over
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [scheduleInputMap, setScheduleInputMap] = useState<Record<string, string>>({});

  // Queries
  const { data: accountsData, isLoading: accountsLoading } = useQuery({
    queryKey: ['email-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: MailEmailAccount[] }>(`/api/v1/workspaces/${workspace.id}/email/accounts`, {
        workspaceId: workspace.id,
      }),
    refetchInterval: (query) => {
      const list = query.state.data?.accounts ?? [];
      const busy = list.some(
        (a) => a.syncStatus === 'SYNCING' || a.backfillStatus === 'SYNCING' || a.backfillStatus === 'QUEUED',
      );
      return busy ? 2500 : false;
    },
  });

  const buildThreadsQuery = (offset: number) => {
    const q = new URLSearchParams();
    if (accountFilterId) q.set('accountId', accountFilterId);
    if (debouncedSearch) q.set('search', debouncedSearch);
    q.set('limit', String(pageSize));
    q.set('offset', String(offset));
    if (activeFilter === 'inbox') q.set('folder', 'INBOX');
    else if (activeFilter === 'sent') q.set('folder', 'SENT');
    else if (activeFilter === 'drafts') q.set('folder', 'DRAFTS');
    else if (activeFilter === 'archive') q.set('folder', 'ARCHIVE');
    else if (activeFilter === 'spam') q.set('folder', 'SPAM');
    else if (activeFilter === 'trash') q.set('folder', 'TRASH');
    else if (activeFilter === 'all') q.set('folder', 'ALL');
    else {
      q.set('folder', 'INBOX');
      if (activeFilter === 'important') q.set('filter', 'important');
      else if (activeFilter === 'unread') q.set('filter', 'unread');
      else if (activeFilter === 'meetings') q.set('filter', 'meetings');
      else if (activeFilter === 'vault') q.set('filter', 'bills_travel');
      else if (activeFilter === 'noise') q.set('filter', 'noise');
    }
    return q.toString();
  };

  const isAnyAccountSyncing = (accountsData?.accounts ?? []).some(
    (a) => a.syncStatus === 'SYNCING' || a.backfillStatus === 'SYNCING' || a.backfillStatus === 'QUEUED',
  );

  const { data: threadsData, isLoading: threadsLoading } = useQuery({
    queryKey: ['email-threads', workspace.id, accountFilterId, activeFilter, debouncedSearch],
    queryFn: () =>
      apiFetch<{
        threads: MailThreadRow[];
        total: number;
        hasMore: boolean;
        nextOffset: number;
        folderCounts?: FolderCounts;
      }>(`/api/v1/workspaces/${workspace.id}/email/threads?${buildThreadsQuery(0)}`, {
        workspaceId: workspace.id,
      }),
    refetchInterval: isAnyAccountSyncing ? 3500 : false,
  });

  const { data: threadDetailData, isLoading: detailLoading } = useQuery({
    queryKey: ['email-thread-detail', workspace.id, selectedThreadId],
    enabled: Boolean(selectedThreadId),
    queryFn: () =>
      apiFetch<{ thread: ThreadDetail }>(`/api/v1/workspaces/${workspace.id}/email/threads/${selectedThreadId}`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: threeLineData, isFetching: threeLineLoading } = useQuery({
    queryKey: ['exec-three-line', workspace.id, selectedThreadId],
    enabled: Boolean(selectedThreadId) && openContextPanel === 'summary',
    queryFn: () =>
      apiFetch<{
        subject: string;
        threeLineSummary: { actionNeeded: string; keyDecisions: string[]; openQuestions: string[] };
      }>(`/api/v1/workspaces/${workspace.id}/executive-mail/threads/${selectedThreadId}/three-line-summary`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: waitingOn } = useQuery({
    queryKey: ['exec-waiting-on', workspace.id],
    queryFn: () =>
      apiFetch<{ itemsCount: number; overdueCount: number; items: MailWaitingOnItem[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/waiting-on`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: securityAlerts } = useQuery({
    queryKey: ['exec-security-alerts', workspace.id],
    queryFn: () =>
      apiFetch<{ alerts: MailSecurityAlert[] }>(`/api/v1/workspaces/${workspace.id}/executive-mail/security-alerts`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: vaultData } = useQuery({
    queryKey: ['exec-vault', workspace.id, 'ALL'],
    queryFn: () =>
      apiFetch<{ count: number; items: MailVaultItem[] }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/vault?category=ALL`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: screenerData } = useQuery({
    queryKey: ['exec-screener', workspace.id],
    queryFn: () =>
      apiFetch<{
        firstTimeSenders: Array<{ senderEmail: string; senderName: string | null; latestSubject: string; isNewsletter: boolean }>;
        noiseNewsletters: Array<{ senderEmail: string; latestSubject: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/executive-mail/screener`, { workspaceId: workspace.id }),
  });

  const { data: actionsData } = useQuery({
    queryKey: ['comm-actions', workspace.id],
    queryFn: () =>
      apiFetch<{ items: MailActionQueueItem[] }>(`/api/v1/workspaces/${workspace.id}/communication/actions`, {
        workspaceId: workspace.id,
      }),
  });

  const accounts = accountsData?.accounts ?? [];
  const firstPageThreads = threadsData?.threads ?? [];
  const filteredThreads = useMemo(() => {
    const seen = new Set<string>();
    const combined: MailThreadRow[] = [];
    for (const t of [...firstPageThreads, ...extraThreads]) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        combined.push(t);
      }
    }
    return combined;
  }, [firstPageThreads, extraThreads]);
  const totalThreadsCount = threadsData?.total ?? filteredThreads.length;
  const hasMoreThreads = filteredThreads.length < totalThreadsCount;
  const folderCounts: FolderCounts = threadsData?.folderCounts ?? {
    inbox: 0,
    sent: 0,
    drafts: 0,
    archive: 0,
    spam: 0,
    trash: 0,
    all: 0,
    important: 0,
    unread: 0,
    noise: 0,
  };
  const selectedThread = threadDetailData?.thread ?? null;
  const selectedThreadAlerts = (securityAlerts?.alerts ?? []).filter((a) => a.threadId === selectedThread?.id);
  const pendingActions = (actionsData?.items ?? []).filter((a) =>
    ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SCHEDULED'].includes(a.status),
  );

  async function loadMoreThreads() {
    if (loadingMore || !hasMoreThreads) return;
    setLoadingMore(true);
    try {
      const res = await apiFetch<{ threads: MailThreadRow[] }>(
        `/api/v1/workspaces/${workspace.id}/email/threads?${buildThreadsQuery(filteredThreads.length)}`,
        { workspaceId: workspace.id },
      );
      if (res.threads?.length) {
        setExtraThreads((prev) => [...prev, ...res.threads]);
      }
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not load more emails.'));
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    setOpenContextPanel('none');
    setXrayResult(null);
    setRelData(null);
    setShowHtml(false);
  }, [selectedThreadId]);

  const threadAttachments = useMemo(
    () => (selectedThread?.messages ?? []).flatMap((m) => m.attachments),
    [selectedThread],
  );

  // Actions
  async function handleStartProviderOAuth(provider: 'GMAIL' | 'OUTLOOK') {
    setOauthNotice(null);
    try {
      const res = await apiFetch<{ configured: boolean; authUrl: string | null; complianceNotice?: string; missingEnv?: string[] }>(
        `/api/v1/workspaces/${workspace.id}/email/oauth/${provider.toLowerCase()}/start?scopePreset=FULL_MAILBOX`,
        { workspaceId: workspace.id },
      );
      if (res.configured && res.authUrl) {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
        showToast(`Opening secure ${provider === 'GMAIL' ? 'Google' : 'Microsoft'} sign-in...`);
      } else {
        setConnectModal(provider);
        setOauthNotice(
          `${provider === 'GMAIL' ? 'Google' : 'Microsoft'} OAuth is not configured on this server yet. You can add a private mailbox profile below to test Smart Inbox workflows or configure OAuth credentials in your deployment settings.`,
        );
      }
    } catch (err) {
      setConnectModal(provider);
      setOauthNotice(formatFriendlyMailError(err, 'Unable to start OAuth sign-in.'));
    }
  }

  async function handleAddMailbox(e: React.FormEvent) {
    e.preventDefault();
    if (!accEmail.trim() || !accName.trim()) {
      showToast('Enter a display name and email address.');
      return;
    }
    setAccBusy(true);
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          provider: connectModal === 'none' ? 'IMAP_SMTP' : connectModal,
          displayName: accName.trim(),
          emailAddress: accEmail.trim(),
          ownershipScope: 'PRIVATE_USER',
          ...(connectModal === 'IMAP_SMTP'
            ? {
                credentials: {
                  imapHost: accImapHost.trim() || 'imap.example.com',
                  imapPort: 993,
                  imapTls: true,
                  smtpHost: accSmtpHost.trim() || 'smtp.example.com',
                  smtpPort: 465,
                  smtpTls: true,
                },
              }
            : {}),
        },
      });
      setAccName('');
      setAccEmail('');
      setAccImapHost('');
      setAccSmtpHost('');
      setConnectModal('none');
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['exec-email-accounts', workspace.id] });
      showToast('Private mailbox added cleanly.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not add mailbox.'));
    } finally {
      setAccBusy(false);
    }
  }

  async function handleSyncAccount(accountId: string, opts?: { mode?: 'incremental' | 'backfill'; range?: string }) {
    try {
      const mode = opts?.mode ?? 'incremental';
      const range = opts?.range;
      const res = await apiFetch<{
        ok?: boolean;
        queued?: boolean;
        persistedCount?: number;
        newMessagesCount?: number;
        hasMorePages?: boolean;
        error?: string | null;
      }>(`/api/v1/workspaces/${workspace.id}/email/accounts/${accountId}/sync`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          mode,
          ...(range ? { range } : {}),
          async: mode === 'backfill',
          resetCursor: mode === 'backfill',
        },
      });
      void qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      if (!res.ok) {
        showToast(res.error ?? 'Mailbox sync failed.');
      } else if (res.queued) {
        showToast(`Historical backfill started (${range ?? '30d'}) — syncing in background.`);
      } else {
        showToast(
          `Synced ${res.persistedCount ?? 0} message${(res.persistedCount ?? 0) === 1 ? '' : 's'}${
            res.hasMorePages ? ' (continuing in background)' : ''
          }.`,
        );
      }
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Mailbox sync failed.'));
    }
  }

  async function handleCancelSync(accountId: string) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts/${accountId}/sync/cancel`, {
        method: 'POST',
        workspaceId: workspace.id,
      });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      showToast('Sync cancellation requested.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not cancel sync.'));
    }
  }

  function openComposer(mode: 'NEW' | 'REPLY' | 'REPLY_ALL' | 'FORWARD', prefill?: { to?: string; subject?: string; body?: string }) {
    setComposeMode(mode);
    setGuardrailWarnings([]);
    setComposeScheduleAt('');
    setComposeInstruction('');
    setComposeAccountId(selectedThread?.account?.id ?? accounts[0]?.id ?? '');
    if (prefill) {
      setComposeTo(prefill.to ?? '');
      setComposeCc('');
      setComposeBcc('');
      setComposeSubject(prefill.subject ?? '');
      setComposeBody(prefill.body ?? '');
    } else if (mode === 'NEW') {
      setComposeTo('');
      setComposeCc('');
      setComposeBcc('');
      setComposeSubject('');
      setComposeBody('');
    } else if (selectedThread) {
      const latest = selectedThread.messages[selectedThread.messages.length - 1];
      const replyTo = latest?.fromEmail ?? '';
      const allRecipients = Array.from(
        new Set([...(latest?.toRecipients ?? []), ...(latest?.ccRecipients ?? [])].filter((e) => e && e !== selectedThread.account.emailAddress)),
      );
      setComposeTo(mode === 'FORWARD' ? '' : replyTo);
      setComposeCc(mode === 'REPLY_ALL' ? allRecipients.filter((e) => e !== replyTo).join(', ') : '');
      setShowCcBcc(mode === 'REPLY_ALL' && allRecipients.length > 0);
      setComposeBcc('');
      setComposeSubject(
        mode === 'FORWARD'
          ? selectedThread.subject.startsWith('Fwd:')
            ? selectedThread.subject
            : `Fwd: ${selectedThread.subject}`
          : selectedThread.subject.startsWith('Re:')
            ? selectedThread.subject
            : `Re: ${selectedThread.subject}`,
      );
      setComposeBody(
        mode === 'FORWARD' && latest
          ? `\n\n--- Forwarded message ---\nFrom: ${latest.fromName || latest.fromEmail}\n\n${latest.latestVisibleText || latest.bodyPlain}`
          : '',
      );
    }
    setComposerOpen(true);
  }

  async function runComposeAi(action: 'GENERATE' | 'FORMALIZE' | 'SHORTEN') {
    setComposeBusy(true);
    try {
      const res = await apiFetch<{ draft: { subject?: string; bodyPlain: string } }>(
        `/api/v1/workspaces/${workspace.id}/communication/compose-ai`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: {
            channel: 'EMAIL',
            instruction:
              composeInstruction.trim() ||
              (action === 'FORMALIZE'
                ? 'Polish this email into a crisp executive tone using my Communication DNA'
                : action === 'SHORTEN'
                  ? 'Make this email more concise while keeping every key point'
                  : `Draft a thoughtful reply for subject "${composeSubject || 'this email'}"`),
            recipientName: composeTo.split('@')[0] || 'Recipient',
            recipientIdentifier: composeTo.trim() || undefined,
            accountId: composeAccountId || accounts[0]?.id || null,
            action,
            existingDraft: composeBody.trim() || undefined,
          },
        },
      );
      if (res.draft.subject && !composeSubject.trim()) setComposeSubject(res.draft.subject);
      setComposeBody(res.draft.bodyPlain);
      showToast('Draft updated with your Communication DNA.');
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not draft reply right now.'));
    } finally {
      setComposeBusy(false);
    }
  }

  async function submitCompose(saveAsDraft: boolean, acknowledgeWarnings = false) {
    const accountId = composeAccountId || accounts[0]?.id;
    if (!accountId) {
      showToast('Connect a mailbox first to send or save drafts.');
      return;
    }
    if (!composeTo.trim() || !composeBody.trim()) {
      showToast('Please enter a recipient and message.');
      return;
    }
    setComposeBusy(true);
    setGuardrailWarnings([]);
    try {
      const modeValue = saveAsDraft ? 'DRAFT' : composeMode;
      const res = await apiFetch<{ ok: boolean; deliveryStatus?: string; error?: string }>(
        `/api/v1/workspaces/${workspace.id}/email/compose`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: {
            accountId,
            mode: modeValue,
            threadId: composeMode !== 'NEW' ? selectedThread?.id : undefined,
            to: composeTo.split(',').map((s) => s.trim()).filter(Boolean),
            cc: composeCc.split(',').map((s) => s.trim()).filter(Boolean),
            bcc: composeBcc.split(',').map((s) => s.trim()).filter(Boolean),
            subject: composeSubject.trim() || '(No Subject)',
            bodyPlain: composeBody,
            appendSignature: true,
            acknowledgeWarnings,
          },
        },
      );
      void qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['comm-actions', workspace.id] });
      if (selectedThread?.id) void qc.invalidateQueries({ queryKey: ['email-thread-detail', workspace.id, selectedThread.id] });
      showToast(
        res.ok
          ? saveAsDraft
            ? 'Draft saved safely.'
            : `Email sent (${res.deliveryStatus ?? 'accepted'}).`
          : res.error ?? 'Saved as draft (provider not live yet).',
      );
      if (res.ok) setComposerOpen(false);
    } catch (err) {
      const msg = formatFriendlyMailError(err, 'Could not send email.');
      if (msg.toLowerCase().includes('safeguard') || msg.toLowerCase().includes('guardrail')) {
        const gRes = await apiFetch<{ warnings: GuardrailWarning[] }>(
          `/api/v1/workspaces/${workspace.id}/executive-mail/outbound-guardrails`,
          {
            method: 'POST',
            workspaceId: workspace.id,
            body: {
              mode: composeMode,
              subject: composeSubject.trim() || undefined,
              bodyPlain: composeBody,
              to: composeTo.split(',').map((s) => s.trim()).filter(Boolean),
              cc: composeCc.split(',').map((s) => s.trim()).filter(Boolean),
              bcc: composeBcc.split(',').map((s) => s.trim()).filter(Boolean),
              attachmentCount: 0,
            },
          },
        ).catch(() => ({ warnings: [] }));
        setGuardrailWarnings(gRes.warnings);
      }
      showToast(msg);
    } finally {
      setComposeBusy(false);
    }
  }

  async function updateThreadFlags(threadId: string, patch: { isArchived?: boolean; isRead?: boolean }) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/threads/${threadId}/priority`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: patch,
      });
      void qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['email-thread-detail', workspace.id, threadId] });
      showToast(patch.isArchived ? 'Email archived.' : patch.isRead === false ? 'Marked as unread.' : 'Marked as read.');
      if (patch.isArchived) setSelectedThreadId(null);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not update email.'));
    }
  }

  async function runAttachmentXray() {
    const id = xrayAttachmentId || threadAttachments[0]?.id;
    if (!id) {
      showToast('Select an attachment to inspect.');
      return;
    }
    setXrayBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof xrayResult>>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/attachments/${id}/xray`,
        { method: 'POST', workspaceId: workspace.id, body: { question: xrayQuestion } },
      );
      setXrayResult(res);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not analyze attachment.'));
    } finally {
      setXrayBusy(false);
    }
  }

  async function loadRelationshipMemory() {
    const latest = selectedThread?.messages[selectedThread.messages.length - 1];
    const query = latest?.fromName || latest?.fromEmail || '';
    if (!query) return;
    setOpenContextPanel('relationship');
    setRelBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof relData>>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/relationship-memory?q=${encodeURIComponent(query)}`,
        { workspaceId: workspace.id },
      );
      setRelData(res);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not load relationship history.'));
    } finally {
      setRelBusy(false);
    }
  }

  function readThreadAloud() {
    if (!selectedThread || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const latest = selectedThread.messages[selectedThread.messages.length - 1];
    const spoken = `Email from ${latest?.fromName || latest?.fromEmail || 'sender'}. Subject: ${selectedThread.subject}. ${
      threeLineData?.threeLineSummary.actionNeeded || latest?.latestVisibleText?.slice(0, 320) || ''
    }`;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(spoken);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    window.speechSynthesis.speak(u);
    showToast('Reading email summary aloud.');
  }

  async function decideSender(senderEmail: string, decision: 'APPROVED' | 'MUTED_NOISE' | 'BLOCKED') {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/executive-mail/screener/decide`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { senderEmail, decision },
      });
      void qc.invalidateQueries({ queryKey: ['exec-screener', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      showToast(
        decision === 'APPROVED'
          ? `Allowed ${senderEmail} into your inbox.`
          : decision === 'MUTED_NOISE'
            ? `Muted ${senderEmail} locally.`
            : `Blocked ${senderEmail}.`,
      );
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Could not update sender rule.'));
    }
  }

  async function runSafeUnsubscribe(senderEmail: string) {
    try {
      const res = await apiFetch<{ executionStatus: string; notice: string }>(
        `/api/v1/workspaces/${workspace.id}/executive-mail/screener/unsubscribe`,
        { method: 'POST', workspaceId: workspace.id, body: { senderEmail, confirmUnsubscribe: true } },
      );
      void qc.invalidateQueries({ queryKey: ['exec-screener', workspace.id] });
      showToast(res.notice);
    } catch (err) {
      showToast(formatFriendlyMailError(err, 'Safe unsubscribe unavailable for this sender.'));
    }
  }

  async function handleActionQueueOp(action: MailActionQueueItem, op: 'approve' | 'execute' | 'cancel' | 'schedule') {
    try {
      if (op === 'schedule') {
        const scheduledFor = scheduleInputMap[action.id];
        if (!scheduledFor) {
          showToast('Pick a date and time before scheduling.');
          return;
        }
        await apiFetch(`/api/v1/workspaces/${workspace.id}/executive-mail/actions/${action.id}/schedule`, {
          method: 'POST',
          workspaceId: workspace.id,
          body: {
            scheduledFor: new Date(scheduledFor).toISOString(),
            expectedVersion: action.version ?? 1,
            acknowledgeWarnings: false,
          },
        });
        showToast('Email scheduled cleanly.');
      } else {
        const res = await apiFetch<{ ok?: boolean; action?: MailActionQueueItem }>(
          `/api/v1/workspaces/${workspace.id}/communication/actions/${action.id}/${op}`,
          { method: 'POST', workspaceId: workspace.id },
        );
        showToast(
          op === 'execute'
            ? res.ok
              ? 'Email sent cleanly.'
              : res.action?.errorMessage ?? 'Draft preserved until mailbox is live.'
            : op === 'approve'
              ? 'Draft approved.'
              : 'Draft cancelled.',
        );
      }
      void qc.invalidateQueries({ queryKey: ['comm-actions', workspace.id] });
    } catch (err) {
      showToast(formatFriendlyMailError(err, `Could not ${op} draft.`));
    }
  }

  const folderItems: Array<{ id: InboxFilter; label: string; icon: typeof Inbox; badge?: number }> = [
    { id: 'inbox', label: 'Inbox', icon: Inbox, badge: folderCounts.inbox || undefined },
    { id: 'sent', label: 'Sent', icon: Send, badge: folderCounts.sent || undefined },
    { id: 'drafts', label: 'Drafts', icon: FileText, badge: folderCounts.drafts || undefined },
    { id: 'archive', label: 'Archive', icon: Archive, badge: folderCounts.archive || undefined },
    { id: 'spam', label: 'Spam', icon: ShieldBan, badge: folderCounts.spam || undefined },
    { id: 'trash', label: 'Trash', icon: Trash2, badge: folderCounts.trash || undefined },
  ];

  const smartFilterItems: Array<{ id: InboxFilter; label: string; icon: typeof Inbox; badge?: number }> = [
    { id: 'important', label: 'Important', icon: Star, badge: folderCounts.important || undefined },
    { id: 'unread', label: 'Unread', icon: Mail, badge: folderCounts.unread || undefined },
    { id: 'waiting', label: 'Waiting on Them', icon: Clock, badge: waitingOn?.itemsCount || undefined },
    { id: 'meetings', label: 'Meetings', icon: CalendarClock },
    { id: 'vault', label: 'Bills & Travel', icon: Ticket, badge: vaultData?.count || undefined },
    { id: 'noise', label: 'Noise', icon: BellOff, badge: folderCounts.noise || undefined },
  ];

  const activeAccount = accounts.find((a) => a.id === accountFilterId) ?? accounts[0] ?? null;
  const activeSyncRange = activeAccount
    ? (syncRangeSelection[activeAccount.id] ?? activeAccount.syncRange ?? '30d')
    : '30d';

  // Clean Disconnected Onboarding State (no fake emails!)
  if (!accountsLoading && accounts.length === 0 && filteredThreads.length === 0) {
    return (
      <div className="max-w-3xl mx-auto py-8 sm:py-12 space-y-6">
        <section
          data-testid="mail-inbox-disconnected-state"
          className="rounded-3xl border p-8 sm:p-10 text-center space-y-6 shadow-sm"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Mail className="w-7 h-7" />
          </div>
          <div className="space-y-2 max-w-lg mx-auto">
            <h1 className="text-2xl font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
              Connect your inbox to begin
            </h1>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              TAZKO summarizes priority threads, tracks waiting-on replies, checks attachments, and drafts replies in your voice — while keeping every mailbox private to you.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <button
              type="button"
              data-testid="inbox-connect-gmail-btn"
              onClick={() => void handleStartProviderOAuth('GMAIL')}
              className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border font-semibold text-sm transition hover:border-indigo-400 hover:shadow-xs min-h-[84px]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <Mail className="w-5 h-5 text-indigo-600" />
              <span>Connect Gmail</span>
            </button>
            <button
              type="button"
              data-testid="inbox-connect-outlook-btn"
              onClick={() => void handleStartProviderOAuth('OUTLOOK')}
              className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border font-semibold text-sm transition hover:border-indigo-400 hover:shadow-xs min-h-[84px]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <Inbox className="w-5 h-5 text-indigo-600" />
              <span>Connect Outlook</span>
            </button>
            <button
              type="button"
              data-testid="inbox-connect-imap-btn"
              onClick={() => {
                setOauthNotice(null);
                setConnectModal('IMAP_SMTP');
              }}
              className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border font-semibold text-sm transition hover:border-indigo-400 hover:shadow-xs min-h-[84px]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <Plus className="w-5 h-5 text-indigo-600" />
              <span>Configure IMAP / SMTP</span>
            </button>
          </div>

          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No messages are synced or sent until you connect an account and approve actions explicitly.
          </p>
        </section>

        {connectModal !== 'none' && renderConnectModal()}
      </div>
    );
  }

  function renderConnectModal() {
    return (
      <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
        <form
          onSubmit={handleAddMailbox}
          className="w-full max-w-md rounded-2xl border p-6 space-y-4 shadow-xl"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-base" style={{ fontFamily: 'var(--font-display)' }}>
              {connectModal === 'GMAIL'
                ? 'Connect Gmail Account'
                : connectModal === 'OUTLOOK'
                  ? 'Connect Outlook Account'
                  : 'Configure IMAP / SMTP'}
            </h2>
            <button
              type="button"
              aria-label="Close connect mailbox modal"
              onClick={() => setConnectModal('none')}
              className="p-1.5 rounded-lg hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {oauthNotice && (
            <div className="p-3 rounded-xl text-xs bg-amber-50 border border-amber-200 text-amber-900">
              {oauthNotice}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Account Label</label>
              <input
                type="text"
                required
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="e.g. Personal Gmail"
                className="w-full px-3 py-2 text-sm tazko-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Email Address</label>
              <input
                type="email"
                required
                value={accEmail}
                onChange={(e) => setAccEmail(e.target.value)}
                placeholder="you@domain.com"
                className="w-full px-3 py-2 text-sm tazko-input"
              />
            </div>
            {connectModal === 'IMAP_SMTP' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold mb-1">IMAP Host (TLS 993)</label>
                  <input
                    type="text"
                    value={accImapHost}
                    onChange={(e) => setAccImapHost(e.target.value)}
                    placeholder="imap.domain.com"
                    className="w-full px-3 py-2 text-xs tazko-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">SMTP Host (TLS 465)</label>
                  <input
                    type="text"
                    value={accSmtpHost}
                    onChange={(e) => setAccSmtpHost(e.target.value)}
                    placeholder="smtp.domain.com"
                    className="w-full px-3 py-2 text-xs tazko-input"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConnectModal('none')}
              className="px-4 py-2 rounded-xl border text-xs font-semibold"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={accBusy}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-60"
            >
              {accBusy ? 'Saving...' : 'Save Private Mailbox'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div data-testid="mail-smart-inbox-workspace" className="space-y-4">
      {/* 3-Pane Email Workspace */}
      <div
        className="rounded-3xl border overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[640px] shadow-xs"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {/* LEFT PANE: Compose, 7 Filters & Connected Accounts */}
        <aside
          className={`lg:col-span-3 xl:col-span-2 border-b lg:border-b-0 lg:border-r p-3.5 flex flex-col gap-4 ${
            selectedThreadId ? 'hidden lg:flex' : 'flex'
          }`}
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
        >
          <button
            type="button"
            data-testid="inbox-compose-btn"
            onClick={() => openComposer('NEW')}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-xs transition min-h-[44px]"
          >
            <PenSquare className="w-4 h-4" />
            <span>Compose</span>
          </button>

          {/* Folders with Accurate Server Counts */}
          <nav aria-label="Mail folders" className="space-y-0.5">
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Folders
            </div>
            {folderItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`inbox-folder-${item.id}`}
                  onClick={() => {
                    setActiveFilter(item.id);
                    setSelectedThreadId(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition min-h-[34px] ${
                    isActive ? 'bg-indigo-600/12 text-indigo-700' : 'hover:bg-black/5'
                  }`}
                  style={isActive ? { color: 'var(--accent)', background: 'var(--bg-active)' } : { color: 'var(--text-secondary)' }}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Smart Views */}
          <nav aria-label="Smart views" className="space-y-0.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Smart Views
            </div>
            {smartFilterItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`inbox-filter-${item.id}`}
                  onClick={() => {
                    setActiveFilter(item.id);
                    setSelectedThreadId(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition min-h-[34px] ${
                    isActive ? 'bg-indigo-600/12 text-indigo-700' : 'hover:bg-black/5'
                  }`}
                  style={isActive ? { color: 'var(--accent)', background: 'var(--bg-active)' } : { color: 'var(--text-secondary)' }}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Connected Accounts */}
          <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Mailboxes
              </span>
              <button
                type="button"
                onClick={() => {
                  setOauthNotice(null);
                  setConnectModal('IMAP_SMTP');
                }}
                aria-label="Add email account"
                className="p-1 rounded-lg hover:bg-black/5 text-indigo-600"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setAccountFilterId('')}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium truncate ${
                  accountFilterId === '' ? 'font-bold text-indigo-700' : ''
                }`}
                style={accountFilterId === '' ? { background: 'var(--bg-active)', color: 'var(--accent)' } : { color: 'var(--text-secondary)' }}
              >
                All connected ({accounts.length})
              </button>
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs"
                  style={accountFilterId === acc.id ? { background: 'var(--bg-active)' } : undefined}
                >
                  <button
                    type="button"
                    onClick={() => setAccountFilterId(acc.id)}
                    className="min-w-0 flex-1 text-left truncate font-medium"
                    title={acc.emailAddress ?? acc.displayName}
                  >
                    {acc.displayName}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSyncAccount(acc.id)}
                    aria-label={`Sync ${acc.displayName}`}
                    className="p-1 rounded hover:bg-black/5 shrink-0"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Pending Approvals Trigger */}
          <div className="mt-auto pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              data-testid="inbox-pending-approvals-btn"
              onClick={() => setApprovalsOpen(true)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition hover:border-indigo-400"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-indigo-600" />
                <span>Drafts &amp; Queue</span>
              </span>
              <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-700">
                {pendingActions.length}
              </span>
            </button>
          </div>
        </aside>

        {/* CENTER PANE: Searchable Email List (or Contextual Filter List) */}
        <section
          className={`lg:col-span-4 xl:col-span-4 border-b lg:border-b-0 lg:border-r flex flex-col ${
            selectedThreadId ? 'hidden lg:flex' : 'flex'
          }`}
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Search Bar + Sync / Historical Backfill Controls */}
          <div className="p-3 border-b space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="search"
                  data-testid="inbox-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search all synced emails, senders, bodies..."
                  className="w-full pl-9 pr-3 py-2 text-xs tazko-input"
                />
              </div>
              <button
                type="button"
                onClick={onOpenVoice}
                title="Ask TAZKO by voice"
                aria-label="Ask TAZKO by voice"
                className="p-2 rounded-xl border hover:border-indigo-400 shrink-0 min-h-[38px] min-w-[38px] flex items-center justify-center"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Sparkles className="w-4 h-4 text-indigo-600" />
              </button>
            </div>

            {activeAccount && (
              <div
                data-testid="inbox-sync-bar"
                className="rounded-2xl border p-2.5 space-y-2 text-[11px]"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <History className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <select
                      data-testid="inbox-sync-range-select"
                      aria-label="Historical sync range"
                      value={activeSyncRange}
                      onChange={(e) =>
                        setSyncRangeSelection((prev) => ({ ...prev, [activeAccount.id]: e.target.value }))
                      }
                      className="px-2 py-1 rounded-lg text-[11px] font-semibold tazko-input"
                    >
                      <option value="7d">7 days</option>
                      <option value="30d">30 days</option>
                      <option value="90d">90 days</option>
                      <option value="1y">1 year</option>
                      <option value="all">All emails</option>
                    </select>
                    <button
                      type="button"
                      data-testid="inbox-backfill-btn"
                      onClick={() =>
                        void handleSyncAccount(activeAccount.id, { mode: 'backfill', range: activeSyncRange })
                      }
                      disabled={activeAccount.syncStatus === 'SYNCING' || activeAccount.backfillStatus === 'SYNCING'}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold disabled:opacity-50"
                    >
                      Backfill
                    </button>
                    <button
                      type="button"
                      data-testid="inbox-refresh-btn"
                      onClick={() => void handleSyncAccount(activeAccount.id, { mode: 'incremental' })}
                      disabled={activeAccount.syncStatus === 'SYNCING'}
                      title="Check for new emails"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold hover:border-indigo-400"
                      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <RefreshCw className={`w-3 h-3 ${activeAccount.syncStatus === 'SYNCING' ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  </div>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {activeAccount.lastSyncedAt
                      ? `Synced ${formatRelativeTime(activeAccount.lastSyncedAt)}`
                      : 'Not synced yet'}
                    {typeof activeAccount.messageCount === 'number' ? ` · ${activeAccount.messageCount} msgs` : ''}
                  </span>
                </div>

                {/* Live Sync Progress Bar + Cancel */}
                {(activeAccount.syncStatus === 'SYNCING' ||
                  activeAccount.backfillStatus === 'SYNCING' ||
                  activeAccount.backfillStatus === 'QUEUED') && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-1.5 text-indigo-700 font-semibold min-w-0">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate">
                        Syncing {activeAccount.backfillSyncedCount ?? 0}
                        {activeAccount.backfillTotalEst ? ` of ~${activeAccount.backfillTotalEst}` : ''} emails…
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="inbox-cancel-sync-btn"
                      onClick={() => void handleCancelSync(activeAccount.id)}
                      className="px-2 py-0.5 rounded-lg border border-rose-200 text-rose-700 font-semibold hover:bg-rose-50 shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {/* Error + Retry */}
                {activeAccount.lastError && activeAccount.syncStatus === 'ERROR' && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                    <span className="truncate">{formatFriendlyMailError(activeAccount.lastError)}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleSyncAccount(activeAccount.id, { mode: 'backfill', range: activeSyncRange })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-600 text-white font-bold shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* List Body (Infinite Scroll + Load More) */}
          <div
            className="flex-1 overflow-y-auto divide-y"
            style={{ borderColor: 'var(--border-subtle)' }}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (hasMoreThreads && !loadingMore && el.scrollHeight - el.scrollTop - el.clientHeight < 180) {
                void loadMoreThreads();
              }
            }}
          >
            {activeFilter === 'waiting' ? (
              (waitingOn?.items.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-xs space-y-2" style={{ color: 'var(--text-muted)' }}>
                  <Clock className="w-6 h-6 mx-auto opacity-50" />
                  <p>No sent emails are waiting on a reply.</p>
                </div>
              ) : (
                waitingOn!.items.map((w) => (
                  <div key={w.threadId} className="p-3.5 space-y-2 hover:bg-black/[0.02]">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedThreadId(w.threadId)}
                        className="text-left font-bold text-xs hover:text-indigo-600 line-clamp-1"
                      >
                        {w.subject}
                      </button>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          w.isOverdue ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {w.hoursWaiting}h
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Waiting on {w.recipientEmail}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        openComposer('NEW', {
                          to: w.recipientEmail,
                          subject: w.subject.startsWith('Re:') ? w.subject : `Re: ${w.subject}`,
                          body: w.suggestedFollowUp,
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Draft gentle follow-up</span>
                    </button>
                  </div>
                ))
              )
            ) : activeFilter === 'noise' && filteredThreads.length === 0 ? (
              <div className="p-3.5 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  First-Time Senders &amp; Newsletters
                </div>
                {(screenerData?.firstTimeSenders.length ?? 0) === 0 && (screenerData?.noiseNewsletters.length ?? 0) === 0 ? (
                  <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                    Your inbox is clean — no unscreened senders or noisy newsletters right now.
                  </p>
                ) : (
                  [...(screenerData?.firstTimeSenders ?? []), ...(screenerData?.noiseNewsletters ?? []).map((n) => ({
                    senderEmail: n.senderEmail,
                    senderName: null,
                    latestSubject: n.latestSubject,
                    isNewsletter: true,
                  }))].map((s) => (
                    <div
                      key={s.senderEmail + s.latestSubject}
                      className="p-3 rounded-2xl border space-y-2 text-xs"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="font-bold truncate">{s.senderName || s.senderEmail}</div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {s.latestSubject}
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => void decideSender(s.senderEmail, 'APPROVED')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold text-[11px]"
                        >
                          Allow
                        </button>
                        <button
                          type="button"
                          onClick={() => void decideSender(s.senderEmail, 'MUTED_NOISE')}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold text-[11px]"
                        >
                          Mute Locally
                        </button>
                        {s.isNewsletter && (
                          <button
                            type="button"
                            onClick={() => void runSafeUnsubscribe(s.senderEmail)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold text-[11px]"
                          >
                            Safe Unsubscribe
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : activeFilter === 'vault' && (vaultData?.items.length ?? 0) > 0 && filteredThreads.length === 0 ? (
              <div className="p-3.5 space-y-2.5">
                {vaultData!.items.map((v) => (
                  <div
                    key={v.id}
                    className="p-3 rounded-2xl border space-y-1 text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold truncate">{v.title}</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                        {v.category}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {v.vendor || 'Extracted record'} {v.amount ? `· ${v.currency ?? ''} ${v.amount}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            ) : threadsLoading ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                Loading conversations...
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-8 text-center text-xs space-y-2" style={{ color: 'var(--text-muted)' }}>
                <Inbox className="w-6 h-6 mx-auto opacity-50" />
                <p>No emails match this filter.</p>
              </div>
            ) : (
              filteredThreads.map((t) => {
                const isSelected = selectedThreadId === t.id;
                const hasRisk = (securityAlerts?.alerts ?? []).some((a) => a.threadId === t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`inbox-thread-row-${t.id}`}
                    onClick={() => setSelectedThreadId(t.id)}
                    className={`w-full text-left p-3.5 transition flex flex-col gap-1 ${
                      isSelected ? 'bg-indigo-50/70' : 'hover:bg-black/[0.02]'
                    }`}
                    style={isSelected ? { background: 'var(--bg-active)' } : undefined}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {t.unreadCount > 0 && <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0" />}
                        <span className={`text-xs truncate ${t.unreadCount > 0 ? 'font-extrabold' : 'font-semibold'}`}>
                          {t.latestMessage?.fromName || t.latestMessage?.fromEmail || t.account?.displayName || 'Sender'}
                        </span>
                      </div>
                      <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                        {formatRelativeTime(t.lastMessageAt)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs truncate ${t.unreadCount > 0 ? 'font-bold' : ''}`}>{t.subject}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {hasRisk && <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />}
                        {(t.latestMessage?.attachmentCount ?? 0) > 0 && (
                          <Paperclip className="w-3 h-3" style={{ color: 'var(--text-muted)' }} />
                        )}
                      </div>
                    </div>

                    {t.snippet && (
                      <p className="text-[11px] line-clamp-1" style={{ color: 'var(--text-muted)' }}>
                        {t.snippet}
                      </p>
                    )}
                  </button>
                );
              })
            )}
            {activeFilter !== 'waiting' && hasMoreThreads && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  data-testid="inbox-load-more-btn"
                  disabled={loadingMore}
                  onClick={() => void loadMoreThreads()}
                  className="px-4 py-2 rounded-xl border text-xs font-bold hover:border-indigo-400 disabled:opacity-50"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  {loadingMore
                    ? 'Loading more...'
                    : `Load more (${filteredThreads.length} of ${totalThreadsCount})`}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANE: Selected Thread & Contextual AI Intelligence */}
        <section
          className={`lg:col-span-5 xl:col-span-6 flex flex-col min-w-0 ${
            selectedThreadId ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedThreadId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <MailOpen className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-xs">
                <h2 className="font-bold text-sm">Select an email to read</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Summarize long threads, ask about attachments, or draft replies in your Communication DNA without leaving your inbox.
                </p>
              </div>
            </div>
          ) : detailLoading || !selectedThread ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs" style={{ color: 'var(--text-muted)' }}>
              Loading thread...
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Thread Action Header */}
              <div className="p-4 border-b space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedThreadId(null)}
                      aria-label="Back to email list"
                      className="lg:hidden p-1.5 rounded-lg border shrink-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <h2 className="font-extrabold text-base leading-snug" style={{ fontFamily: 'var(--font-display)' }}>
                        {selectedThread.subject}
                      </h2>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {selectedThread.account.displayName} · {selectedThread.messages.length} message
                        {selectedThread.messages.length === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>

                  {/* Quick Thread Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openComposer('REPLY')}
                      title="Reply"
                      className="p-2 rounded-xl border hover:border-indigo-400"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Reply className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openComposer('REPLY_ALL')}
                      title="Reply All"
                      className="p-2 rounded-xl border hover:border-indigo-400"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <ReplyAll className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openComposer('FORWARD')}
                      title="Forward"
                      className="p-2 rounded-xl border hover:border-indigo-400"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Forward className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateThreadFlags(selectedThread.id, { isRead: false })}
                      title="Mark unread"
                      className="p-2 rounded-xl border hover:border-indigo-400"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <MailCheck className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateThreadFlags(selectedThread.id, { isArchived: true })}
                      title="Archive"
                      className="p-2 rounded-xl border hover:border-indigo-400"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Contextual AI Action Chips (clean, hidden until invoked) */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="thread-ai-summarize-btn"
                    onClick={() => setOpenContextPanel(openContextPanel === 'summary' ? 'none' : 'summary')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                      openContextPanel === 'summary' ? 'bg-indigo-600 text-white border-indigo-600' : ''
                    }`}
                    style={openContextPanel === 'summary' ? undefined : { borderColor: 'var(--border-subtle)' }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Summarize</span>
                  </button>
                  <button
                    type="button"
                    onClick={readThreadAloud}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border hover:border-indigo-400"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Read aloud</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openComposer('REPLY')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border hover:border-indigo-400"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <PenSquare className="w-3.5 h-3.5" />
                    <span>Draft reply</span>
                  </button>
                  {threadAttachments.length > 0 && (
                    <button
                      type="button"
                      data-testid="thread-ai-xray-btn"
                      onClick={() => {
                        setXrayAttachmentId(threadAttachments[0]!.id);
                        setOpenContextPanel(openContextPanel === 'xray' ? 'none' : 'xray');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                        openContextPanel === 'xray' ? 'bg-indigo-600 text-white border-indigo-600' : ''
                      }`}
                      style={openContextPanel === 'xray' ? undefined : { borderColor: 'var(--border-subtle)' }}
                    >
                      <FileSearch className="w-3.5 h-3.5" />
                      <span>Ask about attachment</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadRelationshipMemory()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                      openContextPanel === 'relationship' ? 'bg-indigo-600 text-white border-indigo-600' : ''
                    }`}
                    style={openContextPanel === 'relationship' ? undefined : { borderColor: 'var(--border-subtle)' }}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Relationship</span>
                  </button>
                </div>
              </div>

              {/* Contextual Security Alert Banner (only shown if thread has warnings) */}
              {selectedThreadAlerts.length > 0 && (
                <div
                  data-testid="contextual-thread-security-alert"
                  className="mx-4 mt-3 p-3.5 rounded-2xl border border-rose-200 bg-rose-50/90 text-rose-950 text-xs space-y-1"
                >
                  <div className="flex items-center gap-1.5 font-bold text-rose-800">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Security notice on this thread</span>
                  </div>
                  {selectedThreadAlerts.map((a) => (
                    <p key={a.alertType + a.explanation} className="leading-relaxed">
                      <strong>{a.alertType.replace(/_/g, ' ')}:</strong> {a.explanation}
                    </p>
                  ))}
                </div>
              )}

              {/* Contextual AI Drawer (3-Line Summary / Attachment X-Ray / Relationship Memory) */}
              {openContextPanel === 'summary' && (
                <div
                  data-testid="three-line-summary-card"
                  className="mx-4 mt-3 p-4 rounded-2xl border text-xs space-y-2"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold flex items-center gap-1.5 text-indigo-700">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Three-Line Summary</span>
                    </span>
                    <button type="button" onClick={() => setOpenContextPanel('none')} aria-label="Close summary">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {threeLineLoading ? (
                    <p style={{ color: 'var(--text-muted)' }}>Summarizing thread...</p>
                  ) : threeLineData ? (
                    <div className="space-y-1.5 leading-relaxed">
                      <div>
                        <strong>Action needed:</strong> {threeLineData.threeLineSummary.actionNeeded}
                      </div>
                      <div>
                        <strong>Decisions:</strong>{' '}
                        {threeLineData.threeLineSummary.keyDecisions.join(' · ') || 'None recorded yet'}
                      </div>
                      <div>
                        <strong>Open questions:</strong>{' '}
                        {threeLineData.threeLineSummary.openQuestions.join(' · ') || 'None open'}
                      </div>
                    </div>
                  ) : (
                    <p style={{ color: 'var(--text-muted)' }}>Unable to generate summary for this thread.</p>
                  )}
                </div>
              )}

              {openContextPanel === 'xray' && (
                <div
                  className="mx-4 mt-3 p-4 rounded-2xl border text-xs space-y-2.5"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold flex items-center gap-1.5 text-indigo-700">
                      <FileSearch className="w-3.5 h-3.5" />
                      <span>Attachment X-Ray (Grounded Citations)</span>
                    </span>
                    <button type="button" onClick={() => setOpenContextPanel('none')} aria-label="Close attachment X-Ray">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={xrayAttachmentId || threadAttachments[0]?.id || ''}
                      onChange={(e) => setXrayAttachmentId(e.target.value)}
                      className="px-2.5 py-2 rounded-xl text-xs tazko-input"
                    >
                      {threadAttachments.map((att) => (
                        <option key={att.id} value={att.id}>
                          {att.filename}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={xrayQuestion}
                      onChange={(e) => setXrayQuestion(e.target.value)}
                      placeholder="Ask about payment terms, deadlines, clauses..."
                      className="flex-1 px-3 py-2 rounded-xl text-xs tazko-input"
                    />
                    <button
                      type="button"
                      disabled={xrayBusy}
                      onClick={() => void runAttachmentXray()}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white font-bold text-xs shrink-0"
                    >
                      {xrayBusy ? 'Checking...' : 'Ask'}
                    </button>
                  </div>
                  {xrayResult && (
                    <div className="p-3 rounded-xl border space-y-1.5" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                      <p className="font-semibold">{xrayResult.answer}</p>
                      {xrayResult.citations.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {xrayResult.citations.slice(0, 3).map((c, idx) => (
                            <blockquote
                              key={idx}
                              className="pl-2.5 border-l-2 border-indigo-400 italic text-[11px]"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              “{c.quote}”
                            </blockquote>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {openContextPanel === 'relationship' && (
                <div
                  className="mx-4 mt-3 p-4 rounded-2xl border text-xs space-y-2"
                  style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold flex items-center gap-1.5 text-indigo-700">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Relationship Memory</span>
                    </span>
                    <button type="button" onClick={() => setOpenContextPanel('none')} aria-label="Close relationship memory">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {relBusy ? (
                    <p style={{ color: 'var(--text-muted)' }}>Checking authorized history...</p>
                  ) : relData ? (
                    <div className="space-y-1.5">
                      <div style={{ color: 'var(--text-secondary)' }}>
                        {relData.authorizedEmailsCount} prior authorized emails with <strong>{relData.query}</strong>
                      </div>
                      {relData.recentAuthorizedEmails.slice(0, 3).map((e) => (
                        <div key={e.threadId} className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          · {e.subject}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Messages Body */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {selectedThread.messages.map((m) => (
                  <article
                    key={m.id}
                    className="rounded-2xl border p-4 space-y-3"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-xs truncate">
                          {m.fromName || m.fromEmail}
                          <span className="font-normal ml-1.5" style={{ color: 'var(--text-muted)' }}>
                            &lt;{m.fromEmail}&gt;
                          </span>
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                          To: {m.toRecipients.join(', ')}
                          {m.ccRecipients.length > 0 ? ` · CC: ${m.ccRecipients.join(', ')}` : ''}
                        </div>
                      </div>
                      <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                        {formatRelativeTime(m.receivedAt)}
                      </span>
                    </div>

                    {m.bodyHtmlSanitized && showHtml ? (
                      <iframe
                        sandbox=""
                        title={`Email ${m.id}`}
                        srcDoc={m.bodyHtmlSanitized}
                        className="w-full min-h-[200px] rounded-xl border bg-white"
                      />
                    ) : (
                      <div className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                        {m.latestVisibleText || m.bodyPlain}
                      </div>
                    )}

                    {m.bodyHtmlSanitized && (
                      <button
                        type="button"
                        onClick={() => setShowHtml((v) => !v)}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline"
                      >
                        {showHtml ? 'Show clean text' : 'View formatted HTML'}
                      </button>
                    )}

                    {m.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                        {m.attachments.map((att) => (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => {
                              setXrayAttachmentId(att.id);
                              setOpenContextPanel('xray');
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold hover:border-indigo-400"
                            style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                          >
                            <Paperclip className="w-3 h-3 text-indigo-600" />
                            <span>{att.filename}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Compose / Reply / Forward Modal with Enforced Pre-Send Guardrails */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div
            data-testid="mail-compose-modal"
            className="w-full max-w-2xl rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
              <h2 className="font-extrabold text-sm" style={{ fontFamily: 'var(--font-display)' }}>
                {composeMode === 'NEW'
                  ? 'New Email'
                  : composeMode === 'REPLY_ALL'
                    ? 'Reply All'
                    : composeMode === 'FORWARD'
                      ? 'Forward Email'
                      : 'Reply'}
              </h2>
              <button type="button" onClick={() => setComposerOpen(false)} aria-label="Close composer" className="p-1 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto">
              {accounts.length > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-16 font-semibold" style={{ color: 'var(--text-muted)' }}>From</span>
                  <select
                    value={composeAccountId || accounts[0]?.id || ''}
                    onChange={(e) => setComposeAccountId(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-xl text-xs tazko-input"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName} ({a.emailAddress ?? a.provider})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center gap-2 text-xs">
                <span className="w-16 font-semibold" style={{ color: 'var(--text-muted)' }}>To</span>
                <input
                  type="text"
                  data-testid="compose-to-input"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="recipient@company.com"
                  className="flex-1 px-3 py-1.5 rounded-xl text-xs tazko-input"
                />
                <button
                  type="button"
                  onClick={() => setShowCcBcc((v) => !v)}
                  className="text-[11px] font-semibold text-indigo-600 px-2"
                >
                  Cc/Bcc
                </button>
              </div>

              {showCcBcc && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={composeCc}
                    onChange={(e) => setComposeCc(e.target.value)}
                    placeholder="CC (comma separated)"
                    className="px-3 py-1.5 rounded-xl text-xs tazko-input"
                  />
                  <input
                    type="text"
                    value={composeBcc}
                    onChange={(e) => setComposeBcc(e.target.value)}
                    placeholder="BCC (comma separated)"
                    className="px-3 py-1.5 rounded-xl text-xs tazko-input"
                  />
                </div>
              )}

              <div className="flex items-center gap-2 text-xs">
                <span className="w-16 font-semibold" style={{ color: 'var(--text-muted)' }}>Subject</span>
                <input
                  type="text"
                  data-testid="compose-subject-input"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Email subject"
                  className="flex-1 px-3 py-1.5 rounded-xl text-xs tazko-input"
                />
              </div>

              {/* AI Writing Assistance Row */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={composeInstruction}
                  onChange={(e) => setComposeInstruction(e.target.value)}
                  placeholder="Optional AI note: e.g. confirm Tuesday 2pm politely..."
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl text-xs tazko-input"
                />
                <button
                  type="button"
                  disabled={composeBusy}
                  onClick={() => void runComposeAi('GENERATE')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-bold"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Draft</span>
                </button>
                <button
                  type="button"
                  disabled={composeBusy}
                  onClick={() => void runComposeAi('FORMALIZE')}
                  className="px-3 py-1.5 rounded-xl border text-xs font-semibold"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Make professional
                </button>
              </div>

              <textarea
                rows={7}
                data-testid="compose-body-input"
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Write your message..."
                className="w-full p-3 rounded-2xl text-sm tazko-input leading-relaxed"
              />

              {/* Pre-Send Guardrail Enforcement Banner */}
              {guardrailWarnings.length > 0 && (
                <div
                  data-testid="composer-presend-guardrail-alert"
                  className="p-3.5 rounded-2xl border border-amber-300 bg-amber-50 text-amber-950 text-xs space-y-2"
                >
                  <div className="flex items-center gap-1.5 font-extrabold">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>Pre-Send Safeguard Check — Review before sending</span>
                  </div>
                  <ul className="space-y-1 list-disc pl-4">
                    {guardrailWarnings.map((w) => (
                      <li key={w.code}>
                        <strong>{w.title}:</strong> {w.detail}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    data-testid="composer-acknowledge-guardrails-btn"
                    disabled={composeBusy}
                    onClick={() => void submitCompose(false, true)}
                    className="px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs"
                  >
                    Acknowledge Warnings &amp; Send
                  </button>
                </div>
              )}
            </div>

            <div
              className="px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                disabled={composeBusy}
                onClick={() => void submitCompose(true, false)}
                className="px-4 py-2 rounded-xl border text-xs font-semibold"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Save Draft
              </button>
              <div className="flex items-center gap-2">
                <input
                  type="datetime-local"
                  value={composeScheduleAt}
                  onChange={(e) => setComposeScheduleAt(e.target.value)}
                  aria-label="Schedule send time"
                  className="px-2.5 py-1.5 rounded-xl text-xs tazko-input hidden sm:block"
                />
                <button
                  type="button"
                  data-testid="compose-send-btn"
                  disabled={composeBusy}
                  onClick={() => void submitCompose(false, false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{composeBusy ? 'Sending...' : 'Send Email'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pending Approvals / Action Queue Slide-Over */}
      {approvalsOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end">
          <div
            className="w-full max-w-md h-full border-l p-5 flex flex-col gap-4 overflow-y-auto shadow-2xl"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base" style={{ fontFamily: 'var(--font-display)' }}>
                Drafts &amp; Pending Approvals
              </h2>
              <button type="button" onClick={() => setApprovalsOpen(false)} aria-label="Close approvals drawer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {pendingActions.length === 0 ? (
              <p className="text-xs py-8 text-center" style={{ color: 'var(--text-muted)' }}>
                No pending drafts or approvals waiting right now.
              </p>
            ) : (
              pendingActions.map((a) => (
                <div
                  key={a.id}
                  className="p-3.5 rounded-2xl border space-y-2 text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{a.recipientName || a.recipientAddress}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                      {a.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  {a.subject && <div className="font-semibold">{a.subject}</div>}
                  <p className="line-clamp-3" style={{ color: 'var(--text-secondary)' }}>
                    {a.bodyPlain}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {a.status !== 'APPROVED' && a.status !== 'SCHEDULED' && (
                      <button
                        type="button"
                        onClick={() => void handleActionQueueOp(a, 'approve')}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white font-bold text-[11px]"
                      >
                        Approve
                      </button>
                    )}
                    {a.status === 'APPROVED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleActionQueueOp(a, 'execute')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                        >
                          Send Now
                        </button>
                        <input
                          type="datetime-local"
                          value={scheduleInputMap[a.id] ?? ''}
                          onChange={(e) => setScheduleInputMap((m) => ({ ...m, [a.id]: e.target.value }))}
                          className="px-2 py-1 rounded-lg text-[11px] tazko-input"
                        />
                        <button
                          type="button"
                          onClick={() => void handleActionQueueOp(a, 'schedule')}
                          className="px-2.5 py-1.5 rounded-lg border font-semibold text-[11px]"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          Schedule
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleActionQueueOp(a, 'cancel')}
                      className="px-2.5 py-1.5 rounded-lg text-rose-600 font-semibold text-[11px]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {connectModal !== 'none' && renderConnectModal()}
    </div>
  );
}
