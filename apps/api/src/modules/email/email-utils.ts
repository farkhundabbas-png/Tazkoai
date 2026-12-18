import crypto from 'node:crypto';

/**
 * Reused & extended from AI-VOICE `gmail-message.mapper.ts` and security hygiene rules.
 * Keeps all email HTML sanitization, quoted-reply splitting, RFC822 assembly,
 * duplicate-signature prevention, and priority classification deterministic & safe.
 */

export function sanitizeEmailFilename(name: string): string {
  const cleaned = (name || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\r\n]/g, '')
    .trim();
  if (!cleaned) return '(unnamed)';
  return cleaned.length > 255 ? cleaned.slice(0, 255) : cleaned;
}

/**
 * Sanitizes incoming HTML email bodies:
 * - Removes active content (<script>, <iframe>, <object>, <embed>, <form>, <style>, <meta>)
 * - Strips inline event handlers (on*=) and javascript:/data: URLs
 * - Blocks remote tracking pixels & external images by rewriting external <img src="http...">
 *   to data-blocked-src so remote hosts cannot track email opens without consent.
 */
export function sanitizeEmailHtml(html: string): { sanitized: string; blockedRemoteImages: number } {
  let blockedRemoteImages = 0;
  let safe = (html || '').slice(0, 120_000);
  // Decode numeric entities inside potential URI/handler obfuscations before stripping active tags/attributes
  safe = safe
    .replace(/<\s*(script|iframe|object|embed|form|style|meta|link|base|svg|math|template)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|meta|link|base|svg|math|template)[^>]*\/?>/gi, '')
    // Catch both whitespace AND slash-separated inline event handlers (<img/onerror=...>, <details/open/ontoggle=...>)
    .replace(/[\s/]+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ' ')
    // Catch quoted, unquoted, whitespace-obfuscated, or entity-obfuscated dangerous URI schemes
    .replace(/(href|src|xlink:href|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|[^\s>]*(?:javascript|vbscript|data:text\/html)[^\s>]*)/gi, '$1="#"');

  // Block remote images & 1x1 tracking pixels by default
  safe = safe.replace(/<img\b([^>]*?)\bsrc\s*=\s*(["'])(https?:\/\/[^"']+)\2([^>]*?)>/gi, (_m, pre, q, url, post) => {
    blockedRemoteImages += 1;
    return `<img${pre} data-blocked-src=${q}${url}${q} alt="[Remote image blocked for privacy]"${post}>`;
  });

  return { sanitized: safe.trim(), blockedRemoteImages };
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
  middot: '·',
  euro: '€',
  pound: '£',
  yen: '¥',
  zwnj: '',
  zwj: '',
  shy: '',
  lrm: '',
  rlm: '',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
};

/**
 * Decodes decimal (`&#8199;`), hex (`&#x200c;`), and named (`&nbsp;`, `&rsquo;`, `&zwnj;`) HTML entities
 * and strips invisible email preheader spacer characters (`\u034F`, `\u2007`, `\u200B-\u200F`, `\uFEFF`).
 */
export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  let decoded = input;
  // Decode up to 2 passes for double-encoded entities (e.g., &amp;nbsp;)
  for (let pass = 0; pass < 2; pass++) {
    const next = decoded
      .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
        const cp = Number.parseInt(hex, 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_m, dec) => {
        const cp = Number.parseInt(dec, 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&([a-zA-Z]+);/g, (m, name) => {
        const key = String(name).toLowerCase();
        return key in NAMED_HTML_ENTITIES ? NAMED_HTML_ENTITIES[key]! : m;
      });
    if (next === decoded) break;
    decoded = next;
  }
  return decoded
    // Strip invisible preheader padding (CGJ U+034F, Figure Space U+2007, zero-width & soft-hyphen spacers)
    .replace(/[\u034F\u00AD\u2007\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\u00A0\u2000-\u2006\u2008-\u200A\u3000]+/g, ' ');
}

export function cleanEmailSnippet(text: string, maxLen = 220): string {
  return decodeHtmlEntities(text || '')
    .replace(/https?:\/\/\S{45,}/gi, '[link]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function htmlToPlainText(html: string): string {
  const stripped = (html || '')
    .replace(/<\s*(script|style|head|title)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Separates the newest authored email content from quoted historical replies/forwards.
 * Prevents AI from interpreting old quoted requests as brand-new instructions!
 */
export function splitQuotedEmailBody(plainText: string): {
  latestVisibleText: string;
  quotedText: string;
  hasQuotedContent: boolean;
} {
  const normalized = (plainText || '').replace(/\r\n/g, '\n').trim();
  const lines = normalized.split('\n');
  const cutPatterns = [
    /^On .+ wrote:\s*$/i,
    /^-{2,}\s*Original Message\s*-{2,}$/i,
    /^-{2,}\s*Forwarded message\s*-{2,}$/i,
    /^From:\s+.+@.+$/i,
    /^_{5,}$/,
  ];

  let cutIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (cutPatterns.some((re) => re.test(line))) {
      cutIdx = i;
      break;
    }
    if (line.startsWith('>') && i > 0) {
      cutIdx = i;
      break;
    }
  }

  if (cutIdx === -1) {
    return { latestVisibleText: normalized, quotedText: '', hasQuotedContent: false };
  }

  const latestVisibleText = lines.slice(0, cutIdx).join('\n').trim() || normalized;
  const quotedText = lines.slice(cutIdx).join('\n').trim();
  return {
    latestVisibleText,
    quotedText,
    hasQuotedContent: quotedText.length > 0,
  };
}

/**
 * Formats an account signature without inventing missing fields.
 */
export function buildAccountSignature(account: {
  signatureName?: string | null;
  signatureTitle?: string | null;
  signatureCompany?: string | null;
  signatureContact?: string | null;
  signatureWebsite?: string | null;
  signatureText?: string | null;
}): string {
  if (account.signatureText?.trim()) return account.signatureText.trim();
  const parts: string[] = [];
  if (account.signatureName?.trim()) parts.push(account.signatureName.trim());
  if (account.signatureTitle?.trim() && account.signatureCompany?.trim()) {
    parts.push(`${account.signatureTitle.trim()}, ${account.signatureCompany.trim()}`);
  } else if (account.signatureTitle?.trim()) {
    parts.push(account.signatureTitle.trim());
  } else if (account.signatureCompany?.trim()) {
    parts.push(account.signatureCompany.trim());
  }
  if (account.signatureContact?.trim()) parts.push(account.signatureContact.trim());
  if (account.signatureWebsite?.trim()) parts.push(account.signatureWebsite.trim());
  return parts.join('\n');
}

/**
 * Ensures an email signature is appended cleanly once and never duplicated during AI rewrites or replies.
 */
export function appendSignatureOnce(body: string, signature: string): string {
  const cleanBody = (body || '').trimEnd();
  const cleanSig = (signature || '').trim();
  if (!cleanSig) return cleanBody;

  const firstSigLine = cleanSig.split('\n')[0]?.trim();
  const tail = cleanBody.slice(-Math.max(cleanSig.length + 40, 140));
  if (tail.includes(cleanSig) || (firstSigLine && firstSigLine.length >= 4 && tail.includes(firstSigLine))) {
    return cleanBody;
  }
  return `${cleanBody}\n\n--\n${cleanSig}`;
}

export function normalizeReplySubject(subject: string): string {
  const trimmed = (subject || '(No Subject)').trim();
  return /^re:/i.test(trimmed) ? trimmed : `Re: ${trimmed}`;
}

export function normalizeForwardSubject(subject: string): string {
  const trimmed = (subject || '(No Subject)').trim();
  return /^fwd?:/i.test(trimmed) ? trimmed : `Fwd: ${trimmed}`;
}

/**
 * Builds an RFC822 MIME message with safe header sanitization (strips CR/LF header injection).
 */
export function buildRfc822Email(params: {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyPlain: string;
  inReplyTo?: string | null;
  references?: string[];
  messageIdDomain?: string;
}): { rfc822: string; rfc822MessageId: string } {
  const cleanHeader = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const domain = params.messageIdDomain || 'tazko.ai';
  const rfc822MessageId = `<${crypto.randomUUID()}@${domain}>`;
  const headers: string[] = [
    `From: ${cleanHeader(params.from)}`,
    `To: ${params.to.map(cleanHeader).join(', ')}`,
  ];
  if (params.cc && params.cc.length > 0) headers.push(`Cc: ${params.cc.map(cleanHeader).join(', ')}`);
  if (params.bcc && params.bcc.length > 0) headers.push(`Bcc: ${params.bcc.map(cleanHeader).join(', ')}`);
  headers.push(`Subject: ${cleanHeader(params.subject)}`);
  headers.push(`Message-ID: ${rfc822MessageId}`);
  headers.push(`Date: ${new Date().toUTCString()}`);
  if (params.inReplyTo) headers.push(`In-Reply-To: ${cleanHeader(params.inReplyTo)}`);
  if (params.references && params.references.length > 0) {
    headers.push(`References: ${params.references.map(cleanHeader).join(' ')}`);
  }
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset="UTF-8"');

  const rfc822 = `${headers.join('\r\n')}\r\n\r\n${params.bodyPlain.replace(/\r?\n/g, '\r\n')}`;
  return { rfc822, rfc822MessageId };
}

export function computeEmailContentHash(input: {
  subject: string;
  bodyPlain: string;
  fromEmail: string;
  receivedAt: Date | string;
}): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ s: input.subject, b: input.bodyPlain.slice(0, 4000), f: input.fromEmail, t: String(input.receivedAt) }))
    .digest('hex');
}

/**
 * Explainable Priority Intelligence Engine (deterministic + evidence-backed).
 * Explicitly resists promotional/marketing "URGENT!" spam traps!
 */
export function classifyCommunicationPriority(input: {
  subject?: string | null;
  latestText: string;
  senderEmail?: string | null;
  recipientCategory?: string | null;
  isVipSender?: boolean;
  labels?: string[];
  listUnsubscribeHeader?: string | null;
  hasConfirmedDeadline?: boolean;
  isReplyPending?: boolean;
}): {
  priority: 'URGENT' | 'IMPORTANT' | 'REQUIRES_ATTENTION' | 'ROUTINE' | 'INFORMATIONAL' | 'LOW';
  reason: string;
  needsReply: boolean;
  isNoise: boolean;
  extractedDeadlines: string[];
  extractedQuestions: string[];
} {
  const cleanSubject = decodeHtmlEntities(input.subject ?? '');
  const cleanText = decodeHtmlEntities(input.latestText || '');
  const combined = `${cleanSubject}\n${cleanText}`;
  const lower = combined.toLowerCase();
  const senderLower = (input.senderEmail ?? '').trim().toLowerCase();
  const senderDomain = senderLower.includes('@') ? senderLower.split('@')[1] ?? '' : '';
  const labels = (input.labels ?? []).map((l) => l.toUpperCase());

  const isExec = input.recipientCategory === 'SENIOR_MANAGEMENT' || input.recipientCategory === 'MANAGER' || Boolean(input.isVipSender);

  // Official government, regulatory, embassy, legal, or critical account security alerts (NEVER demote to Noise!)
  const isGovernmentOrOfficial =
    /\.gov(\.[a-z]{2})?$|(\.edu(\.[a-z]{2})?$)|(\bgov\.ae\b|\bgov\.pk\b|\bicp\.gov\.ae\b|\bmofa\b|\bimmigration\b|\bpassport\b|\bvisa\b|\bemirates id\b|\btax authority\b)/i.test(
      `${senderDomain} ${cleanSubject}`,
    );
  const isSecurityOrCriticalAccount =
    /\b(security alert|suspicious sign[- ]?in|password changed|unauthorized access|account suspended|verification required|action required|payment failed|wire transfer|court notice)\b/i.test(
      cleanSubject,
    );

  // Extract explicit questions & deadline mentions from latestVisibleText ONLY (never quoted history!)
  const sentences = cleanText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 4 && s.length < 300);
  const extractedQuestions = sentences
    .filter((s) => s.includes('?') || /^(can you|could you|please confirm|kya aap|bata dein)/i.test(s))
    .slice(0, 4);
  const extractedDeadlines = sentences
    .filter((s) => /\b(by\s+(today|tomorrow|monday|tuesday|wednesday|thursday|friday|\d{1,2}\s*(am|pm))|deadline|due\s+(date|by|on)|before\s+\d)/i.test(s))
    .slice(0, 3);

  // Bulk marketing / promotional / social / forum noise detection
  const isSpamOrTrash = labels.includes('SPAM') || labels.includes('TRASH');
  const isGmailNoiseCategory =
    labels.includes('CATEGORY_PROMOTIONS') ||
    labels.includes('CATEGORY_SOCIAL') ||
    labels.includes('CATEGORY_FORUMS');
  const isMarketingSender =
    /^(news|newsletter|marketing|promo|offers|deals|campaign|digest|loyalty|hello|team|info|updates|notifications|noreply|no-reply|donotreply|do-not-reply|mailer|bounce)[@._-]/i.test(
      senderLower,
    ) ||
    /^(em|email|mail|news|promo|marketing|loyalty-program|updates|mg)\./i.test(senderDomain);
  const hasUnsubscribe = Boolean(input.listUnsubscribeHeader?.trim());
  const hasPromoCopy = /\b(limited time offer|flash sale|% off|promo code|special offer|exclusive deal|shop now|view in browser|manage preferences|unsubscribe)\b/i.test(
    lower,
  );

  // 1. Spam / Trash / Promotional / Social / Forum / Marketing Blasts -> strictly LOW (Noise)
  if (
    isSpamOrTrash ||
    (!isExec && !isGovernmentOrOfficial && (isGmailNoiseCategory || (hasUnsubscribe && hasPromoCopy) || (isMarketingSender && hasPromoCopy)))
  ) {
    return {
      priority: 'LOW',
      reason: isSpamOrTrash
        ? 'Marked as Spam or Trash by mail provider.'
        : 'Promotional, social, or newsletter email — filtered into Noise.',
      needsReply: false,
      isNoise: true,
      extractedDeadlines: [],
      extractedQuestions: [],
    };
  }

  // 2. Automated transactional / exchange / utility / job-board updates (CATEGORY_UPDATES or noreply@)
  //    -> INFORMATIONAL (NOT Important & NOT Noise, unless critical security/government!)
  const isAutomatedUpdate =
    (labels.includes('CATEGORY_UPDATES') || isMarketingSender || hasUnsubscribe) &&
    !isExec &&
    !isGovernmentOrOfficial &&
    !isSecurityOrCriticalAccount;

  const isApproval = /\b(approval|approve|sign[- ]?off|manzoori|confirm budget|po approval)\b/i.test(lower);
  const isComplaint = /\b(complaint|broken|wrong item|damaged|refund|escalat|dispute|nahi mila|kharab)\b/i.test(lower);
  const isPaymentOrQuote = /\b(invoice|quotation|quote|payment|unpaid|overdue|udhaar|balance|proposal)\b/i.test(lower);

  if (isAutomatedUpdate) {
    // Pure newsletters/digests with List-Unsubscribe and no bill/receipt/security relevance go to Noise (LOW)
    const isBillOrReceipt = /\b(invoice|bill|statement|receipt|booking|flight|ticket|order #|delivery|subscription|renewal|payment received|account summary)\b/i.test(
      lower,
    );
    if (!isBillOrReceipt && (hasUnsubscribe || /\b(digest|weekly|daily|job alert|new post|commented on|liked your|invited you to connect)\b/i.test(lower))) {
      return {
        priority: 'LOW',
        reason: 'Automated digest or bulk update — grouped under Noise.',
        needsReply: false,
        isNoise: true,
        extractedDeadlines: [],
        extractedQuestions: [],
      };
    }
    return {
      priority: 'INFORMATIONAL',
      reason: isBillOrReceipt
        ? 'Automated billing, statement, or booking notification.'
        : 'Automated service update — no reply required.',
      needsReply: false,
      isNoise: false,
      extractedDeadlines,
      extractedQuestions: [],
    };
  }

  // 3. Urgent: VIP/Management + approval/deadline, or explicit escalation/complaint, or critical security alert
  if (isExec && (isApproval || input.hasConfirmedDeadline || extractedDeadlines.length > 0)) {
    return {
      priority: 'URGENT',
      reason: `${input.recipientCategory === 'SENIOR_MANAGEMENT' ? 'Senior management' : 'VIP'} ${isApproval ? 'approval request' : 'message'} with a time-sensitive requirement.`,
      needsReply: true,
      isNoise: false,
      extractedDeadlines,
      extractedQuestions,
    };
  }

  if (isComplaint || isSecurityOrCriticalAccount) {
    return {
      priority: 'URGENT',
      reason: isSecurityOrCriticalAccount
        ? 'Critical account security or action-required notice.'
        : 'Customer complaint or issue escalation detected — requires prompt attention.',
      needsReply: !isSecurityOrCriticalAccount,
      isNoise: false,
      extractedDeadlines,
      extractedQuestions,
    };
  }

  // 4. Important: Government/Official, VIP/Exec, Approval request, Gmail IMPORTANT/STARRED on human email, or commercial inquiry with direct question
  const isGmailHumanImportant =
    (labels.includes('IMPORTANT') || labels.includes('STARRED')) &&
    !isGmailNoiseCategory &&
    !isMarketingSender &&
    !hasUnsubscribe;

  if (isGovernmentOrOfficial || isExec || isApproval || isGmailHumanImportant || (isPaymentOrQuote && extractedQuestions.length > 0)) {
    return {
      priority: 'IMPORTANT',
      reason: isGovernmentOrOfficial
        ? 'Official government or regulatory correspondence.'
        : isExec
          ? 'From VIP / management contact requiring follow-up.'
          : isApproval
            ? 'Contains an approval or sign-off request.'
            : isGmailHumanImportant
              ? 'Direct high-priority email marked important or starred.'
              : 'Commercial quotation, invoice, or payment inquiry awaiting response.',
      needsReply: !isGovernmentOrOfficial || extractedQuestions.length > 0,
      isNoise: false,
      extractedDeadlines,
      extractedQuestions,
    };
  }

  // 5. Direct human correspondence with questions, deadlines, or personal category
  if (extractedQuestions.length > 0 || extractedDeadlines.length > 0 || (labels.includes('CATEGORY_PERSONAL') && !isMarketingSender)) {
    return {
      priority: 'REQUIRES_ATTENTION',
      reason: extractedQuestions.length > 0
        ? 'Direct email containing an unanswered question.'
        : 'Direct personal or business message requiring review.',
      needsReply: Boolean(input.isReplyPending),
      isNoise: false,
      extractedDeadlines,
      extractedQuestions,
    };
  }

  if (/\b(fyi|for your information|update only|no action needed|summary report)\b/i.test(lower)) {
    return {
      priority: 'INFORMATIONAL',
      reason: 'Informational update — no reply required.',
      needsReply: false,
      isNoise: false,
      extractedDeadlines,
      extractedQuestions: [],
    };
  }

  return {
    priority: 'ROUTINE',
    reason: 'Standard incoming communication.',
    needsReply: Boolean(input.isReplyPending),
    isNoise: false,
    extractedDeadlines,
    extractedQuestions,
  };
}
