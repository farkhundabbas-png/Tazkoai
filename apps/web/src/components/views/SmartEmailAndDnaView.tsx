'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlignJustify,
  Archive,
  ArrowLeft,
  FileText,
  FolderOpen,
  Forward,
  Inbox,
  MailCheck,
  MailOpen,
  PenSquare,
  Reply,
  Rows3,
  Search,
  Send,
  ShieldBan,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MailSyncPopover } from './mail/MailSyncPopover';
import {
  buildConstrainedEmailHtmlDoc,
  useDesktopMailSplitters,
  VirtualizedThreadList,
  type MailListDensity,
} from './mail/VirtualizedThreadList';
import { PersonalMailView } from './PersonalMailView';

interface EmailAccount {
  id: string;
  provider: string;
  displayName: string;
  emailAddress: string | null;
  ownershipScope: 'PRIVATE_USER' | 'WORKSPACE_SHARED';
  isPrivate: boolean;
  status: string;
  syncStatus: string;
  syncRange?: string;
  backfillStatus?: string;
  backfillSyncedCount?: number;
  backfillTotalEst?: number | null;
  messageCount?: number;
  canSend: boolean;
  aiProcessingAllowed: boolean;
  defaultLanguage: string;
  defaultTone: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  signature: {
    name: string | null;
    title: string | null;
    company: string | null;
    contact: string | null;
    website: string | null;
    text: string | null;
    preview: string;
  };
}

interface EmailThreadRow {
  id: string;
  accountId: string;
  account: { id: string; provider: string; displayName: string; emailAddress: string | null; ownershipScope: string };
  subject: string;
  snippet: string | null;
  unreadCount: number;
  messageCount: number;
  priority: string;
  priorityReason: string | null;
  needsReply: boolean;
  projectTag: string | null;
  incrementalSummary: string | null;
  openQuestions: string[];
  deadlines: string[];
  lastMessageAt: string;
  latestMessage?: {
    id: string;
    fromEmail: string;
    fromName: string | null;
    direction: string;
    latestVisibleText: string;
    attachmentCount: number;
  } | null;
}

interface EmailThreadDetail {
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

interface DnaProfile {
  id: string;
  channel: string;
  accountId: string | null;
  greetingStyle: string;
  closingStyle: string;
  formality: string;
  messageLength: string;
  preferredLanguage: string;
  codeSwitching: string;
  emojiUsage: string;
  subjectStyle: string;
  learningOptIn: boolean;
  status: string;
}

interface RecipientProfile {
  id: string;
  emailOrHandle: string;
  displayName: string;
  category: string;
  isVip: boolean;
  professionalTitle: string | null;
  preferredGreeting: string | null;
  formality: string | null;
  responseLength: string | null;
}

interface CommActionItem {
  id: string;
  channel: string;
  recipientName: string;
  recipientAddress: string;
  subject: string | null;
  bodyPlain: string;
  status: string;
  deliveryStatus: string | null;
  errorMessage: string | null;
  missingInfoWarningsJson: string[];
  createdAt: string;
}

const PRIORITY_COLORS: Record<string, string> = {
  URGENT: 'bg-rose-100 text-rose-800 border-rose-200',
  IMPORTANT: 'bg-amber-100 text-amber-800 border-amber-200',
  REQUIRES_ATTENTION: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  ROUTINE: 'bg-slate-100 text-slate-700 border-slate-200',
  INFORMATIONAL: 'bg-sky-100 text-sky-700 border-sky-200',
  LOW: 'bg-zinc-100 text-zinc-500 border-zinc-200',
};

export function SmartEmailAndDnaView({
  workspace,
  onOpenVoice,
  hideExecutiveTabs = false,
}: {
  workspace: WorkspaceSummary;
  onOpenVoice?: () => void;
  hideExecutiveTabs?: boolean;
}) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<'inbox' | 'composer' | 'accounts' | 'dna' | 'queue' | 'executive' | 'calendar' | 'vault'>('inbox');
  const [pendingGuardrailWarnings, setPendingGuardrailWarnings] = useState<Array<{ code: string; severity: string; title: string; detail: string }>>([]);
  const [filterAccountId, setFilterAccountId] = useState<string>('');
  const [filterFolder, setFilterFolder] = useState<string>('INBOX');
  const [filterPriority, setFilterPriority] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [proSyncRange, setProSyncRange] = useState<string>('30d');
  const [extraThreads, setExtraThreads] = useState<EmailThreadRow[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [showHtml, setShowHtml] = useState(false);
  const [density, setDensity] = useState<MailListDensity>('compact');
  const [mobilePane, setMobilePane] = useState<'folders' | 'list' | 'detail'>('list');
  const [foldersDrawerOpen, setFoldersDrawerOpen] = useState(false);
  const [containerWidth, setContainerWidth] = useState<number>(1200);
  const { containerRef, folderWidth, listWidth, draggingHandle, startResize } = useDesktopMailSplitters({
    folder: 212,
    list: 356,
  });

  useEffect(() => {
    setExtraThreads([]);
  }, [workspace.id, filterAccountId, filterFolder, filterPriority, searchQuery]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncWidth = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    syncWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', syncWidth);
    return () => window.removeEventListener('resize', syncWidth);
  }, [containerRef, activeTab]);

  // Adaptive Smart Composer state
  const [compChannel, setCompChannel] = useState<'EMAIL' | 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM' | 'MESSENGER' | 'SMS' | 'NOTE'>('EMAIL');
  const [compAccountId, setCompAccountId] = useState<string>('');
  const [compTo, setCompTo] = useState('');
  const [compCc, setCompCc] = useState('');
  const [compBcc, setCompBcc] = useState('');
  const [compSubject, setCompSubject] = useState('');
  const [compInstruction, setCompInstruction] = useState('');
  const [compBody, setCompBody] = useState('');
  const [compPrecedence, setCompPrecedence] = useState<string[]>([]);
  const [compWarnings, setCompWarnings] = useState<string[]>([]);
  const [compBusy, setCompBusy] = useState(false);

  // Add Email Account form
  const [newProv, setNewProv] = useState<'GMAIL' | 'OUTLOOK' | 'IMAP_SMTP'>('GMAIL');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newScope, setNewScope] = useState<'PRIVATE_USER' | 'WORKSPACE_SHARED'>('PRIVATE_USER');
  const [newSigName, setNewSigName] = useState('');
  const [newSigTitle, setNewSigTitle] = useState('');
  const [newSigCompany, setNewSigCompany] = useState('');
  const [newImapHost, setNewImapHost] = useState('');
  const [newSmtpHost, setNewSmtpHost] = useState('');

  // Communication DNA form
  const [dnaChannel, setDnaChannel] = useState<'ALL' | 'EMAIL' | 'WHATSAPP' | 'TELEGRAM' | 'SMS'>('EMAIL');
  const [dnaGreeting, setDnaGreeting] = useState('Dear');
  const [dnaClosing, setDnaClosing] = useState('Best regards');
  const [dnaFormality, setDnaFormality] = useState<'CASUAL' | 'FRIENDLY' | 'BALANCED' | 'PROFESSIONAL' | 'EXECUTIVE_FORMAL'>('PROFESSIONAL');
  const [dnaLength, setDnaLength] = useState<'VERY_SHORT' | 'CONCISE' | 'MODERATE' | 'DETAILED'>('CONCISE');
  const [dnaLang, setDnaLang] = useState('en');
  const [dnaEmoji, setDnaEmoji] = useState<'NONE' | 'MINIMAL' | 'MODERATE'>('NONE');

  // Recipient Intelligence form
  const [recEmail, setRecEmail] = useState('');
  const [recName, setRecName] = useState('');
  const [recCategory, setRecCategory] = useState('SENIOR_MANAGEMENT');
  const [recFormality, setRecFormality] = useState('EXECUTIVE_FORMAL');

  const { data: accountsData } = useQuery({
    queryKey: ['email-accounts', workspace.id],
    queryFn: () =>
      apiFetch<{ accounts: EmailAccount[] }>(`/api/v1/workspaces/${workspace.id}/email/accounts`, {
        workspaceId: workspace.id,
      }),
    refetchInterval: (q) =>
      (q.state.data?.accounts ?? []).some(
        (a) => a.syncStatus === 'SYNCING' || a.backfillStatus === 'SYNCING' || a.backfillStatus === 'QUEUED',
      )
        ? 2500
        : false,
  });

  const { data: threadsData, isLoading: threadsLoading } = useQuery({
    queryKey: ['email-threads', workspace.id, filterAccountId, filterFolder, filterPriority, searchQuery],
    queryFn: () => {
      const q = new URLSearchParams();
      if (filterAccountId) q.set('accountId', filterAccountId);
      if (filterFolder) q.set('folder', filterFolder);
      if (filterPriority) q.set('priority', filterPriority);
      if (searchQuery.trim()) q.set('search', searchQuery.trim());
      q.set('limit', '40');
      q.set('offset', '0');
      return apiFetch<{
        threads: EmailThreadRow[];
        total: number;
        hasMore?: boolean;
        folderCounts?: Record<string, number>;
      }>(`/api/v1/workspaces/${workspace.id}/email/threads?${q.toString()}`, { workspaceId: workspace.id });
    },
  });

  const { data: threadDetailData } = useQuery({
    queryKey: ['email-thread-detail', workspace.id, selectedThreadId],
    enabled: Boolean(selectedThreadId),
    queryFn: () =>
      apiFetch<{ thread: EmailThreadDetail }>(`/api/v1/workspaces/${workspace.id}/email/threads/${selectedThreadId}`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: dnaData } = useQuery({
    queryKey: ['comm-dna', workspace.id],
    queryFn: () =>
      apiFetch<{ profiles: DnaProfile[] }>(`/api/v1/workspaces/${workspace.id}/communication/dna`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: recipientsData } = useQuery({
    queryKey: ['comm-recipients', workspace.id],
    queryFn: () =>
      apiFetch<{ recipients: RecipientProfile[] }>(`/api/v1/workspaces/${workspace.id}/communication/recipients`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: actionsData } = useQuery({
    queryKey: ['comm-actions', workspace.id],
    queryFn: () =>
      apiFetch<{ items: CommActionItem[] }>(`/api/v1/workspaces/${workspace.id}/communication/actions`, {
        workspaceId: workspace.id,
      }),
  });

  const { data: securityAlertsData } = useQuery({
    queryKey: ['exec-security-alerts', workspace.id],
    queryFn: () =>
      apiFetch<{
        alerts: Array<{ threadId: string; alertType: string; severity: string; explanation: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/executive-mail/security-alerts`, { workspaceId: workspace.id }),
  });

  const accounts = accountsData?.accounts ?? [];
  const firstThreads = threadsData?.threads ?? [];
  const threads = [...firstThreads, ...extraThreads.filter((e) => !firstThreads.some((f) => f.id === e.id))];
  const totalThreads = threadsData?.total ?? threads.length;
  const hasMoreThreads = threads.length < totalThreads;
  const folderCounts = threadsData?.folderCounts ?? {};
  const activeSyncAccount = accounts.find((a) => a.id === filterAccountId) ?? accounts[0] ?? null;

  async function triggerProSync(accountId: string, mode: 'incremental' | 'backfill', rangeOverride?: string) {
    const chosenRange = rangeOverride ?? proSyncRange;
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts/${accountId}/sync`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { mode, range: chosenRange, async: mode === 'backfill', resetCursor: mode === 'backfill' },
      });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      showToast(mode === 'backfill' ? `Started ${chosenRange} historical backfill.` : 'Checked for new emails.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Email sync failed');
    }
  }

  async function cancelProSync(accountId: string) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts/${accountId}/sync/cancel`, {
        method: 'POST',
        workspaceId: workspace.id,
      });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      showToast('Sync cancellation requested.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to cancel sync');
    }
  }

  const loadMoreProThreads = useCallback(async () => {
    if (loadingMore || !hasMoreThreads) return;
    setLoadingMore(true);
    try {
      const q = new URLSearchParams();
      if (filterAccountId) q.set('accountId', filterAccountId);
      if (filterFolder) q.set('folder', filterFolder);
      if (filterPriority) q.set('priority', filterPriority);
      if (searchQuery.trim()) q.set('search', searchQuery.trim());
      q.set('limit', '40');
      q.set('offset', String(threads.length));
      const res = await apiFetch<{ threads: EmailThreadRow[] }>(
        `/api/v1/workspaces/${workspace.id}/email/threads?${q.toString()}`,
        { workspaceId: workspace.id },
      );
      setExtraThreads((prev) => [...prev, ...(res.threads ?? [])]);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMoreThreads, filterAccountId, filterFolder, filterPriority, searchQuery, threads.length, workspace.id]);

  const securityAlertThreadIds = useMemo(
    () => new Set((securityAlertsData?.alerts ?? []).map((a) => a.threadId)),
    [securityAlertsData],
  );
  const selectedThread = threadDetailData?.thread ?? null;
  const selectedThreadAlerts = (securityAlertsData?.alerts ?? []).filter((a) => a.threadId === selectedThread?.id);
  const dnaProfiles = dnaData?.profiles ?? [];
  const recipients = recipientsData?.recipients ?? [];
  const actionQueue = actionsData?.items ?? [];

  const isSms = compChannel === 'SMS';
  // eslint-disable-next-line no-control-regex
  const isGsm = /^[\x00-\x7F\n\r]*$/.test(compBody);
  const smsSegments = compBody.length === 0 ? 0 : Math.ceil(compBody.length / (isGsm ? 153 : 67));

  async function runAdaptiveAi(action: 'GENERATE' | 'IMPROVE' | 'SHORTEN' | 'EXPAND' | 'FORMALIZE' | 'TRANSLATE') {
    if (!compInstruction.trim() && !compBody.trim()) {
      showToast('Enter an instruction or draft text first');
      return;
    }
    setCompBusy(true);
    try {
      const res = await apiFetch<{
        draft: {
          subject?: string;
          bodyPlain: string;
          appliedPrecedence: string[];
          missingInfoWarnings: string[];
          model: string;
        };
      }>(`/api/v1/workspaces/${workspace.id}/communication/compose-ai`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: JSON.stringify({
          channel: compChannel,
          instruction: compInstruction.trim() || `${action} this draft`,
          recipientName: compTo.split('@')[0] || 'Recipient',
          recipientIdentifier: compTo.trim() || undefined,
          accountId: compAccountId || accounts[0]?.id || null,
          action,
          existingDraft: compBody.trim() || undefined,
        }),
      });
      if (res.draft.subject) setCompSubject(res.draft.subject);
      setCompBody(res.draft.bodyPlain);
      setCompPrecedence(res.draft.appliedPrecedence ?? []);
      setCompWarnings(res.draft.missingInfoWarnings ?? []);
      showToast(`Channel-adaptive ${compChannel} draft generated (${res.draft.model})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI draft failed');
    } finally {
      setCompBusy(false);
    }
  }

  async function handleSaveOrSendEmail(mode: 'NEW' | 'DRAFT', acknowledgeWarnings = false) {
    if (compChannel === 'NOTE') {
      showToast('Internal Note kept private inside workspace — never delivered externally.');
      return;
    }
    const acctId = compAccountId || accounts[0]?.id;
    if (!acctId) {
      showToast('Connect or add a sending email account in Connected Accounts first.');
      return;
    }
    if (!compTo.trim() || !compBody.trim()) {
      showToast('Recipient and message body are required.');
      return;
    }
    setCompBusy(true);
    setPendingGuardrailWarnings([]);
    try {
      const res = await apiFetch<{ ok: boolean; deliveryStatus?: string; status?: string; error?: string }>(
        `/api/v1/workspaces/${workspace.id}/email/compose`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: JSON.stringify({
            accountId: acctId,
            mode,
            to: compTo.split(',').map((s) => s.trim()).filter(Boolean),
            cc: compCc.split(',').map((s) => s.trim()).filter(Boolean),
            bcc: compBcc.split(',').map((s) => s.trim()).filter(Boolean),
            subject: compSubject.trim() || '(No Subject)',
            bodyPlain: compBody,
            appendSignature: true,
            acknowledgeWarnings,
          }),
        },
      );
      qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      showToast(
        res.ok
          ? mode === 'DRAFT'
            ? 'Email draft saved cleanly.'
            : `Email dispatched (${res.deliveryStatus ?? 'PROVIDER_ACCEPTED'}).`
          : res.error ?? `Saved as draft (${res.deliveryStatus ?? 'UNCONFIGURED'})`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Compose failed';
      if (msg.toLowerCase().includes('pre-send safeguards') || msg.toLowerCase().includes('guardrail')) {
        const gRes = await apiFetch<{ warnings: Array<{ code: string; severity: string; title: string; detail: string }> }>(
          `/api/v1/workspaces/${workspace.id}/executive-mail/outbound-guardrails`,
          {
            method: 'POST',
            workspaceId: workspace.id,
            body: JSON.stringify({
              mode,
              subject: compSubject.trim() || undefined,
              bodyPlain: compBody,
              to: compTo.split(',').map((s) => s.trim()).filter(Boolean),
              cc: compCc.split(',').map((s) => s.trim()).filter(Boolean),
              bcc: compBcc.split(',').map((s) => s.trim()).filter(Boolean),
              attachmentCount: 0,
            }),
          },
        ).catch(() => ({ warnings: [] }));
        setPendingGuardrailWarnings(gRes.warnings);
      }
      showToast(msg);
    } finally {
      setCompBusy(false);
    }
  }

  async function updateThreadFlags(threadId: string, patch: { isArchived?: boolean; isRead?: boolean }) {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/threads/${threadId}/priority`, {
        method: 'PATCH',
        workspaceId: workspace.id,
        body: JSON.stringify(patch),
      });
      qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      qc.invalidateQueries({ queryKey: ['email-thread-detail', workspace.id, threadId] });
      showToast(
        patch.isArchived
          ? 'Thread archived cleanly.'
          : patch.isRead === false
            ? 'Thread marked unread.'
            : 'Thread marked read.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update thread');
    }
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: JSON.stringify({
          provider: newProv,
          displayName: newName.trim(),
          emailAddress: newEmail.trim(),
          ownershipScope: newScope,
          signatureName: newSigName.trim() || undefined,
          signatureTitle: newSigTitle.trim() || undefined,
          signatureCompany: newSigCompany.trim() || undefined,
          ...(newProv === 'IMAP_SMTP'
            ? { credentials: { imapHost: newImapHost.trim(), imapPort: 993, imapTls: true, smtpHost: newSmtpHost.trim(), smtpPort: 465, smtpTls: true } }
            : {}),
        }),
      });
      setNewName('');
      setNewEmail('');
      qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      showToast('Email account added with encrypted storage & privacy scope.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add email account');
    }
  }

  async function handleSaveDna(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/communication/dna`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: JSON.stringify({
          channel: dnaChannel,
          greetingStyle: dnaGreeting,
          closingStyle: dnaClosing,
          formality: dnaFormality,
          messageLength: dnaLength,
          preferredLanguage: dnaLang,
          emojiUsage: dnaEmoji,
          approveImmediately: true,
        }),
      });
      qc.invalidateQueries({ queryKey: ['comm-dna', workspace.id] });
      showToast(`Communication DNA approved for ${dnaChannel}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save DNA');
    }
  }

  async function handleAnalyzeMyStyle() {
    try {
      const res = await apiFetch<{
        analyzedSampleCount: number;
        detectedPreview: { greetingStyle: string; closingStyle: string; formality: string; messageLength: string; preferredLanguage: string; emojiUsage: string };
      }>(`/api/v1/workspaces/${workspace.id}/communication/dna/analyze`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: JSON.stringify({ channel: dnaChannel, optInConfirmed: true }),
      });
      setDnaGreeting(res.detectedPreview.greetingStyle);
      setDnaClosing(res.detectedPreview.closingStyle);
      setDnaFormality(res.detectedPreview.formality as typeof dnaFormality);
      setDnaLength(res.detectedPreview.messageLength as typeof dnaLength);
      setDnaLang(res.detectedPreview.preferredLanguage);
      setDnaEmoji(res.detectedPreview.emojiUsage as typeof dnaEmoji);
      showToast(`Analyzed ${res.analyzedSampleCount} authorized outbound sent samples — review & click Approve DNA.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Style analysis failed');
    }
  }

  async function handleSaveRecipient(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/communication/recipients`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: JSON.stringify({
          emailOrHandle: recEmail.trim(),
          displayName: recName.trim(),
          category: recCategory,
          formality: recFormality,
        }),
      });
      setRecEmail('');
      setRecName('');
      qc.invalidateQueries({ queryKey: ['comm-recipients', workspace.id] });
      showToast('Recipient relationship intelligence saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save recipient');
    }
  }

  async function handleActionOp(actionId: string, op: 'approve' | 'execute' | 'cancel') {
    try {
      const res = await apiFetch<{ ok?: boolean; action?: CommActionItem }>(
        `/api/v1/workspaces/${workspace.id}/communication/actions/${actionId}/${op}`,
        { method: 'POST', workspaceId: workspace.id },
      );
      qc.invalidateQueries({ queryKey: ['comm-actions', workspace.id] });
      showToast(
        op === 'execute'
          ? res.ok
            ? 'Action sent cleanly via provider.'
            : res.action?.errorMessage ?? 'Provider not connected — draft preserved.'
          : `Action ${op}d.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Action ${op} failed`);
    }
  }

  const proFolders: Array<{ id: string; label: string; icon: typeof Inbox; count?: number }> = [
    { id: 'INBOX', label: 'Inbox', icon: Inbox, count: folderCounts.inbox },
    { id: 'SENT', label: 'Sent', icon: Send, count: folderCounts.sent },
    { id: 'DRAFTS', label: 'Drafts', icon: FileText, count: folderCounts.drafts },
    { id: 'ARCHIVE', label: 'Archive', icon: Archive, count: folderCounts.archive },
    { id: 'SPAM', label: 'Spam', icon: ShieldBan, count: folderCounts.spam },
    { id: 'TRASH', label: 'Trash', icon: Trash2, count: folderCounts.trash },
    { id: 'ALL', label: 'All Mail', icon: MailOpen, count: folderCounts.all },
  ];

  const isThreePaneDesktop = containerWidth >= 740;
  const isTwoPaneCompact = containerWidth >= 540 && containerWidth < 740;
  const isSinglePaneMobile = containerWidth < 540;

  const effectiveFolderWidth = isThreePaneDesktop
    ? Math.min(folderWidth, Math.max(164, Math.floor(containerWidth * 0.22)))
    : 236;
  const effectiveListWidth = isThreePaneDesktop
    ? Math.min(listWidth, Math.max(248, Math.floor(containerWidth * 0.36)))
    : isTwoPaneCompact
      ? Math.min(listWidth, Math.max(240, Math.floor(containerWidth * 0.44)))
      : containerWidth;

  const activeFolderLabel = proFolders.find((f) => f.id === filterFolder)?.label ?? 'Inbox';

  const selectProFolder = (folderId: string) => {
    setFilterFolder(folderId);
    setSelectedThreadId(null);
    setMobilePane('list');
    setFoldersDrawerOpen(false);
  };

  const selectProThread = (threadId: string) => {
    setSelectedThreadId(threadId);
    if (isSinglePaneMobile) {
      setMobilePane('detail');
    }
  };

  const renderProFolderContent = (showClose: boolean) => (
    <>
      <div
        className="shrink-0 p-2.5 border-b flex items-center gap-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          data-testid="inbox-compose-btn"
          onClick={() => {
            setFoldersDrawerOpen(false);
            setActiveTab('composer');
          }}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition min-h-[36px]"
        >
          <PenSquare className="w-3.5 h-3.5 shrink-0" />
          <span>Compose</span>
        </button>
        {showClose && (
          <button
            type="button"
            aria-label="Close folders"
            onClick={() => {
              setFoldersDrawerOpen(false);
              setMobilePane('list');
            }}
            className="p-2 rounded-lg border shrink-0"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div
        data-testid="inbox-folders-scroll"
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden tazko-scroll p-2 space-y-3"
      >
        <nav aria-label="Pro mail folders" className="space-y-0.5">
          <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Folders
          </div>
          {proFolders.map((f) => {
            const Icon = f.icon;
            const active = filterFolder === f.id;
            return (
              <button
                key={f.id}
                type="button"
                data-testid={`inbox-folder-${f.id.toLowerCase()}`}
                onClick={() => selectProFolder(f.id)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition min-h-[32px] hover:bg-[var(--bg-hover)]"
                style={
                  active
                    ? { color: 'var(--accent)', background: 'var(--bg-active)', fontWeight: 700 }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{f.label}</span>
                </span>
                {f.count !== undefined && f.count > 0 && (
                  <span
                    className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums shrink-0"
                    style={{
                      background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      color: active ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {f.count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Priority
          </div>
          <select
            aria-label="Filter by priority"
            className="w-full px-2.5 py-1.5 text-xs tazko-input"
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
          >
            <option value="">All Priorities</option>
            <option value="URGENT">Urgent</option>
            <option value="IMPORTANT">Important</option>
            <option value="REQUIRES_ATTENTION">Requires Attention</option>
            <option value="INFORMATIONAL">Informational</option>
            <option value="ROUTINE">Routine</option>
            <option value="LOW">Noise / Low</option>
          </select>
        </div>

        <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Mailboxes ({accounts.length})
          </div>
          <button
            type="button"
            onClick={() => setFilterAccountId('')}
            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium truncate hover:bg-[var(--bg-hover)]"
            style={
              filterAccountId === ''
                ? { background: 'var(--bg-active)', color: 'var(--accent)', fontWeight: 700 }
                : { color: 'var(--text-secondary)' }
            }
          >
            All Accessible ({accounts.length})
          </button>
          {accounts.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setFilterAccountId(a.id)}
              className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium truncate hover:bg-[var(--bg-hover)]"
              style={
                filterAccountId === a.id
                  ? { background: 'var(--bg-active)', color: 'var(--accent)', fontWeight: 700 }
                  : { color: 'var(--text-secondary)' }
              }
              title={a.emailAddress ?? a.displayName}
            >
              {a.displayName} ({a.isPrivate ? 'Private' : 'Shared'})
            </button>
          ))}
        </div>
      </div>

      <div className="shrink-0 p-2.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
        <button
          type="button"
          data-testid="inbox-pending-approvals-btn"
          onClick={() => {
            setFoldersDrawerOpen(false);
            setActiveTab('queue');
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition hover:border-indigo-400"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="truncate">Action Queue</span>
          <span
            className="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            {actionQueue.filter((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED').length}
          </span>
        </button>
      </div>
    </>
  );

  return (
    <div
      className="flex-1 h-full min-h-0 min-w-0 flex flex-col overflow-hidden"
      data-testid="smart-email-dna-view"
    >
      {/* Compact Sticky Top Tab Bar */}
      <div
        className="shrink-0 px-3 sm:px-4 py-2 border-b flex items-center justify-between gap-2 overflow-x-auto tazko-scroll"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1.5 shrink-0">
          {(
            (
              hideExecutiveTabs
                ? ([
                    ['inbox', `📬 Threads (${totalThreads.toLocaleString()})`],
                    ['composer', '✍️ Compose'],
                    ['accounts', `🔐 Mailboxes (${accounts.length})`],
                    ['dna', `🧬 DNA (${dnaProfiles.length})`],
                    ['queue', `⚡ Queue (${actionQueue.filter((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED').length})`],
                  ] as const)
                : ([
                    ['inbox', `📬 Email Threads (${totalThreads.toLocaleString()})`],
                    ['composer', '✍️ Smart Composer'],
                    ['accounts', `🔐 Accounts (${accounts.length})`],
                    ['dna', `🧬 Communication DNA (${dnaProfiles.length})`],
                    ['queue', `⚡ Action Queue (${actionQueue.filter((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED').length})`],
                    ['executive', '🎙️ Executive Brief & Guardrails'],
                    ['calendar', '📅 Calendar & Slots'],
                    ['vault', '🧳 Vault & Screener'],
                  ] as const)
            )
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`email-tab-${id}`}
              onClick={() => setActiveTab(id)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                activeTab === id ? 'bg-indigo-600 text-white shadow-xs' : 'border hover:bg-[var(--bg-hover)]'
              }`}
              style={activeTab === id ? undefined : { borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: VIEWPORT-CONSTRAINED 3-PANE EMAIL INBOX */}
      {activeTab === 'inbox' && (
        <div
          ref={containerRef}
          data-testid="pro-smart-inbox-workspace"
          data-layout-mode={isThreePaneDesktop ? 'desktop-3pane' : isTwoPaneCompact ? 'compact-2pane' : 'mobile-1pane'}
          className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative"
          style={{ background: 'var(--bg-surface)' }}
        >
          {/* PANEL 1: Folder & Mailbox Rail */}
          {isThreePaneDesktop && (
            <>
              <aside
                data-testid="inbox-panel-folders"
                className="h-full min-h-0 shrink-0 flex flex-col overflow-hidden"
                style={{ width: `${effectiveFolderWidth}px`, background: 'var(--bg-subtle)' }}
              >
                {renderProFolderContent(false)}
              </aside>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize folder panel"
                data-testid="inbox-resizer-left"
                data-dragging={draggingHandle === 'folder' ? 'true' : 'false'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  startResize('folder', e.clientX);
                }}
                className="tazko-mail-resizer"
              />
            </>
          )}

          {isSinglePaneMobile && mobilePane === 'folders' && (
            <aside
              data-testid="inbox-panel-folders"
              className="w-full h-full min-h-0 flex flex-col overflow-hidden"
              style={{ background: 'var(--bg-subtle)' }}
            >
              {renderProFolderContent(true)}
            </aside>
          )}

          {isTwoPaneCompact && foldersDrawerOpen && (
            <div
              className="absolute inset-0 z-30 bg-black/35 flex"
              onClick={() => setFoldersDrawerOpen(false)}
            >
              <aside
                data-testid="inbox-panel-folders"
                className="w-60 max-w-[82%] h-full min-h-0 flex flex-col overflow-hidden border-r shadow-xl"
                style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                onClick={(e) => e.stopPropagation()}
              >
                {renderProFolderContent(true)}
              </aside>
            </div>
          )}

          {/* PANEL 2: Virtualized Thread List */}
          {(!isSinglePaneMobile || mobilePane === 'list') && (
            <>
              <section
                data-testid="inbox-panel-list"
                className="h-full min-h-0 min-w-0 flex flex-col overflow-hidden shrink-0"
                style={{
                  width: isSinglePaneMobile ? '100%' : `${effectiveListWidth}px`,
                  background: 'var(--bg-surface)',
                  borderRight: isSinglePaneMobile ? undefined : '1px solid var(--border-subtle)',
                }}
              >
                <div
                  className="shrink-0 px-3 py-2 border-b space-y-2"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
                >
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {!isThreePaneDesktop && (
                        <button
                          type="button"
                          data-testid="inbox-mobile-folders-btn"
                          aria-label="Open mail folders"
                          onClick={() => {
                            if (isSinglePaneMobile) setMobilePane('folders');
                            else setFoldersDrawerOpen(true);
                          }}
                          className="p-1.5 rounded-lg border hover:border-indigo-400 shrink-0"
                          style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-indigo-600" />
                        </button>
                      )}
                      <h2 className="text-xs font-extrabold truncate" style={{ fontFamily: 'var(--font-display)' }}>
                        {activeFolderLabel}
                      </h2>
                      <span
                        data-testid="inbox-list-total-count"
                        className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums shrink-0"
                        style={{ background: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                      >
                        {totalThreads.toLocaleString()}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid="inbox-density-toggle"
                        onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
                        title={density === 'compact' ? 'Density: Compact' : 'Density: Comfortable'}
                        aria-label="Toggle inbox row density"
                        className="p-1.5 rounded-lg border hover:border-indigo-400 shrink-0"
                        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        {density === 'compact' ? <AlignJustify className="w-3.5 h-3.5" /> : <Rows3 className="w-3.5 h-3.5" />}
                      </button>

                      {activeSyncAccount && (
                        <MailSyncPopover
                          account={activeSyncAccount}
                          selectedRange={proSyncRange}
                          onChangeRange={setProSyncRange}
                          onIncrementalSync={() => void triggerProSync(activeSyncAccount.id, 'incremental')}
                          onBackfillSync={(range) => void triggerProSync(activeSyncAccount.id, 'backfill', range)}
                          onCancelSync={() => void cancelProSync(activeSyncAccount.id)}
                        />
                      )}
                    </div>
                  </div>

                  <div className="relative">
                    <Search
                      className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: 'var(--text-muted)' }}
                    />
                    <input
                      type="search"
                      data-testid="inbox-search-input"
                      className="w-full h-8 pl-8 pr-2.5 text-xs tazko-input"
                      placeholder="Search subjects, projects, senders..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                </div>

                <VirtualizedThreadList
                  threads={threads}
                  totalCount={totalThreads}
                  hasMore={hasMoreThreads}
                  loadingMore={loadingMore}
                  isLoading={threadsLoading}
                  density={density}
                  selectedThreadId={selectedThreadId}
                  securityAlertThreadIds={securityAlertThreadIds}
                  showAccountTag
                  emptyMessage="No email threads yet. Add a Gmail, Outlook/M365, or Custom TLS IMAP/SMTP account in Accounts."
                  onSelectThread={selectProThread}
                  onLoadMore={() => void loadMoreProThreads()}
                  resetScrollKey={`${workspace.id}|${filterAccountId}|${filterFolder}|${filterPriority}|${searchQuery}`}
                />
              </section>

              {!isSinglePaneMobile && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize email list panel"
                  data-testid="inbox-resizer-middle"
                  data-dragging={draggingHandle === 'list' ? 'true' : 'false'}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    startResize('list', e.clientX);
                  }}
                  className="tazko-mail-resizer"
                />
              )}
            </>
          )}

          {/* PANEL 3: Thread Reader (Sticky Header + Independently Scrolling Content) */}
          {(!isSinglePaneMobile || mobilePane === 'detail') && (
            <section
              data-testid="inbox-panel-reader"
              className="flex-1 min-w-0 h-full min-h-0 flex flex-col overflow-hidden"
              style={{ background: 'var(--bg-surface)' }}
            >
              {!selectedThread ? (
                <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center p-6 space-y-2">
                  {isSinglePaneMobile && (
                    <button
                      type="button"
                      data-testid="inbox-mobile-back-btn"
                      onClick={() => setMobilePane('list')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold mb-2"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back to list</span>
                    </button>
                  )}
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <MailOpen className="w-6 h-6" />
                  </div>
                  <div className="font-bold text-sm">Select an email thread to read</div>
                  <p className="text-xs max-w-sm" style={{ color: 'var(--text-muted)' }}>
                    View structured To/CC headers, constrained HTML with tracker blocking, thread intelligence, and attachment summaries.
                  </p>
                </div>
              ) : (
                <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
                  {/* Sticky Reader Header */}
                  <div
                    data-testid="inbox-reader-header"
                    className="shrink-0 px-4 py-2.5 border-b flex flex-wrap items-start justify-between gap-2"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      {isSinglePaneMobile && (
                        <button
                          type="button"
                          data-testid="inbox-mobile-back-btn"
                          onClick={() => {
                            setSelectedThreadId(null);
                            setMobilePane('list');
                          }}
                          aria-label="Back to email list"
                          className="p-1.5 rounded-lg border shrink-0"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="font-extrabold text-sm leading-snug line-clamp-2 break-words">
                          {selectedThread.subject}
                        </h3>
                        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Mailbox: <strong>{selectedThread.account.displayName}</strong> ({selectedThread.account.emailAddress}) ·{' '}
                          <span className="font-semibold text-indigo-600">{selectedThread.priority}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid="reader-toggle-html-btn"
                        onClick={() => setShowHtml((v) => !v)}
                        className="px-2 py-1 rounded-lg border text-[11px] font-semibold hover:border-indigo-400"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        {showHtml ? 'Plain Text' : 'HTML'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const last = selectedThread.messages[selectedThread.messages.length - 1];
                          setCompChannel('EMAIL');
                          setCompAccountId(selectedThread.account.id);
                          setCompTo(last?.fromEmail ?? '');
                          setCompSubject(selectedThread.subject.startsWith('Re:') ? selectedThread.subject : `Re: ${selectedThread.subject}`);
                          setCompInstruction(`Reply professionally to: ${last?.latestVisibleText?.slice(0, 180) ?? selectedThread.subject}`);
                          setActiveTab('composer');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                      >
                        <Reply className="w-3 h-3" />
                        <span>AI Reply</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCompChannel('EMAIL');
                          setCompAccountId(selectedThread.account.id);
                          setCompSubject(`Fwd: ${selectedThread.subject}`);
                          setCompBody(`\n\n--- Forwarded Message ---\n${selectedThread.messages[selectedThread.messages.length - 1]?.latestVisibleText ?? ''}`);
                          setActiveTab('composer');
                        }}
                        title="Forward"
                        className="p-1.5 rounded-lg border hover:border-indigo-400"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <Forward className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void updateThreadFlags(selectedThread.id, { isRead: false })}
                        title="Mark unread"
                        className="p-1.5 rounded-lg border hover:border-indigo-400"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <MailCheck className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void updateThreadFlags(selectedThread.id, { isArchived: true })}
                        title="Archive"
                        className="p-1.5 rounded-lg border hover:border-indigo-400"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Independently Scrolling Message & Intelligence Body */}
                  <div
                    data-testid="inbox-reader-scroll"
                    className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden tazko-scroll p-4 space-y-3"
                    style={{ background: 'var(--bg-app)' }}
                  >
                    {selectedThreadAlerts.length > 0 && (
                      <div
                        data-testid="contextual-thread-security-alert"
                        className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-950 text-xs space-y-1"
                      >
                        <div className="font-extrabold">🚨 Contextual Email Security Warning</div>
                        {selectedThreadAlerts.map((a, idx) => (
                          <div key={idx} className="break-words">
                            <strong>{a.alertType.replace(/_/g, ' ')}:</strong> {a.explanation}
                          </div>
                        ))}
                      </div>
                    )}

                    {(selectedThread.intelligence.latestRequest || selectedThread.intelligence.deadlines?.length > 0) && (
                      <div
                        className="p-3 rounded-xl border text-xs space-y-1"
                        style={{ background: 'var(--accent-soft)', borderColor: 'var(--accent-border)' }}
                      >
                        <div className="font-bold" style={{ color: 'var(--accent)' }}>
                          🧠 Email Thread Intelligence
                        </div>
                        {selectedThread.intelligence.latestRequest && (
                          <div className="break-words">
                            <strong>Latest Request:</strong> {selectedThread.intelligence.latestRequest}
                          </div>
                        )}
                        {selectedThread.intelligence.deadlines?.length > 0 && (
                          <div className="text-rose-700 font-semibold break-words">
                            ⏰ Deadlines: {selectedThread.intelligence.deadlines.join(' · ')}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedThread.messages.map((m) => (
                      <article
                        key={m.id}
                        className="p-4 rounded-2xl border space-y-2.5 min-w-0 overflow-hidden"
                        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="flex flex-wrap justify-between gap-2 text-[11px] min-w-0">
                          <div className="min-w-0 truncate">
                            <strong>{m.fromName || m.fromEmail}</strong>{' '}
                            <span style={{ color: 'var(--text-muted)' }}>&lt;{m.fromEmail}&gt;</span>
                          </div>
                          <span className="shrink-0 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {new Date(m.receivedAt).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                          To: {(m.toRecipients ?? []).join(', ')}
                          {m.ccRecipients?.length ? ` · CC: ${m.ccRecipients.join(', ')}` : ''}
                        </div>
                        {m.bodyHtmlSanitized && (showHtml || (!m.latestVisibleText?.trim() && !m.bodyPlain?.trim())) ? (
                          <div className="w-full max-w-full overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                            <iframe
                              title={`Sanitized email message ${m.id}`}
                              sandbox=""
                              referrerPolicy="no-referrer"
                              srcDoc={buildConstrainedEmailHtmlDoc(m.bodyHtmlSanitized)}
                              className="w-full max-w-full h-[460px] bg-white block"
                            />
                          </div>
                        ) : (
                          <div className="text-xs whitespace-pre-wrap font-sans leading-relaxed break-words [overflow-wrap:anywhere] max-w-full">
                            {m.latestVisibleText || m.bodyPlain}
                          </div>
                        )}
                        {m.hasQuotedContent && (
                          <div className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 inline-block">
                            Quoted historical thread hidden from new-request extraction
                          </div>
                        )}
                        {m.attachments.length > 0 && (
                          <div className="pt-2 border-t flex flex-wrap gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                            {m.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="text-[11px] px-2.5 py-1.5 rounded-lg border flex items-center gap-2 max-w-full"
                                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                              >
                                <span className="truncate">📎 {att.filename}</span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await apiFetch<{ summary: string }>(
                                      `/api/v1/workspaces/${workspace.id}/email/attachments/${att.id}/summarize`,
                                      { method: 'POST', workspaceId: workspace.id, body: JSON.stringify({}) },
                                    );
                                    qc.invalidateQueries({ queryKey: ['email-thread-detail', workspace.id, selectedThreadId] });
                                    showToast(res.summary.slice(0, 140));
                                  }}
                                  className="text-indigo-600 font-bold hover:underline shrink-0"
                                >
                                  ✨ Summarize
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* TAB 2+: SCROLLABLE CONTENT AREA FOR COMPOSER, ACCOUNTS, DNA, QUEUE, CALENDAR & VAULT */}
      {activeTab !== 'inbox' && activeTab !== 'executive' && (
        <div className="flex-1 min-h-0 overflow-y-auto tazko-scroll p-4 sm:p-5">
          <div className="max-w-[1480px] mx-auto space-y-4">
      {/* TAB 2: CHANNEL-ADAPTIVE SMART COMPOSER */}
      {activeTab === 'composer' && (
        <div className="tazko-card p-4 space-y-4" data-testid="channel-adaptive-composer">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(['EMAIL', 'WHATSAPP', 'TELEGRAM', 'INSTAGRAM', 'MESSENGER', 'SMS', 'NOTE'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setCompChannel(ch)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold ${
                    compChannel === ch
                      ? ch === 'NOTE'
                        ? 'bg-amber-600 text-white'
                        : 'bg-indigo-600 text-white'
                      : 'border'
                  }`}
                  style={compChannel === ch ? undefined : { borderColor: 'var(--border-subtle)' }}
                >
                  {ch === 'NOTE' ? '🔒 Internal Note' : ch}
                </button>
              ))}
            </div>
            {isSms && (
              <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-sky-100 text-sky-900">
                SMS: {compBody.length} chars · {isGsm ? 'GSM-7' : 'UCS-2 Unicode'} · {smsSegments} segment(s)
              </span>
            )}
          </div>

          {compChannel === 'NOTE' && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
              🔒 Internal Team Note — strictly isolated inside TAZKO and will NEVER be transmitted via email, SMS, or external messaging.
            </div>
          )}

          {compChannel === 'EMAIL' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold mb-1">From Account</label>
                <select
                  className="w-full px-3 py-1.5 text-xs tazko-input"
                  value={compAccountId || accounts[0]?.id || ''}
                  onChange={(e) => setCompAccountId(e.target.value)}
                >
                  {accounts.length === 0 ? (
                    <option value="">No email account added yet</option>
                  ) : (
                    accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName} &lt;{a.emailAddress}&gt; ({a.provider})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">To (Recipient Email)</label>
                <input className="w-full px-3 py-1.5 text-xs tazko-input" value={compTo} onChange={(e) => setCompTo(e.target.value)} placeholder="ahmed@company.com" />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">CC (optional)</label>
                <input className="w-full px-3 py-1.5 text-xs tazko-input" value={compCc} onChange={(e) => setCompCc(e.target.value)} placeholder="manager@company.com" />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">BCC (optional)</label>
                <input className="w-full px-3 py-1.5 text-xs tazko-input" value={compBcc} onChange={(e) => setCompBcc(e.target.value)} placeholder="archive@company.com" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold mb-1">Subject</label>
                <input className="w-full px-3 py-1.5 text-xs tazko-input" value={compSubject} onChange={(e) => setCompSubject(e.target.value)} placeholder="Quotation Ready — Availability Confirmation" />
              </div>
            </div>
          )}

          {compChannel !== 'EMAIL' && compChannel !== 'NOTE' && (
            <div>
              <label className="block text-[11px] font-bold mb-1">Recipient ({compChannel})</label>
              <input className="w-full px-3 py-1.5 text-xs tazko-input" value={compTo} onChange={(e) => setCompTo(e.target.value)} placeholder="Customer name or phone/handle" />
            </div>
          )}

          {/* AI Adaptive Instruction Bar */}
          <div className="p-3 rounded-xl border space-y-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
            <div className="flex flex-wrap gap-2">
              <input
                className="flex-1 min-w-[200px] px-3 py-1.5 text-xs tazko-input"
                placeholder="Tell TAZKO what to write (e.g. Tell Ahmed the quotation is ready and ask for tomorrow's availability)"
                value={compInstruction}
                onChange={(e) => setCompInstruction(e.target.value)}
              />
              <button type="button" disabled={compBusy} onClick={() => runAdaptiveAi('GENERATE')} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-50">
                ✨ AI Generate
              </button>
              <button type="button" disabled={compBusy} onClick={() => runAdaptiveAi('IMPROVE')} className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold">
                Improve
              </button>
              <button type="button" disabled={compBusy} onClick={() => runAdaptiveAi('SHORTEN')} className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold">
                Shorten
              </button>
              <button type="button" disabled={compBusy} onClick={() => runAdaptiveAi('FORMALIZE')} className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold">
                Formalize
              </button>
              <button type="button" disabled={compBusy} onClick={() => runAdaptiveAi('TRANSLATE')} className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold">
                Translate
              </button>
            </div>
            {compPrecedence.length > 0 && (
              <div className="text-[10px] text-indigo-700 dark:text-indigo-300">
                Precedence applied: {compPrecedence.join(' → ')}
              </div>
            )}
            {compWarnings.map((w, i) => (
              <div key={i} className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                ⚠️ {w}
              </div>
            ))}
          </div>

          <textarea
            rows={7}
            className="w-full p-3 text-xs tazko-input font-sans"
            value={compBody}
            onChange={(e) => setCompBody(e.target.value)}
            placeholder={compChannel === 'EMAIL' ? 'Write or AI-generate your structured professional email...' : `Write or AI-generate your concise ${compChannel} message...`}
          />

          {pendingGuardrailWarnings.length > 0 && (
            <div
              data-testid="composer-presend-guardrail-alert"
              className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950 text-xs space-y-2"
            >
              <div className="font-extrabold">🛡️ Pre-Send Safeguard Blocked Sending — Review Warnings:</div>
              {pendingGuardrailWarnings.map((w, idx) => (
                <div key={idx} className="p-2 rounded-lg bg-white border border-rose-200">
                  <strong>[{w.severity}] {w.title}:</strong> {w.detail}
                </div>
              ))}
              <div className="flex flex-wrap gap-2 justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setPendingGuardrailWarnings([])}
                  className="px-3 py-1 rounded-lg border border-rose-300 bg-white font-bold text-rose-900"
                >
                  Edit Draft
                </button>
                <button
                  type="button"
                  data-testid="composer-acknowledge-send-btn"
                  disabled={compBusy}
                  onClick={() => handleSaveOrSendEmail('NEW', true)}
                  className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold"
                >
                  ⚠️ Acknowledge Warnings &amp; Send Anyway
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            {compChannel === 'EMAIL' && (
              <button type="button" disabled={compBusy} onClick={() => handleSaveOrSendEmail('DRAFT')} className="px-3.5 py-2 rounded-xl border text-xs font-bold">
                💾 Save Draft
              </button>
            )}
            <button type="button" disabled={compBusy} onClick={() => handleSaveOrSendEmail('NEW')} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">
              {compChannel === 'NOTE' ? '🔒 Save Private Note' : `📤 Send via ${compChannel}`}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: MULTIPLE EMAIL ACCOUNTS & DIAGNOSTICS */}
      {activeTab === 'accounts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleCreateAccount} className="lg:col-span-5 tazko-card p-4 space-y-3">
            <h3 className="font-extrabold text-sm">➕ Connect Email Account</h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Connect multiple Gmail, Google Workspace, Outlook/M365, Shared Mailboxes, or TLS-enforced Custom IMAP/SMTP accounts. Personal accounts stay strictly private by default.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={newProv} onChange={(e) => setNewProv(e.target.value as typeof newProv)}>
                <option value="GMAIL">Gmail / Google Workspace</option>
                <option value="OUTLOOK">Outlook / Microsoft 365</option>
                <option value="IMAP_SMTP">Custom Domain (TLS IMAP/SMTP)</option>
              </select>
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={newScope} onChange={(e) => setNewScope(e.target.value as typeof newScope)}>
                <option value="PRIVATE_USER">🔒 Private (Only Me)</option>
                <option value="WORKSPACE_SHARED">🏢 Workspace Shared</option>
              </select>
            </div>
            <input required className="w-full px-3 py-1.5 text-xs tazko-input" placeholder="Account Label (e.g. Company Outlook / Personal Gmail / Sales Mailbox)" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <input required type="email" className="w-full px-3 py-1.5 text-xs tazko-input" placeholder="Email Address (e.g. founder@company.com)" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            {newProv === 'IMAP_SMTP' && (
              <div className="grid grid-cols-2 gap-2">
                <input className="px-3 py-1.5 text-xs tazko-input" placeholder="IMAP Host (TLS :993)" value={newImapHost} onChange={(e) => setNewImapHost(e.target.value)} />
                <input className="px-3 py-1.5 text-xs tazko-input" placeholder="SMTP Host (TLS :465)" value={newSmtpHost} onChange={(e) => setNewSmtpHost(e.target.value)} />
              </div>
            )}
            <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="text-[11px] font-bold">Account Signature (never duplicated)</div>
              <div className="grid grid-cols-3 gap-2">
                <input className="px-2.5 py-1 text-xs tazko-input" placeholder="Full Name" value={newSigName} onChange={(e) => setNewSigName(e.target.value)} />
                <input className="px-2.5 py-1 text-xs tazko-input" placeholder="Job Title" value={newSigTitle} onChange={(e) => setNewSigTitle(e.target.value)} />
                <input className="px-2.5 py-1 text-xs tazko-input" placeholder="Company" value={newSigCompany} onChange={(e) => setNewSigCompany(e.target.value)} />
              </div>
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">
              Save Email Account
            </button>
          </form>

          <div className="lg:col-span-7 tazko-card p-4 space-y-3">
            <h3 className="font-extrabold text-sm">Connected Mailboxes ({accounts.length})</h3>
            {accounts.length === 0 ? (
              <div className="text-xs p-4 rounded-xl border border-dashed" style={{ color: 'var(--text-muted)', borderColor: 'var(--border-subtle)' }}>
                No email accounts configured yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {accounts.map((a) => (
                  <div key={a.id} className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div>
                      <div className="font-bold text-xs flex items-center gap-1.5">
                        <span>{a.displayName}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-indigo-100 text-indigo-800">{a.provider}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-700">
                          {a.isPrivate ? '🔒 Private' : '🏢 Shared'}
                        </span>
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {a.emailAddress} · Status: <strong>{a.status}</strong> · AI: {a.aiProcessingAllowed ? 'Allowed' : 'Blocked'}
                      </div>
                      {a.lastError && <div className="text-[10px] text-rose-600 mt-0.5">{a.lastError}</div>}
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiFetch<{ detail: string }>(`/api/v1/workspaces/${workspace.id}/email/accounts/${a.id}/test`, {
                            method: 'POST',
                            workspaceId: workspace.id,
                          });
                          qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
                          showToast(res.detail);
                        }}
                        className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold"
                      >
                        Test
                      </button>
                      {(a.provider === 'GMAIL' || a.provider === 'OUTLOOK') && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await apiFetch<{ configured: boolean; authUrl: string | null; missingEnv?: string[] }>(
                              `/api/v1/workspaces/${workspace.id}/email/oauth/${a.provider.toLowerCase()}/start`,
                              { workspaceId: workspace.id },
                            );
                            if (res.configured && res.authUrl) window.open(res.authUrl, '_blank');
                            else showToast(`OAuth requires server env: ${(res.missingEnv ?? []).join(', ')}`);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                        >
                          OAuth Sign-In
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: PERSONAL COMMUNICATION DNA & RECIPIENT INTELLIGENCE */}
      {activeTab === 'dna' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleSaveDna} className="tazko-card p-4 space-y-3" data-testid="communication-dna-panel">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm">🧬 Personal Communication DNA</h3>
              <button type="button" onClick={handleAnalyzeMyStyle} className="px-2.5 py-1 rounded-lg border text-[11px] font-bold text-indigo-700">
                🔍 Analyze My Writing Style (Opt-In)
              </button>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Learns strictly from your authorized outbound sent messages. Incoming emails never modify your style profile.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={dnaChannel} onChange={(e) => setDnaChannel(e.target.value as typeof dnaChannel)}>
                <option value="EMAIL">Channel: Email</option>
                <option value="WHATSAPP">Channel: WhatsApp</option>
                <option value="TELEGRAM">Channel: Telegram</option>
                <option value="SMS">Channel: SMS</option>
                <option value="ALL">All Channels Default</option>
              </select>
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={dnaFormality} onChange={(e) => setDnaFormality(e.target.value as typeof dnaFormality)}>
                <option value="EXECUTIVE_FORMAL">Executive Formal</option>
                <option value="PROFESSIONAL">Professional</option>
                <option value="BALANCED">Balanced</option>
                <option value="FRIENDLY">Friendly</option>
                <option value="CASUAL">Casual</option>
              </select>
              <input className="px-3 py-1.5 text-xs tazko-input" placeholder="Greeting (e.g. Dear / Salam)" value={dnaGreeting} onChange={(e) => setDnaGreeting(e.target.value)} />
              <input className="px-3 py-1.5 text-xs tazko-input" placeholder="Closing (e.g. Best regards)" value={dnaClosing} onChange={(e) => setDnaClosing(e.target.value)} />
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={dnaLength} onChange={(e) => setDnaLength(e.target.value as typeof dnaLength)}>
                <option value="VERY_SHORT">Very Short</option>
                <option value="CONCISE">Concise</option>
                <option value="MODERATE">Moderate</option>
                <option value="DETAILED">Detailed</option>
              </select>
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={dnaEmoji} onChange={(e) => setDnaEmoji(e.target.value as typeof dnaEmoji)}>
                <option value="NONE">Emojis: None</option>
                <option value="MINIMAL">Emojis: Minimal</option>
                <option value="MODERATE">Emojis: Moderate</option>
              </select>
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">
              ✓ Approve & Save Communication DNA
            </button>

            {dnaProfiles.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                {dnaProfiles.map((p) => (
                  <div key={p.id} className="text-[11px] p-2 rounded-lg border flex justify-between items-center" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span>
                      <strong>{p.channel}</strong>: {p.formality} · &ldquo;{p.greetingStyle}&rdquo; / &ldquo;{p.closingStyle}&rdquo; · {p.messageLength}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">{p.status}</span>
                  </div>
                ))}
              </div>
            )}
          </form>

          <form onSubmit={handleSaveRecipient} className="tazko-card p-4 space-y-3">
            <h3 className="font-extrabold text-sm">🤝 Recipient Relationship Intelligence</h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Overrides channel defaults so Senior Management gets formal structure even on WhatsApp, while colleagues stay direct.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input required className="px-3 py-1.5 text-xs tazko-input" placeholder="Email or Phone/Handle" value={recEmail} onChange={(e) => setRecEmail(e.target.value)} />
              <input required className="px-3 py-1.5 text-xs tazko-input" placeholder="Display Name" value={recName} onChange={(e) => setRecName(e.target.value)} />
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={recCategory} onChange={(e) => setRecCategory(e.target.value)}>
                <option value="SENIOR_MANAGEMENT">Senior Management (VIP)</option>
                <option value="MANAGER">Manager</option>
                <option value="TEAM_MEMBER">Team Member</option>
                <option value="VIP_CUSTOMER">VIP Customer</option>
                <option value="CUSTOMER">Customer</option>
                <option value="SUPPLIER">Supplier</option>
                <option value="BUSINESS_PARTNER">Business Partner</option>
                <option value="SALES_LEAD">Sales Lead</option>
              </select>
              <select className="px-2.5 py-1.5 text-xs tazko-input" value={recFormality} onChange={(e) => setRecFormality(e.target.value)}>
                <option value="EXECUTIVE_FORMAL">Executive Formal</option>
                <option value="PROFESSIONAL">Professional</option>
                <option value="DIRECT_PROFESSIONAL">Direct Professional</option>
                <option value="FRIENDLY">Friendly</option>
              </select>
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">
              Save Recipient Profile
            </button>
            <div className="space-y-1.5 pt-2 border-t max-h-56 overflow-y-auto" style={{ borderColor: 'var(--border-subtle)' }}>
              {recipients.map((r) => (
                <div key={r.id} className="text-[11px] p-2 rounded-lg border flex justify-between items-center" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div>
                    <strong>{r.displayName}</strong> <span style={{ color: 'var(--text-muted)' }}>({r.emailOrHandle})</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                    {r.isVip ? '⭐ ' : ''}{r.category}
                  </span>
                </div>
              ))}
            </div>
          </form>
        </div>
      )}

      {/* TAB 5: PERSISTENT COMMUNICATION ACTION QUEUE */}
      {activeTab === 'queue' && (
        <div className="tazko-card p-4 space-y-3" data-testid="communication-action-queue">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm">⚡ Intelligent Communication Action Queue</h3>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Every AI-prepared email, WhatsApp, or batch reply requires explicit review & approval before sending.
            </span>
          </div>
          {actionQueue.length === 0 ? (
            <div className="p-6 text-center text-xs rounded-xl border border-dashed" style={{ color: 'var(--text-muted)', borderColor: 'var(--border-subtle)' }}>
              No prepared actions in queue. Ask the Voice Assistant to draft replies or run batch drafting!
            </div>
          ) : (
            <div className="space-y-2.5">
              {actionQueue.map((item) => (
                <div key={item.id} className="p-3 rounded-xl border space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold">
                      <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] mr-1.5">{item.channel}</span>
                      To: {item.recipientName} ({item.recipientAddress})
                      {item.subject && <span className="ml-2 text-indigo-700">· Subject: {item.subject}</span>}
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                      {item.status}{item.deliveryStatus ? ` (${item.deliveryStatus})` : ''}
                    </span>
                  </div>
                  <pre className="text-xs whitespace-pre-wrap font-sans p-2.5 rounded-lg bg-black/[0.03]">{item.bodyPlain}</pre>
                  {item.errorMessage && <div className="text-[11px] text-rose-600">{item.errorMessage}</div>}
                  {item.status !== 'SENT' && item.status !== 'CANCELLED' && (
                    <div className="flex gap-2 justify-end">
                      {item.status === 'PENDING_REVIEW' && (
                        <button type="button" onClick={() => handleActionOp(item.id, 'approve')} className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                          ✓ Approve
                        </button>
                      )}
                      {item.status === 'APPROVED' && (
                        <button type="button" onClick={() => handleActionOp(item.id, 'execute')} className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-bold">
                          📤 Send Now
                        </button>
                      )}
                      <button type="button" onClick={() => handleActionOp(item.id, 'cancel')} className="px-3 py-1 rounded-lg border text-xs font-semibold">
                        ✕ Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'calendar' && (
        <PersonalMailView
          workspace={workspace}
          activeTab="calendar"
          onOpenVoice={() => onOpenVoice?.()}
          embeddedInPro
        />
      )}

      {activeTab === 'vault' && (
        <PersonalMailView
          workspace={workspace}
          activeTab="dna"
          onOpenVoice={() => onOpenVoice?.()}
          embeddedInPro
        />
      )}
          </div>
        </div>
      )}

      {activeTab === 'executive' && (
        <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
          <PersonalMailView
            workspace={workspace}
            activeTab="inbox"
            onOpenVoice={() => onOpenVoice?.()}
            embeddedInPro
          />
        </div>
      )}
    </div>
  );
}
