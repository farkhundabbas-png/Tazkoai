'use client';

export type PersonalMailTab = 'talk' | 'inbox' | 'calendar' | 'dna';

export interface MailEmailAccount {
  id: string;
  provider: string;
  displayName: string;
  emailAddress: string | null;
  ownershipScope: 'PRIVATE_USER' | 'WORKSPACE_SHARED';
  isPrivate: boolean;
  status: string;
  syncStatus?: string;
  syncRange?: string;
  backfillStatus?: string;
  backfillSyncedCount?: number;
  backfillTotalEst?: number | null;
  lastFullRangeSynced?: string | null;
  threadCount?: number;
  messageCount?: number;
  canSend?: boolean;
  aiProcessingAllowed?: boolean;
  defaultLanguage?: string;
  defaultTone?: string;
  lastSyncedAt?: string | null;
  lastError?: string | null;
  signature?: {
    name: string | null;
    title: string | null;
    company: string | null;
    contact: string | null;
    website: string | null;
    text: string | null;
    preview: string;
  };
}

export interface MailThreadRow {
  id: string;
  accountId: string;
  account?: { id: string; provider: string; displayName: string; emailAddress: string | null; ownershipScope: string };
  subject: string;
  snippet: string | null;
  unreadCount: number;
  messageCount: number;
  priority: string;
  priorityReason: string | null;
  needsReply: boolean;
  folder?: string;
  hasSent?: boolean;
  hasDraft?: boolean;
  isSpam?: boolean;
  isTrash?: boolean;
  isArchived?: boolean;
  projectTag?: string | null;
  incrementalSummary?: string | null;
  openQuestions?: string[];
  deadlines?: string[];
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

export interface MailCalendarAccount {
  id: string;
  provider: string;
  displayName: string;
  emailAddress: string | null;
  ownershipScope: string;
  isPrivate: boolean;
  status: string;
  timezone: string;
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

export interface MailCalendarEvent {
  id: string;
  title: string;
  description?: string | null;
  startAt: string;
  endAt: string;
  timezone: string;
  location: string | null;
  meetingLink: string | null;
  status?: string;
  organizerEmail?: string | null;
  attendees: Array<{ email?: string; name?: string }>;
  calendarName: string;
  provider: string;
  calendarStatus?: string;
}

export interface MailMeetingProposal {
  id: string;
  title: string;
  proposedStartAt: string;
  proposedEndAt: string;
  timezone: string;
  status: string;
  version: number;
  location?: string | null;
  attendeesJson?: Array<{ email?: string; name?: string }>;
}

export interface MailWaitingOnItem {
  threadId: string;
  subject: string;
  recipientEmail: string;
  hoursWaiting: number;
  isOverdue: boolean;
  suggestedFollowUp: string;
}

export interface MailSecurityAlert {
  threadId: string;
  messageId?: string;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  alertType: string;
  severity: string;
  explanation: string;
  evidenceQuote?: string;
}

export interface MailVaultItem {
  id: string;
  category: string;
  title: string;
  vendor: string | null;
  referenceCode: string | null;
  amount: string | null;
  currency: string | null;
  dueDate?: string | null;
  eventDate?: string | null;
  status: string;
  evidenceQuote?: string | null;
}

export interface MailActionQueueItem {
  id: string;
  channel: string;
  recipientName: string;
  recipientAddress: string;
  subject: string | null;
  bodyPlain: string;
  status: string;
  version?: number;
  scheduledFor?: string | null;
  deliveryStatus: string | null;
  errorMessage: string | null;
  missingInfoWarningsJson?: string[];
  createdAt: string;
}

export function getTimeGreeting(name?: string | null): string {
  const hour = new Date().getHours();
  const first = (name || 'there').trim().split(/\s+/)[0] || 'there';
  if (hour < 12) return `Good morning, ${first}`;
  if (hour < 17) return `Good afternoon, ${first}`;
  return `Good evening, ${first}`;
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.round((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Converts raw HTTP / JSON provider error strings into clear, calm, actionable messages.
 */
export function formatFriendlyMailError(input?: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof Error
        ? input.message
        : input && typeof input === 'object' && 'message' in input && typeof (input as { message?: unknown }).message === 'string'
          ? (input as { message: string }).message
          : null;
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.includes('"Resource not found"') || trimmed.includes('404')) {
    if (trimmed.toLowerCase().includes('tts') || trimmed.includes('Resource not found')) {
      return 'Offline spoken audio requires a configured TTS deployment on your AI provider. Your live voice assistant remains active — configure TTS under My DNA → Advanced AI Settings.';
    }
  }
  if (trimmed.includes('GOOGLE_CLIENT_ID') || trimmed.includes('MICROSOFT_CLIENT_ID')) {
    return 'External OAuth credentials are not yet configured on this server. Add your OAuth client credentials or use IMAP/SMTP or a local test calendar.';
  }
  if (trimmed.length > 260) return `${trimmed.slice(0, 255)}…`;
  return trimmed;
}
