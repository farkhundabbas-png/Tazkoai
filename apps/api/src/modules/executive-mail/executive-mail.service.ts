import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, prisma } from '@tazko/database';
import { validateSafeExternalUrlWithDns } from '@tazko/security';
import { roundMoney } from '@tazko/shared';
import crypto from 'node:crypto';

export interface OutboundGuardrailWarning {
  code:
    | 'FORGOTTEN_ATTACHMENT'
    | 'REPLY_ALL_BLAST'
    | 'RECIPIENT_MISMATCH_RISK'
    | 'SENSITIVE_CONTENT_RISK'
    | 'TONE_RISK';
  severity: 'WARN' | 'HIGH';
  title: string;
  detail: string;
}

type UnsubscribeFetchFn = typeof globalThis.fetch;
let unsubscribeHttpFetch: UnsubscribeFetchFn = (...args) => globalThis.fetch(...args);

export function setUnsubscribeHttpFetchForTests(fn: UnsubscribeFetchFn | null) {
  unsubscribeHttpFetch = fn ?? ((...args) => globalThis.fetch(...args));
}

export function hasBlockingHighGuardrails(warnings: OutboundGuardrailWarning[]): boolean {
  return warnings.some((w) => w.severity === 'HIGH');
}

/**
 * Cryptographic binding hash for explicit scheduled-send approval integrity.
 * Binds workspace, owner, sending account, channel, recipient, subject, exact body,
 * draft version, scheduled timestamp, and expiry so ANY tamper invalidates dispatch.
 */
export function computeScheduledApprovalBinding(params: {
  workspaceId: string;
  userId: string;
  accountId: string | null;
  channel: string;
  recipientAddress: string;
  subject: string | null;
  bodyPlain: string;
  version: number;
  scheduledForIso: string;
  expiresAtIso: string;
}): string {
  const canonical = JSON.stringify({
    w: params.workspaceId,
    u: params.userId,
    a: params.accountId ?? '',
    c: params.channel.toUpperCase(),
    r: params.recipientAddress.trim().toLowerCase(),
    s: (params.subject ?? '').trim(),
    b: params.bodyPlain,
    v: params.version,
    t: params.scheduledForIso,
    e: params.expiresAtIso,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Generates a compact, valid 8kHz mono PCM WAV chime audio buffer (base64) for deterministic
 * offline playback when no external TTS provider key is configured on the workspace.
 * Explicitly labeled `SYNTHETIC_LOCAL_WAV` (never mislabeled as external `PROVIDER_TTS`).
 */
export function buildLocalOfflineChimeWavBase64(): { base64: string; mimeType: string; durationSec: number } {
  const sampleRate = 8000;
  const durationSec = 1;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const freq = t < 0.4 ? 523.25 : 659.25;
    const env = Math.sin((Math.PI * i) / numSamples);
    const val = Math.round(Math.sin(2 * Math.PI * freq * t) * 7000 * env);
    buf.writeInt16LE(val, 44 + i * 2);
  }
  return { base64: buf.toString('base64'), mimeType: 'audio/wav', durationSec };
}

/**
 * Parses RFC 2369 / RFC 8058 `List-Unsubscribe` and `List-Unsubscribe-Post` headers.
 */
export function parseListUnsubscribeHeaders(
  listUnsubscribe?: string | null,
  listUnsubscribePost?: string | null,
): { httpsUrl: string | null; mailto: string | null; oneClickSupported: boolean } {
  const raw = (listUnsubscribe ?? '').trim();
  if (!raw) return { httpsUrl: null, mailto: null, oneClickSupported: false };
  const matches = Array.from(raw.matchAll(/<([^>]+)>/g)).map((m) => m[1]!.trim());
  const candidates = matches.length > 0 ? matches : raw.split(',').map((s) => s.trim());
  const httpsUrl = candidates.find((c) => /^https:\/\//i.test(c)) ?? null;
  const mailto = candidates.find((c) => /^mailto:/i.test(c)) ?? null;
  const oneClickSupported = Boolean(
    httpsUrl && /list-unsubscribe\s*=\s*one-click/i.test(listUnsubscribePost ?? ''),
  );
  return { httpsUrl, mailto, oneClickSupported };
}

export interface InboundSecurityAlert {
  threadId: string;
  messageId: string;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  alertType: 'SENDER_IMPERSONATION_RISK' | 'SUSPICIOUS_BANK_CHANGE_RISK';
  severity: 'HIGH' | 'CRITICAL';
  explanation: string;
  evidenceQuote: string;
}

/**
 * Pure deterministic outbound email pre-send safeguard analyzer:
 * 1. Forgotten attachment detection (English + Roman Urdu)
 * 2. Reply-All / wide external recipient blast warning
 * 3. Tone guard (shouting / harsh / hostile phrasing)
 */
export function evaluateOutboundEmailGuardrails(params: {
  mode?: 'NEW' | 'REPLY' | 'REPLY_ALL' | 'FORWARD' | 'DRAFT';
  subject?: string;
  bodyPlain: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  attachmentCount?: number;
}): OutboundGuardrailWarning[] {
  const warnings: OutboundGuardrailWarning[] = [];
  const body = params.bodyPlain || '';
  const lower = `${params.subject ?? ''} ${body}`.toLowerCase();
  const attachments = params.attachmentCount ?? 0;

  // 1. Forgotten Attachment Guard
  const mentionsAttachment =
    /\b(attached|attachment|attachments|enclosed|see\s+attached|find\s+attached|attached\s+file|attached\s+pdf|attached\s+invoice|saath\s+laga\s+di|file\s+attach|pdf\s+attach)\b/i.test(
      lower,
    );
  if (mentionsAttachment && attachments === 0) {
    warnings.push({
      code: 'FORGOTTEN_ATTACHMENT',
      severity: 'HIGH',
      title: 'Possible Forgotten Attachment',
      detail: 'Your email mentions an attachment, but 0 files are currently attached.',
    });
  }

  // 2. Reply-All / Wide Audience Blast Guard
  const allRecipients = [...(params.to ?? []), ...(params.cc ?? []), ...(params.bcc ?? [])]
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const domains = new Set(allRecipients.map((e) => e.split('@')[1] ?? '').filter(Boolean));
  if (params.mode === 'REPLY_ALL' || allRecipients.length >= 4 || (domains.size >= 3 && allRecipients.length >= 3)) {
    warnings.push({
      code: 'REPLY_ALL_BLAST',
      severity: allRecipients.length >= 5 ? 'HIGH' : 'WARN',
      title: `Wide Recipient List (${allRecipients.length} recipients across ${domains.size} domain${domains.size === 1 ? '' : 's'})`,
      detail: 'Double-check Reply-All / CC recipients before sending sensitive or internal information.',
    });
  }

  // 3. Recipient Validation & External Domain Mismatch Guard
  const invalidRecipients = allRecipients.filter((r) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r));
  if (invalidRecipients.length > 0) {
    warnings.push({
      code: 'RECIPIENT_MISMATCH_RISK',
      severity: 'HIGH',
      title: 'Malformed Recipient Address',
      detail: `Recipient address appears invalid: ${invalidRecipients.slice(0, 3).join(', ')}`,
    });
  } else if (domains.size >= 2 && /\b(internal\s+only|confidential|do\s+not\s+forward|strictly\s+private)\b/i.test(lower)) {
    warnings.push({
      code: 'RECIPIENT_MISMATCH_RISK',
      severity: 'HIGH',
      title: 'External Recipient on Confidential/Internal Email',
      detail: `Email contains confidential/internal markers but is addressed across ${domains.size} distinct domains.`,
    });
  }

  // 4. Sensitive Content / Credential / Financial Exposure Guard
  const hasSecretLeak =
    /\b(AIzaSy[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{20,})\b/.test(body) ||
    /\b(password|passcode|otp\s+code|pin\s+code|cvv|secret\s+key)\s*[:=]\s*\S{4,}/i.test(body) ||
    /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/.test(body) ||
    /\b\d{5}-\d{7}-\d\b/.test(body);
  if (hasSecretLeak) {
    warnings.push({
      code: 'SENSITIVE_CONTENT_RISK',
      severity: 'HIGH',
      title: 'Sensitive Credential / Identity Data Detected',
      detail: 'Draft appears to contain an API key, password, card number, or CNIC/ID number. Confirm before sending externally.',
    });
  }

  // 5. Tone Guard (aggressive wording or excessive ALL CAPS shouting)
  const aggressivePattern =
    /\b(ridiculous|unacceptable|incompetent|stupid|idiot|useless|pathetic|sue\s+you|worst\s+service|shut\s+up|nonsense|garbage|pagal|bewaqoof|bakwas|ghatiya)\b/i;
  const capsWords = body.match(/\b[A-Z]{5,}\b/g) ?? [];
  const nonAcronymCaps = capsWords.filter((w) => !['URGENT', 'ASAP', 'HTTPS', 'INVOICE', 'IBAN', 'SWIFT', 'TAZKO'].includes(w));
  if (aggressivePattern.test(lower) || nonAcronymCaps.length >= 3) {
    warnings.push({
      code: 'TONE_RISK',
      severity: 'WARN',
      title: 'Tone Guard Warning',
      detail: 'Draft contains potentially harsh phrasing or ALL-CAPS emphasis. Consider softening before sending.',
    });
  }

  return warnings;
}

/**
 * Pure deterministic 3-Line Executive Thread Summary builder (Action / Decisions / Open Questions).
 */
export function buildThreeLineSummaryFromMessages(
  subject: string,
  messages: Array<{ direction: string; fromName?: string | null; fromEmail: string; latestVisibleText: string }>,
): {
  actionNeeded: string;
  keyDecisions: string[];
  openQuestions: string[];
} {
  const latest = messages[messages.length - 1];
  const allSentences = messages
    .flatMap((m) =>
      (m.latestVisibleText || '')
        .split(/(?<=[.?!\n])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 8),
    );

  const openQuestions = allSentences
    .filter((s) => s.includes('?') || /\b(please confirm|let us know|can you|could you|when will|kya|kab|bata dein)\b/i.test(s))
    .slice(-3);

  const keyDecisions = allSentences
    .filter((s) =>
      /\b(approved|agreed|confirmed|finalized|signed|decided|accepted|settled|tay\s+ho\s+gaya|manzoor|confirm\s+kar\s+diya)\b/i.test(
        s,
      ),
    )
    .slice(-3);

  const actionCandidate = allSentences
    .filter((s) =>
      /\b(please|kindly|need|required|send|share|review|approve|pay|schedule|deadline|by\s+\w+|bhej\s+dein|kar\s+dein)\b/i.test(
        s,
      ),
    )
    .slice(-1)[0];

  const actionNeeded = latest?.direction === 'INBOUND'
    ? actionCandidate ?? `Reply to ${latest.fromName || latest.fromEmail} regarding "${subject}".`
    : 'Awaiting external response (last message was sent by you).';

  return {
    actionNeeded: actionNeeded.slice(0, 240),
    keyDecisions: keyDecisions.map((d) => d.slice(0, 200)),
    openQuestions: openQuestions.map((q) => q.slice(0, 200)),
  };
}

@Injectable()
export class ExecutiveMailService {
  /**
   * STRICT PRIVACY BOUNDARY:
   * Personal mailboxes (PRIVATE_USER) are accessible ONLY by ownerUserId across ALL APIs, voice tools,
   * attachment X-Ray, vault extraction, relationship memory, and offline briefing caches!
   */
  async getAccessibleEmailAccountIds(workspaceId: string, userId: string, role?: string): Promise<string[]> {
    const accounts = await prisma.communicationAccount.findMany({
      where: { workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
      select: { id: true, ownershipScope: true, ownerUserId: true, allowedUserIdsJson: true },
    });
    return accounts
      .filter((a) => {
        if (a.ownershipScope === 'PRIVATE_USER') return a.ownerUserId === userId;
        if (a.ownerUserId === userId) return true;
        if (role === 'OWNER' || role === 'ADMIN') return true;
        const allowed = Array.isArray(a.allowedUserIdsJson) ? a.allowedUserIdsJson.map(String) : [];
        return allowed.length === 0 || allowed.includes(userId);
      })
      .map((a) => a.id);
  }

  // ============================================================================
  // 1. Three-Line Thread Summary (Action / Decisions / Open Questions)
  // ============================================================================
  async getThreeLineThreadSummary(workspaceId: string, userId: string, role: string | undefined, threadId: string) {
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);
    const thread = await prisma.emailThread.findFirst({
      where: { id: threadId, workspaceId, accountId: { in: accountIds } },
      include: {
        messages: { orderBy: { receivedAt: 'asc' }, take: 20 },
        account: { select: { displayName: true, emailAddress: true, ownershipScope: true } },
      },
    });
    if (!thread) throw new NotFoundException('Email thread not found or not authorized for this user');

    const threeLine = buildThreeLineSummaryFromMessages(thread.subject, thread.messages);
    return {
      threadId: thread.id,
      subject: thread.subject,
      account: thread.account,
      priority: thread.priority,
      needsReply: thread.needsReply,
      threeLineSummary: threeLine,
      messageCount: thread.messages.length,
    };
  }

  // ============================================================================
  // 2. Waiting-On Automatic Follow-Up Radar
  // ============================================================================
  async getWaitingOnRadar(workspaceId: string, userId: string, role: string | undefined, slaHours = 24) {
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);
    if (accountIds.length === 0) {
      return { slaHours, itemsCount: 0, overdueCount: 0, items: [] };
    }

    const threads = await prisma.emailThread.findMany({
      where: { workspaceId, accountId: { in: accountIds }, isArchived: false },
      include: {
        account: { select: { id: true, displayName: true, emailAddress: true } },
        messages: { orderBy: { receivedAt: 'desc' }, take: 2 },
      },
      orderBy: { lastMessageAt: 'asc' },
      take: 50,
    });

    const now = Date.now();
    const items = threads
      .filter((t) => t.messages[0]?.direction === 'OUTBOUND')
      .map((t) => {
        const lastOut = t.messages[0]!;
        const toList = Array.isArray(lastOut.toRecipientsJson) ? (lastOut.toRecipientsJson as string[]) : [];
        const recipient = toList[0] ?? 'recipient';
        const hoursWaiting = Math.max(0, Math.round((now - lastOut.receivedAt.getTime()) / (1000 * 60 * 60)));
        const isOverdue = hoursWaiting >= slaHours;
        return {
          threadId: t.id,
          accountId: t.accountId,
          accountLabel: t.account.displayName,
          subject: t.subject,
          recipientEmail: recipient,
          lastSentAt: lastOut.receivedAt.toISOString(),
          hoursWaiting,
          isOverdue,
          lastOutboundPreview: lastOut.latestVisibleText.slice(0, 160),
          suggestedFollowUp: `Hi, following up politely on "${t.subject}". Please let me know when you have a quick update.`,
        };
      })
      .sort((a, b) => b.hoursWaiting - a.hoursWaiting);

    return {
      slaHours,
      itemsCount: items.length,
      overdueCount: items.filter((i) => i.isOverdue).length,
      items: items.slice(0, 20),
    };
  }

  // ============================================================================
  // 3. Attachment & Contract X-Ray (Grounded Document Q&A with Exact Citations)
  // ============================================================================
  async listAuthorizedAttachments(workspaceId: string, userId: string, role?: string, threadId?: string) {
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);
    if (accountIds.length === 0) return { attachments: [] };

    const rows = await prisma.emailAttachment.findMany({
      where: {
        workspaceId,
        accountId: { in: accountIds },
        ...(threadId ? { message: { threadId } } : {}),
      },
      include: {
        message: { select: { id: true, threadId: true, subject: true, fromEmail: true, receivedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    return {
      attachments: rows.map((a) => ({
        id: a.id,
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        quarantineStatus: a.quarantineStatus,
        hasExtractedText: Boolean(a.extractedText && a.extractedText.trim().length > 0),
        summary: a.summary,
        threadId: a.message.threadId,
        subject: a.message.subject,
        fromEmail: a.message.fromEmail,
        receivedAt: a.message.receivedAt,
      })),
    };
  }

  async analyzeAndAskAttachment(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    attachmentId: string;
    question?: string;
  }) {
    const accountIds = await this.getAccessibleEmailAccountIds(params.workspaceId, params.userId, params.role);
    const att = await prisma.emailAttachment.findFirst({
      where: { id: params.attachmentId, workspaceId: params.workspaceId, accountId: { in: accountIds } },
      include: { message: { select: { id: true, threadId: true, subject: true, fromEmail: true } } },
    });
    if (!att) throw new NotFoundException('Attachment not found or not authorized for this user');
    if (att.quarantineStatus === 'QUARANTINED') {
      throw new ForbiddenException('Attachment is quarantined and blocked from automated inspection');
    }

    const text = (att.extractedText ?? '').trim();
    if (!text) {
      return {
        attachmentId: att.id,
        filename: att.filename,
        grounded: false,
        answer: 'No extracted text is available for this attachment yet.',
        keyHighlights: [],
        citations: [],
      };
    }

    const paragraphs = text
      .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9])/)
      .map((p, idx) => ({ index: idx + 1, text: p.trim() }))
      .filter((p) => p.text.length >= 10);

    // Extract deterministic contract / invoice highlights (amounts, dates, renewal, termination, penalty)
    const keyHighlights: Array<{ tag: string; quote: string; paragraphIndex: number }> = [];
    for (const p of paragraphs) {
      if (/\b(auto[\s-]*renew|renewal|notice\s+period|terminat|cancel\s+within|lock[\s-]*in)\b/i.test(p.text)) {
        keyHighlights.push({ tag: 'RENEWAL_OR_TERMINATION', quote: p.text.slice(0, 220), paragraphIndex: p.index });
      } else if (/\b(penalty|late\s+fee|indemnif|liability|non[\s-]*compete|confidential)\b/i.test(p.text)) {
        keyHighlights.push({ tag: 'RISK_CLAUSE', quote: p.text.slice(0, 220), paragraphIndex: p.index });
      } else if (/\b(PKR|USD|EUR|GBP|AED|\$|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?/i.test(p.text)) {
        keyHighlights.push({ tag: 'FINANCIAL_TERM', quote: p.text.slice(0, 220), paragraphIndex: p.index });
      }
    }

    const question = (params.question ?? '').trim();
    let matchedParagraphs = paragraphs.slice(0, 3);
    if (question) {
      const stopWords = new Set(['what', 'does', 'this', 'that', 'with', 'from', 'have', 'about', 'there', 'kya', 'hai', 'mein', 'ka', 'ki', 'ke']);
      const tokens = question
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3 && !stopWords.has(t));
      const scored = paragraphs
        .map((p) => {
          const hay = p.text.toLowerCase();
          const score = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
          return { ...p, score };
        })
        .filter((p) => p.score > 0)
        .sort((a, b) => b.score - a.score);
      matchedParagraphs = scored.slice(0, 3);
    }

    const citations = matchedParagraphs.map((p) => ({
      sourceFilename: att.filename,
      paragraphIndex: p.index,
      quote: p.text.slice(0, 280),
    }));

    const answer =
      question && matchedParagraphs.length === 0
        ? `I checked "${att.filename}" and did not find a clause mentioning "${question}".`
        : matchedParagraphs.length > 0
          ? `Based on "${att.filename}" (Paragraph ${matchedParagraphs[0]!.index}): ${matchedParagraphs.map((p) => p.text).join(' ')}`.slice(0, 600)
          : `Summary of "${att.filename}": ${text.slice(0, 360)}`;

    return {
      attachmentId: att.id,
      filename: att.filename,
      threadId: att.message.threadId,
      subject: att.message.subject,
      grounded: matchedParagraphs.length > 0,
      answer,
      keyHighlights: keyHighlights.slice(0, 6),
      citations,
    };
  }

  // ============================================================================
  // 4. Security Guardrails: Sender Impersonation & Suspicious Bank-Change Detection
  // ============================================================================
  async scanInboundSecurityAlerts(workspaceId: string, userId: string, role?: string): Promise<{ alerts: InboundSecurityAlert[] }> {
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);
    if (accountIds.length === 0) return { alerts: [] };

    const [messages, vips] = await Promise.all([
      prisma.emailMessage.findMany({
        where: { workspaceId, accountId: { in: accountIds }, direction: 'INBOUND' },
        orderBy: { receivedAt: 'desc' },
        take: 40,
      }),
      prisma.recipientProfile.findMany({
        where: { workspaceId, OR: [{ isVip: true }, { category: { in: ['MANAGEMENT', 'CLIENT', 'VENDOR'] } }] },
        select: { displayName: true, emailOrHandle: true, category: true, isVip: true },
      }),
    ]);

    const alerts: InboundSecurityAlert[] = [];
    const freeEmailDomains = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'proton.me', 'mail.com']);

    for (const m of messages) {
      const fromLower = m.fromEmail.toLowerCase();
      const fromDomain = fromLower.split('@')[1] ?? '';
      const fromNameLower = (m.fromName ?? '').toLowerCase().trim();
      const combined = `${m.subject} ${m.latestVisibleText}`;

      // A. Sender Impersonation / Display-Name Spoofing Check against known VIPs/contacts
      for (const vip of vips) {
        const vipEmail = vip.emailOrHandle.toLowerCase();
        const vipDomain = vipEmail.split('@')[1] ?? '';
        const vipName = vip.displayName.toLowerCase().trim();
        if (
          vipName.length >= 4 &&
          fromNameLower.includes(vipName) &&
          vipEmail.includes('@') &&
          fromLower !== vipEmail &&
          fromDomain !== vipDomain
        ) {
          alerts.push({
            threadId: m.threadId,
            messageId: m.id,
            fromEmail: m.fromEmail,
            fromName: m.fromName,
            subject: m.subject,
            alertType: 'SENDER_IMPERSONATION_RISK',
            severity: 'CRITICAL',
            explanation: `Display name "${m.fromName}" matches known ${vip.isVip ? 'VIP' : 'contact'} (${vipEmail}), but arrived from a different domain (${fromDomain}${freeEmailDomains.has(fromDomain) ? ' — free webmail' : ''}). Verify via a second channel before replying or acting.`,
            evidenceQuote: `From: ${m.fromName} <${m.fromEmail}>`,
          });
          break;
        }
      }

      // B. Suspicious Bank / IBAN / Wire Transfer Change Detection
      const bankChangePattern =
        /\b(new\s+bank\s+account|updated\s+bank\s+details|changed\s+our\s+bank|new\s+iban|updated\s+iban|wire\s+to\s+this\s+new\s+account|beneficiary\s+changed|pay\s+to\s+new\s+account|account\s+number\s+has\s+changed|naye\s+account\s+mein\s+bhej)\b/i;
      if (bankChangePattern.test(combined)) {
        const match = combined.match(bankChangePattern);
        alerts.push({
          threadId: m.threadId,
          messageId: m.id,
          fromEmail: m.fromEmail,
          fromName: m.fromName,
          subject: m.subject,
          alertType: 'SUSPICIOUS_BANK_CHANGE_RISK',
          severity: 'CRITICAL',
          explanation:
            'This email requests changing bank/IBAN/payment details. NEVER wire funds or update supplier bank details based solely on email — confirm via verified phone call.',
          evidenceQuote: (match?.[0] ?? m.subject).slice(0, 180),
        });
      }
    }

    return { alerts: alerts.slice(0, 20) };
  }

  // ============================================================================
  // 5. First-Time Sender Gatekeeper & Secure Unsubscribe / Noise Filter
  // ============================================================================
  async getSenderScreenerQueue(workspaceId: string, userId: string, role?: string) {
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);
    if (accountIds.length === 0) return { firstTimeSenders: [], noiseNewsletters: [], rules: [] };

    const [inboundMsgs, outboundMsgs, rules] = await Promise.all([
      prisma.emailMessage.findMany({
        where: { workspaceId, accountId: { in: accountIds }, direction: 'INBOUND' },
        orderBy: { receivedAt: 'desc' },
        take: 60,
      }),
      prisma.emailMessage.findMany({
        where: { workspaceId, accountId: { in: accountIds }, direction: 'OUTBOUND' },
        select: { toRecipientsJson: true },
        take: 100,
      }),
      prisma.senderGatekeeperRule.findMany({
        where: { workspaceId, ownerUserId: userId },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    const repliedRecipients = new Set<string>();
    for (const o of outboundMsgs) {
      if (Array.isArray(o.toRecipientsJson)) {
        for (const r of o.toRecipientsJson) repliedRecipients.add(String(r).toLowerCase());
      }
    }
    const ruleMap = new Map(rules.map((r) => [r.senderEmail.toLowerCase(), r]));

    const senderStats = new Map<
      string,
      { senderEmail: string; senderName: string | null; count: number; latestSubject: string; isNewsletter: boolean; latestThreadId: string }
    >();
    for (const m of inboundMsgs) {
      const email = m.fromEmail.toLowerCase();
      const isNewsletter =
        /\b(unsubscribe|newsletter|no-?reply|promo|weekly\s+digest|sale\s+ends|marketing)\b/i.test(
          `${m.fromEmail} ${m.subject} ${m.latestVisibleText.slice(0, 400)}`,
        );
      const prev = senderStats.get(email);
      if (!prev) {
        senderStats.set(email, {
          senderEmail: email,
          senderName: m.fromName,
          count: 1,
          latestSubject: m.subject,
          isNewsletter,
          latestThreadId: m.threadId,
        });
      } else {
        prev.count += 1;
        prev.isNewsletter = prev.isNewsletter || isNewsletter;
      }
    }

    const firstTimeSenders = Array.from(senderStats.values()).filter(
      (s) => !repliedRecipients.has(s.senderEmail) && (!ruleMap.has(s.senderEmail) || ruleMap.get(s.senderEmail)!.decision === 'SCREENER_PENDING'),
    );
    const noiseNewsletters = Array.from(senderStats.values()).filter(
      (s) => s.isNewsletter && ruleMap.get(s.senderEmail)?.decision !== 'UNSUBSCRIBED',
    );

    return {
      firstTimeSenders: firstTimeSenders.slice(0, 20),
      noiseNewsletters: noiseNewsletters.slice(0, 20),
      rules,
    };
  }

  async decideSenderGatekeeper(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    senderEmail: string;
    decision: 'APPROVED' | 'SCREENER_PENDING' | 'MUTED_NOISE' | 'BLOCKED' | 'UNSUBSCRIBED';
    reason?: string;
  }) {
    const email = params.senderEmail.trim().toLowerCase();
    const domain = email.split('@')[1] ?? 'unknown';

    // NEVER label a local gatekeeper mute as a successful external provider unsubscribe!
    // External unsubscribe MUST go through `executeSafeUnsubscribe` with explicit confirmation & RFC 8058 verification.
    const effectiveDecision = params.decision === 'UNSUBSCRIBED' ? 'MUTED_NOISE' : params.decision;
    const unsubscribeMethod = effectiveDecision === 'MUTED_NOISE' ? 'LOCAL_MUTE' : null;
    const unsubscribeStatus = effectiveDecision === 'MUTED_NOISE' ? 'LOCAL_MUTE_ONLY' : null;

    const rule = await prisma.senderGatekeeperRule.upsert({
      where: {
        workspaceId_ownerUserId_senderEmail: {
          workspaceId: params.workspaceId,
          ownerUserId: params.userId,
          senderEmail: email,
        },
      },
      create: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        senderEmail: email,
        senderDomain: domain,
        decision: effectiveDecision,
        unsubscribeMethod,
        unsubscribeStatus,
        reason: params.reason ?? null,
      },
      update: {
        decision: effectiveDecision,
        unsubscribeMethod,
        unsubscribeStatus,
        reason: params.reason ?? null,
      },
    });

    // If MUTED_NOISE / BLOCKED, archive matching threads belonging ONLY to this user's authorized accounts!
    if (['MUTED_NOISE', 'BLOCKED'].includes(effectiveDecision)) {
      const accountIds = await this.getAccessibleEmailAccountIds(params.workspaceId, params.userId, params.role);
      if (accountIds.length > 0) {
        const matching = await prisma.emailMessage.findMany({
          where: { workspaceId: params.workspaceId, accountId: { in: accountIds }, fromEmail: { equals: email, mode: 'insensitive' } },
          select: { threadId: true },
        });
        const threadIds = Array.from(new Set(matching.map((m) => m.threadId)));
        if (threadIds.length > 0) {
          await prisma.emailThread.updateMany({
            where: { id: { in: threadIds }, workspaceId: params.workspaceId },
            data: { isArchived: true, priority: 'LOW', needsReply: false },
          });
        }
      }
    }

    return {
      ok: true,
      rule,
      notice:
        params.decision === 'UNSUBSCRIBED'
          ? 'Applied LOCAL_MUTE_ONLY in TAZKO. Use the explicit Safe Unsubscribe action to execute RFC 8058 List-Unsubscribe.'
          : undefined,
    };
  }

  /**
   * Safe, explicit, SSRF-protected RFC 8058 / RFC 2369 List-Unsubscribe execution.
   * Strictly distinguishes:
   * - PROVIDER_ACCEPTED: HTTPS One-Click POST validated via DNS SSRF guard and accepted (HTTP 2xx)
   * - MAILTO_DRAFT_CREATED: mailto: unsubscribe queued as an explicit approval-required outbound email draft
   * - UNSUPPORTED: sender provided no supported List-Unsubscribe header (local mute applied honestly)
   * - FAILED: provider rejected or SSRF guard blocked the unsafe target URL
   */
  async executeSafeUnsubscribe(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    senderEmail: string;
    confirmUnsubscribe: boolean;
  }) {
    if (!params.confirmUnsubscribe) {
      throw new BadRequestException('Explicit user confirmation (confirmUnsubscribe: true) is required before executing external unsubscribe');
    }
    const email = params.senderEmail.trim().toLowerCase();
    const domain = email.split('@')[1] ?? 'unknown';
    const accountIds = await this.getAccessibleEmailAccountIds(params.workspaceId, params.userId, params.role);
    if (accountIds.length === 0) {
      throw new NotFoundException('No authorized email accounts found for this user');
    }

    const latestMsg = await prisma.emailMessage.findFirst({
      where: {
        workspaceId: params.workspaceId,
        accountId: { in: accountIds },
        direction: 'INBOUND',
        fromEmail: { equals: email, mode: 'insensitive' },
      },
      orderBy: { receivedAt: 'desc' },
    });
    if (!latestMsg) {
      throw new NotFoundException(`No authorized inbound email from ${email} found`);
    }

    const parsed = parseListUnsubscribeHeaders(latestMsg.listUnsubscribeHeader, latestMsg.listUnsubscribePostHeader);
    const now = new Date();

    // Path A: RFC 8058 HTTPS One-Click POST (SSRF-validated via DNS resolution!)
    if (parsed.httpsUrl && parsed.oneClickSupported) {
      const safety = await validateSafeExternalUrlWithDns(parsed.httpsUrl);
      if (!safety.safe) {
        const rule = await prisma.senderGatekeeperRule.upsert({
          where: { workspaceId_ownerUserId_senderEmail: { workspaceId: params.workspaceId, ownerUserId: params.userId, senderEmail: email } },
          create: {
            workspaceId: params.workspaceId,
            ownerUserId: params.userId,
            senderEmail: email,
            senderDomain: domain,
            decision: 'MUTED_NOISE',
            unsubscribeMethod: 'LIST_UNSUBSCRIBE_HTTPS',
            unsubscribeStatus: 'FAILED',
            unsubscribeTargetUrl: parsed.httpsUrl.slice(0, 300),
            lastUnsubscribeAttemptAt: now,
            reason: `Blocked by SSRF protection: ${safety.reason}`,
          },
          update: {
            decision: 'MUTED_NOISE',
            unsubscribeMethod: 'LIST_UNSUBSCRIBE_HTTPS',
            unsubscribeStatus: 'FAILED',
            unsubscribeTargetUrl: parsed.httpsUrl.slice(0, 300),
            lastUnsubscribeAttemptAt: now,
            reason: `Blocked by SSRF protection: ${safety.reason}`,
          },
        });
        throw new ForbiddenException(`Unsafe List-Unsubscribe URL blocked by SSRF guard: ${safety.reason} (rule ${rule.id} saved as FAILED)`);
      }

      try {
        const resp = await unsubscribeHttpFetch(parsed.httpsUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'List-Unsubscribe=One-Click',
          redirect: 'manual',
        });
        const accepted = resp.status >= 200 && resp.status < 300;
        const rule = await prisma.senderGatekeeperRule.upsert({
          where: { workspaceId_ownerUserId_senderEmail: { workspaceId: params.workspaceId, ownerUserId: params.userId, senderEmail: email } },
          create: {
            workspaceId: params.workspaceId,
            ownerUserId: params.userId,
            senderEmail: email,
            senderDomain: domain,
            decision: accepted ? 'UNSUBSCRIBED' : 'MUTED_NOISE',
            unsubscribeMethod: 'LIST_UNSUBSCRIBE_HTTPS',
            unsubscribeStatus: accepted ? 'PROVIDER_ACCEPTED' : 'FAILED',
            unsubscribeHttpStatus: resp.status,
            unsubscribeTargetUrl: parsed.httpsUrl.slice(0, 300),
            lastUnsubscribeAttemptAt: now,
            reason: accepted ? `RFC 8058 one-click accepted (HTTP ${resp.status})` : `Provider returned HTTP ${resp.status}`,
          },
          update: {
            decision: accepted ? 'UNSUBSCRIBED' : 'MUTED_NOISE',
            unsubscribeMethod: 'LIST_UNSUBSCRIBE_HTTPS',
            unsubscribeStatus: accepted ? 'PROVIDER_ACCEPTED' : 'FAILED',
            unsubscribeHttpStatus: resp.status,
            unsubscribeTargetUrl: parsed.httpsUrl.slice(0, 300),
            lastUnsubscribeAttemptAt: now,
            reason: accepted ? `RFC 8058 one-click accepted (HTTP ${resp.status})` : `Provider returned HTTP ${resp.status}`,
          },
        });

        await prisma.auditLog.create({
          data: {
            workspaceId: params.workspaceId,
            userId: params.userId,
            action: 'email.unsubscribe.rfc8058',
            resource: 'SenderGatekeeperRule',
            resourceId: rule.id,
            details: { senderEmail: email, status: rule.unsubscribeStatus, httpStatus: resp.status },
          },
        });

        return {
          ok: accepted,
          executionStatus: accepted ? ('PROVIDER_ACCEPTED' as const) : ('FAILED' as const),
          httpStatus: resp.status,
          rule,
          notice: accepted
            ? `Provider accepted RFC 8058 one-click unsubscribe (HTTP ${resp.status}).`
            : `External unsubscribe failed (HTTP ${resp.status}); sender muted locally in TAZKO.`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        const rule = await prisma.senderGatekeeperRule.upsert({
          where: { workspaceId_ownerUserId_senderEmail: { workspaceId: params.workspaceId, ownerUserId: params.userId, senderEmail: email } },
          create: {
            workspaceId: params.workspaceId,
            ownerUserId: params.userId,
            senderEmail: email,
            senderDomain: domain,
            decision: 'MUTED_NOISE',
            unsubscribeMethod: 'LIST_UNSUBSCRIBE_HTTPS',
            unsubscribeStatus: 'FAILED',
            unsubscribeTargetUrl: parsed.httpsUrl.slice(0, 300),
            lastUnsubscribeAttemptAt: now,
            reason: `Network failure: ${msg.slice(0, 140)}`,
          },
          update: {
            decision: 'MUTED_NOISE',
            unsubscribeMethod: 'LIST_UNSUBSCRIBE_HTTPS',
            unsubscribeStatus: 'FAILED',
            lastUnsubscribeAttemptAt: now,
            reason: `Network failure: ${msg.slice(0, 140)}`,
          },
        });
        return {
          ok: false,
          executionStatus: 'FAILED' as const,
          rule,
          notice: `External unsubscribe request failed (${msg}); local mute applied.`,
        };
      }
    }

    // Path B: mailto: List-Unsubscribe -> create explicit approval-required outbound email draft (NEVER auto-send!)
    if (parsed.mailto) {
      const mailtoRaw = parsed.mailto.replace(/^mailto:/i, '');
      const [toAddr, queryStr] = mailtoRaw.split('?');
      const qp = new URLSearchParams(queryStr ?? '');
      const subject = qp.get('subject') || 'Unsubscribe';
      const bodyPlain = qp.get('body') || `Please unsubscribe my email address from messages sent by ${email}.`;

      const draftAction = await prisma.communicationActionItem.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          accountId: latestMsg.accountId,
          channel: 'EMAIL',
          recipientName: `Unsubscribe (${domain})`,
          recipientAddress: (toAddr || email).trim().toLowerCase(),
          subject,
          bodyPlain,
          status: 'PENDING_REVIEW',
          idempotencyKey: `${params.workspaceId}:unsub_${email}_${Date.now()}`,
        },
      });
      const rule = await prisma.senderGatekeeperRule.upsert({
        where: { workspaceId_ownerUserId_senderEmail: { workspaceId: params.workspaceId, ownerUserId: params.userId, senderEmail: email } },
        create: {
          workspaceId: params.workspaceId,
          ownerUserId: params.userId,
          senderEmail: email,
          senderDomain: domain,
          decision: 'MUTED_NOISE',
          unsubscribeMethod: 'LIST_UNSUBSCRIBE_MAILTO',
          unsubscribeStatus: 'MAILTO_DRAFT_CREATED',
          unsubscribeTargetUrl: parsed.mailto.slice(0, 300),
          lastUnsubscribeAttemptAt: now,
          reason: `Unsubscribe email draft ${draftAction.id} awaiting explicit send approval`,
        },
        update: {
          decision: 'MUTED_NOISE',
          unsubscribeMethod: 'LIST_UNSUBSCRIBE_MAILTO',
          unsubscribeStatus: 'MAILTO_DRAFT_CREATED',
          unsubscribeTargetUrl: parsed.mailto.slice(0, 300),
          lastUnsubscribeAttemptAt: now,
          reason: `Unsubscribe email draft ${draftAction.id} awaiting explicit send approval`,
        },
      });
      return {
        ok: true,
        executionStatus: 'MAILTO_DRAFT_CREATED' as const,
        draftActionId: draftAction.id,
        rule,
        notice: 'Sender only supports mailto: unsubscribe. Created an approval-gated unsubscribe email draft in your Action Queue (not sent automatically) and muted locally.',
      };
    }

    // Path C: No RFC 8058 / mailto header -> honest UNSUPPORTED + LOCAL_MUTE_ONLY (NEVER claims external unsubscribe!)
    const rule = await prisma.senderGatekeeperRule.upsert({
      where: { workspaceId_ownerUserId_senderEmail: { workspaceId: params.workspaceId, ownerUserId: params.userId, senderEmail: email } },
      create: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        senderEmail: email,
        senderDomain: domain,
        decision: 'MUTED_NOISE',
        unsubscribeMethod: 'LOCAL_MUTE',
        unsubscribeStatus: 'UNSUPPORTED',
        lastUnsubscribeAttemptAt: now,
        reason: 'Sender provides no RFC 8058/2369 List-Unsubscribe header — muted locally in TAZKO only.',
      },
      update: {
        decision: 'MUTED_NOISE',
        unsubscribeMethod: 'LOCAL_MUTE',
        unsubscribeStatus: 'UNSUPPORTED',
        lastUnsubscribeAttemptAt: now,
        reason: 'Sender provides no RFC 8058/2369 List-Unsubscribe header — muted locally in TAZKO only.',
      },
    });
    return {
      ok: false,
      executionStatus: 'UNSUPPORTED' as const,
      rule,
      notice: 'Sender does not provide a supported RFC 8058/2369 List-Unsubscribe header. Muted locally in TAZKO only (not externally unsubscribed).',
    };
  }

  // ============================================================================
  // 6. Personal Vault: Travel, Bookings, Subscriptions & Bills
  // ============================================================================
  async extractAndListVaultItems(workspaceId: string, userId: string, role?: string, category?: string) {
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);

    // Scan recent authorized inbound emails to extract missing vault items deterministically (idempotent per sourceMessageId)
    if (accountIds.length > 0) {
      const recentEmails = await prisma.emailMessage.findMany({
        where: { workspaceId, accountId: { in: accountIds }, direction: 'INBOUND' },
        orderBy: { receivedAt: 'desc' },
        take: 30,
      });
      const existingMsgIds = new Set(
        (
          await prisma.personalVaultItem.findMany({
            where: { workspaceId, ownerUserId: userId, sourceMessageId: { not: null } },
            select: { sourceMessageId: true },
          })
        ).map((v) => v.sourceMessageId!),
      );

      for (const m of recentEmails) {
        if (existingMsgIds.has(m.id)) continue;
        const text = `${m.subject}\n${m.latestVisibleText}`;
        let detectedCategory: 'TRAVEL' | 'BOOKING' | 'SUBSCRIPTION' | 'BILL' | null = null;
        if (/\b(flight|boarding\s+pass|pnr|airline|itinerary|departure|check-?in\s+for\s+flight)\b/i.test(text)) {
          detectedCategory = 'TRAVEL';
        } else if (/\b(hotel\s+booking|reservation\s+confirmed|check-?in|airbnb|booking\s+reference)\b/i.test(text)) {
          detectedCategory = 'BOOKING';
        } else if (/\b(subscription|monthly\s+plan|auto-?renew|renewal\s+notice|membership\s+renew)\b/i.test(text)) {
          detectedCategory = 'SUBSCRIPTION';
        } else if (/\b(utility\s+bill|electricity\s+bill|internet\s+bill|statement\s+due|payment\s+due|invoice\s+#)\b/i.test(text)) {
          detectedCategory = 'BILL';
        }
        if (!detectedCategory) continue;

        const pnrMatch = text.match(/\b(?:PNR|Ref(?:erence)?|Booking\s*#?|Invoice\s*#?)[:\s#-]*([A-Z0-9-]{4,16})\b/i);
        const amtMatch = text.match(/\b(PKR|USD|EUR|GBP|AED|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
        const currency = amtMatch?.[1]?.replace(/^Rs\.?$/i, 'PKR').toUpperCase() ?? 'PKR';
        const amount = amtMatch?.[2] ? Number(amtMatch[2].replace(/,/g, '')) : null;

        await prisma.personalVaultItem.create({
          data: {
            workspaceId,
            ownerUserId: userId,
            accountId: m.accountId,
            sourceThreadId: m.threadId,
            sourceMessageId: m.id,
            category: detectedCategory,
            title: m.subject.slice(0, 140),
            vendor: m.fromName || m.fromEmail.split('@')[1] || m.fromEmail,
            referenceCode: pnrMatch?.[1] ?? null,
            amount: amount !== null && !Number.isNaN(amount) ? amount : null,
            currency,
            status: detectedCategory === 'BILL' ? 'DUE_SOON' : 'UPCOMING',
            evidenceQuote: m.latestVisibleText.slice(0, 220),
          },
        });
      }
    }

    const items = await prisma.personalVaultItem.findMany({
      where: {
        workspaceId,
        ownerUserId: userId,
        ...(category && category !== 'ALL' ? { category: category.toUpperCase() } : {}),
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      take: 40,
    });

    return {
      count: items.length,
      items: items.map((i) => ({
        id: i.id,
        category: i.category,
        title: i.title,
        vendor: i.vendor,
        referenceCode: i.referenceCode,
        amount: i.amount ? `${i.currency ?? 'PKR'} ${roundMoney(i.amount.toString())}` : null,
        eventDate: i.eventDate,
        dueDate: i.dueDate,
        status: i.status,
        sourceThreadId: i.sourceThreadId,
        evidenceQuote: i.evidenceQuote,
        createdAt: i.createdAt,
      })),
    };
  }

  // ============================================================================
  // 7. Authorized Cross-Channel Relationship Memory
  // ============================================================================
  async getContactRelationshipMemory(workspaceId: string, userId: string, role: string | undefined, query: string) {
    const q = query.trim();
    if (!q) throw new BadRequestException('Contact name or email query is required');

    // ONLY accessible email accounts (never leaks another user's PRIVATE_USER mailbox!)
    const accountIds = await this.getAccessibleEmailAccountIds(workspaceId, userId, role);

    const [emailMessages, customers, recipientProfile] = await Promise.all([
      accountIds.length > 0
        ? prisma.emailMessage.findMany({
            where: {
              workspaceId,
              accountId: { in: accountIds },
              OR: [
                { fromEmail: { contains: q, mode: 'insensitive' } },
                { fromName: { contains: q, mode: 'insensitive' } },
                { subject: { contains: q, mode: 'insensitive' } },
              ],
            },
            include: { account: { select: { displayName: true, ownershipScope: true } } },
            orderBy: { receivedAt: 'desc' },
            take: 8,
          })
        : [],
      prisma.customer.findMany({
        where: {
          workspaceId,
          OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q, mode: 'insensitive' } }],
        },
        include: {
          conversations: {
            where: { aiFirewallLocked: false },
            orderBy: { lastMessageAt: 'desc' },
            take: 3,
          },
          commitments: { orderBy: { createdAt: 'desc' }, take: 4 },
          orders: { orderBy: { createdAt: 'desc' }, take: 3, select: { orderNumber: true, grandTotal: true, status: true, currency: true, createdAt: true } },
        },
        take: 3,
      }),
      prisma.recipientProfile.findFirst({
        where: {
          workspaceId,
          OR: [
            { displayName: { contains: q, mode: 'insensitive' } },
            { emailOrHandle: { contains: q, mode: 'insensitive' } },
          ],
        },
      }),
    ]);

    return {
      query: q,
      relationshipProfile: recipientProfile
        ? {
            displayName: recipientProfile.displayName,
            emailOrHandle: recipientProfile.emailOrHandle,
            category: recipientProfile.category,
            isVip: recipientProfile.isVip,
            preferredGreeting: recipientProfile.preferredGreeting,
            formality: recipientProfile.formality,
          }
        : null,
      authorizedEmailsCount: emailMessages.length,
      recentAuthorizedEmails: emailMessages.map((m) => ({
        threadId: m.threadId,
        subject: m.subject,
        direction: m.direction,
        fromEmail: m.fromEmail,
        accountLabel: m.account.displayName,
        isPrivateMailbox: m.account.ownershipScope === 'PRIVATE_USER',
        preview: m.latestVisibleText.slice(0, 140),
        receivedAt: m.receivedAt,
      })),
      chatAndBusinessRecords: customers.map((c) => ({
        customerId: c.id,
        name: c.name,
        phone: c.phone,
        khataBalance: roundMoney(c.khataBalance.toString()),
        channels: c.conversations.map((cv) => ({
          conversationId: cv.id,
          channel: cv.primaryChannel,
          lastPreview: cv.lastMessagePreview,
          lastMessageAt: cv.lastMessageAt,
        })),
        openCommitments: c.commitments.map((cm) => ({
          summary: cm.summary,
          owner: cm.owner,
          status: cm.status,
          dueAt: cm.dueAt,
        })),
        recentOrders: c.orders.map((o) => ({
          orderNumber: o.orderNumber,
          total: `${o.currency} ${roundMoney(o.grandTotal.toString())}`,
          status: o.status,
        })),
      })),
    };
  }

  // ============================================================================
  // 8. Timezone-Aware Scheduled Sending (Strict Approval + Mandatory Version + Binding + Guardrails)
  // ============================================================================
  async scheduleCommunicationAction(params: {
    workspaceId: string;
    userId: string;
    actionId: string;
    sendAtIso: string;
    timezone?: string;
    expectedVersion: number;
    acknowledgeWarnings?: boolean;
  }) {
    if (typeof params.expectedVersion !== 'number' || !Number.isInteger(params.expectedVersion) || params.expectedVersion < 1) {
      throw new BadRequestException('expectedVersion is mandatory for version-bound scheduled sending');
    }

    const action = await prisma.communicationActionItem.findFirst({
      where: { id: params.actionId, workspaceId: params.workspaceId, userId: params.userId },
    });
    if (!action) throw new NotFoundException('Communication action item not found');

    // STRICT AUTHORIZATION: ONLY explicitly APPROVED actions with valid approvedAt and no invalidation may be scheduled!
    if (action.status !== 'APPROVED' || !action.approvedAt || action.approvalInvalidatedAt) {
      throw new ForbiddenException(
        `Action must be explicitly APPROVED before scheduling (current status: ${action.status}). PENDING_REVIEW actions are never auto-approved.`,
      );
    }
    if (action.version !== params.expectedVersion) {
      throw new ConflictException(
        `Draft version changed since approval (expected v${params.expectedVersion}, current v${action.version}) — please review and re-approve before scheduling`,
      );
    }
    const now = new Date();
    if (action.expiresAt && action.expiresAt.getTime() < now.getTime()) {
      throw new ConflictException('Action approval has expired — please review and re-approve before scheduling');
    }

    const sendAtUtc = new Date(params.sendAtIso);
    if (Number.isNaN(sendAtUtc.getTime())) {
      throw new BadRequestException('Invalid scheduled sendAt timestamp');
    }
    if (sendAtUtc.getTime() < now.getTime() - 5_000) {
      throw new BadRequestException('Scheduled time must be in the future');
    }

    // Bind explicit expiry (existing expiresAt if still after sendAt, otherwise sendAt + 2h grace window)
    if (action.expiresAt && sendAtUtc.getTime() > action.expiresAt.getTime()) {
      throw new ConflictException('Scheduled send time exceeds the approval expiration window');
    }
    const boundExpiresAt = action.expiresAt ?? new Date(sendAtUtc.getTime() + 2 * 60 * 60 * 1000);

    // Pre-send email guardrails enforcement (blocks unacknowledged HIGH risks!)
    const isEmail = ['EMAIL', 'GMAIL', 'OUTLOOK', 'IMAP_SMTP'].includes(action.channel.toUpperCase());
    let guardrailWarnings: OutboundGuardrailWarning[] = [];
    if (isEmail) {
      const attachmentCount = Array.isArray(action.attachmentsJson) ? action.attachmentsJson.length : 0;
      guardrailWarnings = evaluateOutboundEmailGuardrails({
        mode: 'NEW',
        subject: action.subject ?? undefined,
        bodyPlain: action.bodyPlain,
        to: action.recipientAddress.split(',').map((s) => s.trim()).filter(Boolean),
        attachmentCount,
      });
      if (hasBlockingHighGuardrails(guardrailWarnings) && !params.acknowledgeWarnings) {
        throw new ConflictException({
          code: 'PRE_SEND_GUARDRAIL_BLOCK',
          message: 'Scheduled email blocked by high-severity pre-send safeguards. Review warnings or explicitly acknowledge them.',
          warnings: guardrailWarnings,
        });
      }
    }

    const tz = params.timezone || 'Asia/Karachi';
    const scheduledForIso = sendAtUtc.toISOString();
    const expiresAtIso = boundExpiresAt.toISOString();
    const approvalBindingHash = computeScheduledApprovalBinding({
      workspaceId: params.workspaceId,
      userId: params.userId,
      accountId: action.accountId,
      channel: action.channel,
      recipientAddress: action.recipientAddress,
      subject: action.subject,
      bodyPlain: action.bodyPlain,
      version: action.version,
      scheduledForIso,
      expiresAtIso,
    });

    const idempotencyKey = `${params.workspaceId}:sched_${action.id}_v${action.version}_${sendAtUtc.getTime()}`;

    const [updatedAction, job] = await prisma.$transaction(async (tx) => {
      // Atomic state transition — prevents concurrent edits/cancellations/re-scheduling!
      const transitioned = await tx.communicationActionItem.updateMany({
        where: {
          id: action.id,
          workspaceId: params.workspaceId,
          userId: params.userId,
          status: 'APPROVED',
          version: params.expectedVersion,
          approvedAt: { not: null },
          approvalInvalidatedAt: null,
        },
        data: {
          status: 'SCHEDULED',
          scheduledFor: sendAtUtc,
          expiresAt: boundExpiresAt,
          providerResultJson: {
            ...((action.providerResultJson as Record<string, unknown> | null) ?? {}),
            scheduledApprovalBinding: {
              hash: approvalBindingHash,
              version: action.version,
              scheduledForIso,
              expiresAtIso,
              timezone: tz,
              acknowledgedWarnings: Boolean(params.acknowledgeWarnings),
              boundAt: now.toISOString(),
            },
          } as Prisma.InputJsonValue,
        },
      });
      if (transitioned.count !== 1) {
        throw new ConflictException('Action state or version changed concurrently — scheduling aborted');
      }
      const updated = await tx.communicationActionItem.findUniqueOrThrow({ where: { id: action.id } });
      const bgJob = await tx.backgroundJob.upsert({
        where: { idempotencyKey },
        create: {
          workspaceId: params.workspaceId,
          queue: 'executive-mail',
          jobType: 'SCHEDULED_COMM_DISPATCH',
          idempotencyKey,
          payload: {
            actionId: action.id,
            expectedVersion: action.version,
            approvalBindingHash,
            acknowledgedWarnings: Boolean(params.acknowledgeWarnings),
            timezone: tz,
            userId: params.userId,
          } as Prisma.InputJsonValue,
          runAfter: sendAtUtc,
        },
        update: {
          runAfter: sendAtUtc,
          status: 'QUEUED',
          payload: {
            actionId: action.id,
            expectedVersion: action.version,
            approvalBindingHash,
            acknowledgedWarnings: Boolean(params.acknowledgeWarnings),
            timezone: tz,
            userId: params.userId,
          } as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'communication.action.scheduled',
          resource: 'CommunicationActionItem',
          resourceId: action.id,
          details: { version: action.version, scheduledForIso, timezone: tz, approvalBindingHash },
        },
      });
      return [updated, bgJob];
    });

    return {
      ok: true,
      action: updatedAction,
      jobId: job.id,
      scheduledForUtc: scheduledForIso,
      expiresAtUtc: expiresAtIso,
      approvalBindingHash,
      guardrailWarnings,
      timezone: tz,
    };
  }

  // ============================================================================
  // 9. Private Offline Voice Briefing Cache (Opt-In, Audio Payload, Expiry, Auto-Wipe)
  // ============================================================================
  async getOfflineBriefingCache(workspaceId: string, userId: string) {
    const row = await prisma.offlineBriefingCache.findUnique({
      where: { workspaceId_ownerUserId: { workspaceId, ownerUserId: userId } },
    });
    if (!row) {
      return { optInEnabled: false, cached: false, expired: false, briefing: null, audio: null, expiresAt: null };
    }
    const expired = row.expiresAt.getTime() < Date.now();
    if (expired || !row.optInEnabled) {
      if (expired) {
        await prisma.offlineBriefingCache.deleteMany({
          where: { workspaceId, ownerUserId: userId },
        });
      }
      return { optInEnabled: false, cached: false, expired, briefing: null, audio: null, expiresAt: row.expiresAt.toISOString() };
    }
    return {
      optInEnabled: true,
      cached: true,
      expired: false,
      ownerUserId: row.ownerUserId,
      workspaceId: row.workspaceId,
      briefing: row.briefingJson,
      spokenScript: row.spokenScript ?? null,
      audio: row.audioBase64
        ? {
            base64: row.audioBase64,
            mimeType: row.audioMimeType ?? 'audio/wav',
            source: row.audioSource ?? 'SYNTHETIC_LOCAL_WAV',
            durationSec: row.audioDurationSec ?? 1,
          }
        : null,
      expiresAt: row.expiresAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async refreshOfflineBriefingCache(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    optInEnabled: boolean;
    ttlMinutes?: number;
  }) {
    if (!params.optInEnabled) {
      await prisma.offlineBriefingCache.deleteMany({
        where: { workspaceId: params.workspaceId, ownerUserId: params.userId },
      });
      return { optInEnabled: false, cached: false, wiped: true, audio: null };
    }

    const ttlMs = Math.max(15, Math.min(24 * 60, params.ttlMinutes ?? 240)) * 60 * 1000;
    const expiresAt = new Date(Date.now() + ttlMs);
    const [waitingOn, security, vault] = await Promise.all([
      this.getWaitingOnRadar(params.workspaceId, params.userId, params.role, 24),
      this.scanInboundSecurityAlerts(params.workspaceId, params.userId, params.role),
      this.extractAndListVaultItems(params.workspaceId, params.userId, params.role),
    ]);

    const spokenScript = [
      `TAZKO private executive briefing generated for your authorized inbox.`,
      waitingOn.overdueCount > 0
        ? `You are waiting on ${waitingOn.overdueCount} overdue email ${waitingOn.overdueCount === 1 ? 'reply' : 'replies'}.`
        : `No overdue email replies right now.`,
      security.alerts.length > 0
        ? `Security shield flagged ${security.alerts.length} suspicious ${security.alerts.length === 1 ? 'email' : 'emails'} for your review.`
        : `No inbound security threats detected.`,
      vault.count > 0
        ? `Your personal vault tracks ${vault.count} travel, booking, or billing ${vault.count === 1 ? 'item' : 'items'}.`
        : `Your personal vault has no upcoming items.`,
    ].join(' ');

    const chime = buildLocalOfflineChimeWavBase64();
    const audioBase64 = chime.base64;
    const audioMimeType = chime.mimeType;
    const audioSource = 'SYNTHETIC_LOCAL_WAV';
    const audioDurationSec = chime.durationSec;

    const snapshot = {
      ownerUserId: params.userId,
      workspaceId: params.workspaceId,
      generatedAt: new Date().toISOString(),
      expiresAt: expiresAt.toISOString(),
      waitingOnCount: waitingOn.itemsCount,
      overdueWaitingOnCount: waitingOn.overdueCount,
      securityAlertsCount: security.alerts.length,
      vaultItemsCount: vault.count,
      topWaitingOn: waitingOn.items.slice(0, 5),
      topSecurityAlerts: security.alerts.slice(0, 3),
      upcomingVault: vault.items.slice(0, 5),
    };

    const row = await prisma.offlineBriefingCache.upsert({
      where: { workspaceId_ownerUserId: { workspaceId: params.workspaceId, ownerUserId: params.userId } },
      create: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        optInEnabled: true,
        briefingJson: snapshot as unknown as Prisma.InputJsonValue,
        spokenScript,
        audioBase64,
        audioMimeType,
        audioSource,
        audioDurationSec,
        expiresAt,
      },
      update: {
        optInEnabled: true,
        briefingJson: snapshot as unknown as Prisma.InputJsonValue,
        spokenScript,
        audioBase64,
        audioMimeType,
        audioSource,
        audioDurationSec,
        expiresAt,
      },
    });

    return {
      optInEnabled: true,
      cached: true,
      ownerUserId: params.userId,
      workspaceId: params.workspaceId,
      expiresAt: row.expiresAt.toISOString(),
      briefing: snapshot,
      spokenScript,
      audio: {
        base64: audioBase64,
        mimeType: audioMimeType,
        source: audioSource,
        durationSec: audioDurationSec,
      },
    };
  }

  async wipeOfflineBriefingCacheForUser(userId: string, workspaceId?: string) {
    const res = await prisma.offlineBriefingCache.deleteMany({
      where: { ownerUserId: userId, ...(workspaceId ? { workspaceId } : {}) },
    });
    return { ok: true, wipedCount: res.count };
  }
}
