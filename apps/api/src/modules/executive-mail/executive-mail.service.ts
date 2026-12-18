import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, prisma } from '@tazko/database';
import { roundMoney } from '@tazko/shared';
import crypto from 'node:crypto';

export interface OutboundGuardrailWarning {
  code: 'FORGOTTEN_ATTACHMENT' | 'REPLY_ALL_BLAST' | 'TONE_RISK';
  severity: 'WARN' | 'HIGH';
  title: string;
  detail: string;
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

  // 3. Tone Guard (aggressive wording or excessive ALL CAPS shouting)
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
    senderEmail: string;
    decision: 'APPROVED' | 'SCREENER_PENDING' | 'MUTED_NOISE' | 'BLOCKED' | 'UNSUBSCRIBED';
    reason?: string;
  }) {
    const email = params.senderEmail.trim().toLowerCase();
    const domain = email.split('@')[1] ?? 'unknown';
    const unsubscribeMethod = params.decision === 'UNSUBSCRIBED' ? 'LOCAL_MUTE' : null;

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
        decision: params.decision,
        unsubscribeMethod,
        reason: params.reason ?? null,
      },
      update: {
        decision: params.decision,
        unsubscribeMethod,
        reason: params.reason ?? null,
      },
    });

    // If MUTED_NOISE / BLOCKED / UNSUBSCRIBED, archive matching threads belonging ONLY to this user's accessible accounts
    if (['MUTED_NOISE', 'BLOCKED', 'UNSUBSCRIBED'].includes(params.decision)) {
      const accountIds = await this.getAccessibleEmailAccountIds(params.workspaceId, params.userId, 'OWNER');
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

    return { ok: true, rule };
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
  // 8. Timezone-Aware Scheduled Sending (Approved + Version-Locked + Durable Worker)
  // ============================================================================
  async scheduleCommunicationAction(params: {
    workspaceId: string;
    userId: string;
    actionId: string;
    sendAtIso: string;
    timezone?: string;
    expectedVersion?: number;
  }) {
    const action = await prisma.communicationActionItem.findFirst({
      where: { id: params.actionId, workspaceId: params.workspaceId, userId: params.userId },
    });
    if (!action) throw new NotFoundException('Communication action item not found');
    if (!['APPROVED', 'PENDING_REVIEW'].includes(action.status)) {
      throw new ConflictException(`Cannot schedule action in status ${action.status}`);
    }
    if (typeof params.expectedVersion === 'number' && action.version !== params.expectedVersion) {
      throw new ConflictException('Draft version changed — please review latest draft before scheduling');
    }

    const sendAtUtc = new Date(params.sendAtIso);
    if (Number.isNaN(sendAtUtc.getTime())) {
      throw new BadRequestException('Invalid scheduled sendAt timestamp');
    }
    if (sendAtUtc.getTime() < Date.now() - 60_000) {
      throw new BadRequestException('Scheduled time must be in the future');
    }

    const tz = params.timezone || 'Asia/Karachi';
    const idempotencyKey = `${params.workspaceId}:sched_${action.id}_v${action.version}_${sendAtUtc.getTime()}`;

    const [updatedAction, job] = await prisma.$transaction(async (tx) => {
      const updated = await tx.communicationActionItem.update({
        where: { id: action.id },
        data: {
          status: 'SCHEDULED',
          approvedAt: action.approvedAt ?? new Date(),
          scheduledFor: sendAtUtc,
        },
      });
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
            timezone: tz,
            userId: params.userId,
          } as Prisma.InputJsonValue,
          runAfter: sendAtUtc,
        },
        update: { runAfter: sendAtUtc, status: 'QUEUED' },
      });
      return [updated, bgJob];
    });

    return {
      ok: true,
      action: updatedAction,
      jobId: job.id,
      scheduledForUtc: sendAtUtc.toISOString(),
      timezone: tz,
    };
  }

  // ============================================================================
  // 9. Private Offline Briefing Cache (Opt-In, Expiry, Auto-Wipe on Logout/Switch)
  // ============================================================================
  async getOfflineBriefingCache(workspaceId: string, userId: string) {
    const row = await prisma.offlineBriefingCache.findUnique({
      where: { workspaceId_ownerUserId: { workspaceId, ownerUserId: userId } },
    });
    if (!row) {
      return { optInEnabled: false, cached: false, expired: false, briefing: null, expiresAt: null };
    }
    const expired = row.expiresAt.getTime() < Date.now();
    if (expired || !row.optInEnabled) {
      return { optInEnabled: row.optInEnabled, cached: false, expired, briefing: null, expiresAt: row.expiresAt.toISOString() };
    }
    return {
      optInEnabled: true,
      cached: true,
      expired: false,
      briefing: row.briefingJson,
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
      return { optInEnabled: false, cached: false, wiped: true };
    }

    const ttlMs = Math.max(15, Math.min(24 * 60, params.ttlMinutes ?? 240)) * 60 * 1000;
    const expiresAt = new Date(Date.now() + ttlMs);
    const [waitingOn, security, vault] = await Promise.all([
      this.getWaitingOnRadar(params.workspaceId, params.userId, params.role, 24),
      this.scanInboundSecurityAlerts(params.workspaceId, params.userId, params.role),
      this.extractAndListVaultItems(params.workspaceId, params.userId, params.role),
    ]);

    const snapshot = {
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
        expiresAt,
      },
      update: {
        optInEnabled: true,
        briefingJson: snapshot as unknown as Prisma.InputJsonValue,
        expiresAt,
      },
    });

    return {
      optInEnabled: true,
      cached: true,
      expiresAt: row.expiresAt.toISOString(),
      briefing: snapshot,
    };
  }

  async wipeOfflineBriefingCacheForUser(userId: string, workspaceId?: string) {
    const res = await prisma.offlineBriefingCache.deleteMany({
      where: { ownerUserId: userId, ...(workspaceId ? { workspaceId } : {}) },
    });
    return { ok: true, wipedCount: res.count };
  }
}
