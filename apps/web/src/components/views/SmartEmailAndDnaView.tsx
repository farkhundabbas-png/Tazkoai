'use client';

import { apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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

  const { data: threadsData } = useQuery({
    queryKey: ['email-threads', workspace.id, filterAccountId, filterFolder, filterPriority, searchQuery],
    queryFn: () => {
      const q = new URLSearchParams();
      if (filterAccountId) q.set('accountId', filterAccountId);
      if (filterFolder) q.set('folder', filterFolder);
      if (filterPriority) q.set('priority', filterPriority);
      if (searchQuery.trim()) q.set('search', searchQuery.trim());
      q.set('limit', '40');
      q.set('offset', '0');
      setExtraThreads([]);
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

  async function triggerProSync(accountId: string, mode: 'incremental' | 'backfill') {
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/email/accounts/${accountId}/sync`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { mode, range: proSyncRange, async: mode === 'backfill', resetCursor: mode === 'backfill' },
      });
      void qc.invalidateQueries({ queryKey: ['email-accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['email-threads', workspace.id] });
      showToast(mode === 'backfill' ? `Started ${proSyncRange} historical backfill.` : 'Checked for new emails.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Email sync failed');
    }
  }

  async function loadMoreProThreads() {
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
  }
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

  return (
    <div className="space-y-4" data-testid="smart-email-dna-view">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
            ✉️ Smart Email, Adaptive Composer & Personal Communication DNA
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Multiple private & shared email accounts · Thread intelligence · Channel-native AI · Recipient preferences · Safe Action Queue
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            (
              hideExecutiveTabs
                ? ([
                    ['inbox', `📬 Email Threads (${threads.length})`],
                    ['composer', '✍️ Compose & Reply'],
                    ['accounts', `🔐 Mailboxes (${accounts.length})`],
                    ['dna', `🧬 DNA (${dnaProfiles.length})`],
                    ['queue', `⚡ Action Queue (${actionQueue.filter((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED').length})`],
                  ] as const)
                : ([
                    ['inbox', `📬 Email Threads (${threads.length})`],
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
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                activeTab === id ? 'bg-indigo-600 text-white shadow' : 'border hover:bg-black/5'
              }`}
              style={activeTab === id ? undefined : { borderColor: 'var(--border-subtle)' }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: STRUCTURED EMAIL THREAD INBOX */}
      {activeTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 tazko-card p-3 space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                className="flex-1 min-w-[140px] px-3 py-1.5 text-xs tazko-input"
                placeholder="Search subjects, projects (e.g. INSOCTOR), senders..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <select
                className="px-2.5 py-1.5 text-xs tazko-input"
                value={filterAccountId}
                onChange={(e) => setFilterAccountId(e.target.value)}
              >
                <option value="">All Accessible Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.isPrivate ? 'Private' : 'Shared'})
                  </option>
                ))}
              </select>
              <select
                className="px-2.5 py-1.5 text-xs tazko-input"
                value={filterFolder}
                onChange={(e) => setFilterFolder(e.target.value)}
              >
                <option value="INBOX">Inbox ({folderCounts.inbox ?? 0})</option>
                <option value="SENT">Sent ({folderCounts.sent ?? 0})</option>
                <option value="DRAFTS">Drafts ({folderCounts.drafts ?? 0})</option>
                <option value="ARCHIVE">Archive ({folderCounts.archive ?? 0})</option>
                <option value="SPAM">Spam ({folderCounts.spam ?? 0})</option>
                <option value="TRASH">Trash ({folderCounts.trash ?? 0})</option>
                <option value="ALL">All Mail ({folderCounts.all ?? 0})</option>
              </select>
              <select
                className="px-2.5 py-1.5 text-xs tazko-input"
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

            {activeSyncAccount && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl border text-[11px]" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}>
                <div className="flex items-center gap-1.5">
                  <select
                    value={proSyncRange}
                    onChange={(e) => setProSyncRange(e.target.value)}
                    className="px-2 py-1 rounded-lg text-[11px] tazko-input"
                  >
                    <option value="7d">7 days</option>
                    <option value="30d">30 days</option>
                    <option value="90d">90 days</option>
                    <option value="1y">1 year</option>
                    <option value="all">All emails</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void triggerProSync(activeSyncAccount.id, 'backfill')}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold"
                  >
                    Backfill
                  </button>
                  <button
                    type="button"
                    onClick={() => void triggerProSync(activeSyncAccount.id, 'incremental')}
                    className="px-2 py-1 rounded-lg border font-semibold"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    ↻ Refresh
                  </button>
                </div>
                <span style={{ color: 'var(--text-muted)' }}>
                  {activeSyncAccount.backfillStatus === 'SYNCING'
                    ? `Syncing ${activeSyncAccount.backfillSyncedCount ?? 0}…`
                    : `${activeSyncAccount.messageCount ?? 0} msgs synced`}
                </span>
              </div>
            )}

            {threads.length === 0 ? (
              <div className="p-6 text-center text-xs rounded-xl border border-dashed" style={{ color: 'var(--text-muted)', borderColor: 'var(--border-subtle)' }}>
                No email threads yet. Add a Gmail, Outlook/M365, or Custom TLS IMAP/SMTP account in the <strong>Accounts</strong> tab.
              </div>
            ) : (
              <div className="space-y-2 max-h-[540px] overflow-y-auto">
                {threads.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedThreadId(t.id)}
                    className={`w-full text-left p-3 rounded-xl border transition ${
                      selectedThreadId === t.id ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30' : 'hover:bg-black/5'
                    }`}
                    style={selectedThreadId === t.id ? undefined : { borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                        {t.account.provider} · {t.account.displayName}
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${PRIORITY_COLORS[t.priority] ?? PRIORITY_COLORS.ROUTINE}`}>
                        {t.priority}
                      </span>
                    </div>
                    <div className="font-bold text-xs truncate">{t.subject}</div>
                    <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      {t.latestMessage?.fromName || t.latestMessage?.fromEmail || 'Sender'} — {t.snippet}
                    </div>
                    {t.priorityReason && (
                      <div className="text-[10px] mt-1 text-indigo-700 dark:text-indigo-300">
                        💡 {t.priorityReason}
                      </div>
                    )}
                  </button>
                ))}
                {hasMoreThreads && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadMoreProThreads()}
                    className="w-full py-2 rounded-xl border text-xs font-bold hover:border-indigo-400"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {loadingMore ? 'Loading...' : `Load more (${threads.length} of ${totalThreads})`}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Thread Reader */}
          <div className="lg:col-span-7 tazko-card p-4 space-y-3">
            {!selectedThread ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center p-6">
                <div className="text-3xl mb-2">📧</div>
                <div className="font-bold text-sm">Select an email thread to view structured headers & thread intelligence</div>
                <p className="text-xs mt-1 max-w-md" style={{ color: 'var(--text-muted)' }}>
                  TAZKO displays emails with proper To/CC headers, sanitized HTML with remote tracker blocking, quoted-reply separation, and attachment AI summaries.
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div>
                    <h3 className="font-extrabold text-sm">{selectedThread.subject}</h3>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Mailbox: <strong>{selectedThread.account.displayName}</strong> ({selectedThread.account.emailAddress}) ·{' '}
                      <span className="font-semibold text-indigo-600">{selectedThread.priority}</span>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowHtml((v) => !v)}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {showHtml ? 'Plain Text' : 'Sanitized HTML'}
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
                      className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                    >
                      ↩️ AI Reply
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
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
                    >
                      ↪️ Forward
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateThreadFlags(selectedThread.id, { isRead: false })}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
                    >
                      📩 Unread
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateThreadFlags(selectedThread.id, { isArchived: true })}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
                    >
                      📦 Archive
                    </button>
                  </div>
                </div>

                {/* Contextual Security Alert Banner inside Thread View */}
                {selectedThreadAlerts.length > 0 && (
                  <div
                    data-testid="contextual-thread-security-alert"
                    className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950 text-xs space-y-1"
                  >
                    <div className="font-extrabold">🚨 Contextual Email Security Warning</div>
                    {selectedThreadAlerts.map((a, idx) => (
                      <div key={idx}>
                        <strong>{a.alertType.replace(/_/g, ' ')}:</strong> {a.explanation}
                      </div>
                    ))}
                  </div>
                )}

                {/* Thread Intelligence Summary */}
                <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 text-xs space-y-1">
                  <div className="font-bold text-indigo-800 dark:text-indigo-200">🧠 Email Thread Intelligence</div>
                  {selectedThread.intelligence.latestRequest && (
                    <div><strong>Latest Request:</strong> {selectedThread.intelligence.latestRequest}</div>
                  )}
                  {selectedThread.intelligence.deadlines?.length > 0 && (
                    <div className="text-rose-700 font-semibold">⏰ Deadlines: {selectedThread.intelligence.deadlines.join(' · ')}</div>
                  )}
                </div>

                {/* Messages */}
                <div className="space-y-3 max-h-[380px] overflow-y-auto">
                  {selectedThread.messages.map((m) => (
                    <div key={m.id} className="p-3 rounded-xl border space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex flex-wrap justify-between gap-2 text-[11px]">
                        <div>
                          <strong>{m.fromName || m.fromEmail}</strong>{' '}
                          <span style={{ color: 'var(--text-muted)' }}>&lt;{m.fromEmail}&gt;</span>
                        </div>
                        <span style={{ color: 'var(--text-muted)' }}>{new Date(m.receivedAt).toLocaleString()}</span>
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        To: {(m.toRecipients ?? []).join(', ')}{m.ccRecipients?.length ? ` · CC: ${m.ccRecipients.join(', ')}` : ''}
                      </div>
                      {showHtml && m.bodyHtmlSanitized ? (
                        <iframe
                          title={`Sanitized email message ${m.id}`}
                          sandbox=""
                          referrerPolicy="no-referrer"
                          srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.5;margin:8px;color:#111827;word-break:break-word;}</style></head><body>${m.bodyHtmlSanitized}</body></html>`}
                          className="w-full min-h-[160px] rounded border bg-white"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                      ) : (
                        <pre className="text-xs whitespace-pre-wrap font-sans leading-relaxed">{m.latestVisibleText}</pre>
                      )}
                      {m.hasQuotedContent && (
                        <div className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 inline-block">
                          Quoted historical thread hidden from new-request extraction
                        </div>
                      )}
                      {m.attachments.length > 0 && (
                        <div className="pt-2 border-t flex flex-wrap gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                          {m.attachments.map((att) => (
                            <div key={att.id} className="text-[11px] px-2.5 py-1.5 rounded-lg border flex items-center gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                              <span>📎 {att.filename}</span>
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
                                className="text-indigo-600 font-bold hover:underline"
                              >
                                ✨ Summarize
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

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

      {activeTab === 'executive' && (
        <PersonalMailView
          workspace={workspace}
          activeTab="inbox"
          onOpenVoice={() => onOpenVoice?.()}
          embeddedInPro
        />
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
  );
}
