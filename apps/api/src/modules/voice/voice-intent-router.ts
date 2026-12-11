/**
 * Typed Conversational Intent Router for TAZKO Voice Chief of Staff.
 *
 * CRITICAL GUARANTEE:
 * - NEVER defaults unknown, conversational, greeting, language, or low-confidence utterances
 *   to `get_daily_business_summary` or `get_pending_orders`!
 * - Resolves pronoun references ("usko", "isko", "wohi", "pehli wali", "jo abhi banaya tha")
 *   using explicit structured session memory and pending action state.
 */

export type VoiceIntent =
  | 'GREETING'
  | 'GENERAL_CONVERSATION'
  | 'ASSISTANT_CAPABILITIES'
  | 'LANGUAGE_PREFERENCE'
  | 'TRANSCRIPT_PREFERENCE'
  | 'WHY_HINDI_DIAGNOSTIC'
  | 'HELP'
  | 'OVERALL_COMMUNICATION_BRIEFING'
  | 'CHANNEL_BRIEFING'
  | 'ACCOUNT_BRIEFING'
  | 'RECEIVED_MESSAGE_COUNT'
  | 'UNREAD_MESSAGE_COUNT'
  | 'IMPORTANT_COMMUNICATIONS'
  | 'PENDING_REPLIES'
  | 'EMAIL_AVAILABILITY'
  | 'TOPIC_SEARCH'
  | 'CONTACT_SEARCH'
  | 'MESSAGE_DETAILS'
  | 'EMAIL_THREAD_DETAILS'
  | 'DRAFT_REPLY'
  | 'BATCH_DRAFTING'
  | 'DRAFT_LISTING'
  | 'DRAFT_EDITING'
  | 'DRAFT_REVIEW'
  | 'ACTION_APPROVAL'
  | 'ACTION_EXECUTION'
  | 'ACTION_CANCELLATION'
  | 'BUSINESS_SUMMARY'
  | 'ORDERS'
  | 'CUSTOMERS'
  | 'CREDIT_LEDGER'
  | 'PAYMENTS'
  | 'RATE_LIST'
  | 'KNOWLEDGE_BASE'
  | 'CLARIFICATION_REQUIRED';

export interface VoiceIntentDecision {
  intent: VoiceIntent;
  confidence: number;
  extracted?: {
    channel?: string;
    accountQuery?: string;
    topic?: string;
    recipientQuery?: string;
    messageContent?: string;
    targetScript?: 'ROMAN_URDU' | 'URDU_SCRIPT' | 'ENGLISH' | 'HINDI_SCRIPT' | 'ORIGINAL';
    targetResponseLang?: string;
    ordinalIndex?: number;
    editInstruction?: string;
    draftFilter?: 'ALL' | 'WHATSAPP' | 'EMAIL' | 'APPROVED' | 'FAILED';
  };
}

export interface RouterContextHints {
  hasPendingDrafts: boolean;
  pendingDraftCount: number;
  awaitingConfirmationActionId?: string | null;
  hasActiveRecipient: boolean;
  hasBriefingItems: boolean;
  lowConfidenceTranscript: boolean;
}

export function routeVoiceIntent(utteranceRaw: string, ctx: RouterContextHints): VoiceIntentDecision {
  const text = utteranceRaw.trim();
  const lower = text.toLowerCase().replace(/[?!.,]+$/g, '').trim();

  // 0. Low-confidence / noise guard -> NEVER trigger business tools!
  if (ctx.lowConfidenceTranscript || lower.length < 2) {
    return { intent: 'CLARIFICATION_REQUIRED', confidence: 0.99 };
  }

  // 1. "Why are you writing in Hindi / Devanagari?" diagnostic intent
  if (
    /\b(hindi|devanagari|script)\b/i.test(lower) &&
    /\b(kyun|kyu|why|likh|aa rahi|show|transcript|writing|galat|wrong)\b/i.test(lower)
  ) {
    return {
      intent: 'WHY_HINDI_DIAGNOSTIC',
      confidence: 0.98,
      extracted: { targetScript: 'ROMAN_URDU', targetResponseLang: 'ur-Latn' },
    };
  }

  // 2. Transcript & Language Preference updates (MUST persist to DB, NEVER call business summary!)
  if (
    /\b(roman urdu|urdu script|english mein|urdu mein|hindi script|original transcript)\b/i.test(lower) &&
    /\b(baat karo|bol[oa]|likho|rakho|set|switch|change|prefer|transcript|text|use|karo|kar do|mein baat|mein likh)\b/i.test(lower)
  ) {
    const wantsTranscriptOnly = /\b(likho|likh|transcript|text|meri baat)\b/i.test(lower);
    const targetScript = lower.includes('roman urdu')
      ? 'ROMAN_URDU'
      : lower.includes('urdu script')
        ? 'URDU_SCRIPT'
        : lower.includes('hindi script')
          ? 'HINDI_SCRIPT'
          : lower.includes('original transcript')
            ? 'ORIGINAL'
            : lower.includes('english')
              ? 'ENGLISH'
              : 'ROMAN_URDU';
    const targetResponseLang =
      targetScript === 'ENGLISH' ? 'en' : targetScript === 'URDU_SCRIPT' ? 'urdu_script' : 'ur-Latn';
    return {
      intent: wantsTranscriptOnly ? 'TRANSCRIPT_PREFERENCE' : 'LANGUAGE_PREFERENCE',
      confidence: 0.98,
      extracted: { targetScript, targetResponseLang },
    };
  }

  // 3. Greetings & Polite conversational acknowledgements (ZERO business tools!)
  if (
    /^(assalam[\s-]*o[\s-]*alaikum|as[\s-]*salamu[\s-]*alaikum|salam|salaam|aoa|hello|hi|hey|good morning|good afternoon|good evening|subah bakhair)$/i.test(
      lower,
    )
  ) {
    return { intent: 'GREETING', confidence: 0.99 };
  }

  if (
    /^(thank you|thanks|shukriya|bahut shukriya|bohat shukriya|jazakallah|acha theek hai|accha theek hai|theek hai shukriya|ok thanks|okay thanks|great thanks|bye|khuda hafiz|allah hafiz|nice|good|awesome|cool)$/i.test(
      lower,
    )
  ) {
    return { intent: 'GENERAL_CONVERSATION', confidence: 0.97 };
  }

  // 4. Assistant Capabilities & Help (ZERO business tools!)
  if (
    /\b(kya kaam kar sakte|what can you do|tum kya kar sakte|aap kya kar sakte|your capabilities|how can you help|help me|madad kar sakte)\b/i.test(
      lower,
    )
  ) {
    return { intent: 'ASSISTANT_CAPABILITIES', confidence: 0.98 };
  }

  // 5. Explicit Action Cancellation ("cancel kar do", "mat bhejo", "draft delete karo")
  if (
    /\b(cancel|mat bhejo|nahi bhejna|don'?t send|abort|discard|delete draft|draft cancel)\b/i.test(lower) &&
    (ctx.hasPendingDrafts || /\bdraft\b/i.test(lower))
  ) {
    return { intent: 'ACTION_CANCELLATION', confidence: 0.96 };
  }

  // 6. Explicit Pending Action Confirmation / Execution ("wohi message send karo", "haan bhej do", "send kar do", "confirm", "go ahead")
  // CRITICAL: Runs BEFORE "order" keyword matching so confirming an "order ready" WhatsApp draft NEVER calls get_pending_orders!
  const isConfirmationPhrase =
    /^(haan|han|yes|ji|ji haan|confirm|approved|approve|go ahead|send it|send karo|send kar do|bhej do|bhejo|execute karo|wohi send karo|wohi bhej do|wohi message send karo|wohi message bhej do|theek hai send karo|theek hai send kar do|theek hai bhej do|haan send kar do|haan bhej do|ji bhej do|ok send)$/i.test(
      lower,
    ) ||
    (/\b(wohi|wahi|yeh|ye|confirm|approve|execute|haan|ji)\b/i.test(lower) &&
      /\b(send|bhej|dispatch|karo|kar do)\b/i.test(lower) &&
      !/\b(draft karo|draft banao|likho|new|naya)\b/i.test(lower));

  if (isConfirmationPhrase) {
    if (ctx.awaitingConfirmationActionId || ctx.hasPendingDrafts) {
      return { intent: 'ACTION_EXECUTION', confidence: 0.97 };
    }
    // Unrelated "haan" / "theek hai" with NO pending action -> polite conversation, NOT business summary!
    if (/^(haan|han|yes|ji|theek hai|ok|okay)$/i.test(lower)) {
      return { intent: 'GENERAL_CONVERSATION', confidence: 0.9 };
    }
    return { intent: 'ACTION_EXECUTION', confidence: 0.9 };
  }

  // 7. Pending Draft Retrieval & Review ("Maine kya messages draft kiye hain?", "Zainab wala draft dikhao", "Jo abhi message banaya tha woh parh kar sunao")
  if (
    (/\b(draft|drafts|banaya tha|likha tha|tayyar kiya|pending action|approved messages|failed messages)\b/i.test(lower) &&
      /\b(kya|batao|dikhao|show|list|parh|read|sunao|pending|hai|hain|kiye|kiya|kaun|mere|purane|last)\b/i.test(lower) &&
      !/\b(draft karo|draft banao|replies draft|reply draft|edit|short|formal)\b/i.test(lower)) ||
    /\b(jo abhi message banaya|maine kya message draft|koi draft pending)\b/i.test(lower)
  ) {
    const wantsReadReview = /\b(parh|read|sunao|dikhao)\b/i.test(lower) && /\b(abhi|last|wala|wali|zainab|management)\b/i.test(lower);
    const filter: 'ALL' | 'WHATSAPP' | 'EMAIL' | 'APPROVED' | 'FAILED' = lower.includes('whatsapp')
      ? 'WHATSAPP'
      : lower.includes('email')
        ? 'EMAIL'
        : lower.includes('approved')
          ? 'APPROVED'
          : lower.includes('failed')
            ? 'FAILED'
            : 'ALL';
    const recipientMatch = text.match(/\b([A-Za-z]{3,24})\s+wal[aei]\s+draft/i);
    return {
      intent: wantsReadReview ? 'DRAFT_REVIEW' : 'DRAFT_LISTING',
      confidence: 0.96,
      extracted: { draftFilter: filter, recipientQuery: recipientMatch?.[1] },
    };
  }

  // 8. Multi-Channel Command ("Email management ... and WhatsApp technical team ...")
  // Checked BEFORE draft editing so "send a short WhatsApp update" in a multi-channel command never triggers edit!
  if (/\bemail\b/i.test(lower) && /\bwhatsapp\b/i.test(lower) && /\b(send|draft|update|bhejo|bolo)\b/i.test(lower)) {
    return { intent: 'BATCH_DRAFTING', confidence: 0.97, extracted: { editInstruction: text } };
  }

  // 9. Draft Editing ("Isko short aur formal karo", "Management wali email short karo", "Last draft edit karo")
  if (
    (/\b(short|shorter|formal|formalize|expand|friendly|rewrite|edit|chota|mukhtasar)\b/i.test(lower) &&
      (ctx.hasPendingDrafts || /\b(draft|email|message|isko|usko|wali|wala)\b/i.test(lower))) ||
    /\b(last draft edit|draft edit karo)\b/i.test(lower)
  ) {
    return {
      intent: 'DRAFT_EDITING',
      confidence: 0.95,
      extracted: { editInstruction: text },
    };
  }

  // 10. Batch Reply Drafting ("In sab ke replies draft karo", "Baqi sab ke replies")
  if (/\b(in sab|all important|sab ke|baqi sab|batch)\b/i.test(lower) && /\b(draft|reply|replies|jawab)\b/i.test(lower)) {
    return { intent: 'BATCH_DRAFTING', confidence: 0.96 };
  }

  // 11. Direct Named Message / Reply Drafting ("Zainab Ali ko bolo ke aapka saaman shaam tak ghar pohanch jayega", "Email Ahmed and tell him...")
  const directBoloMatch =
    text.match(/^([A-Za-z][A-Za-z\s]{1,30}?)\s+ko\s+(?:whatsapp\s+(?:pe|par|per)\s+|telegram\s+(?:pe|par|per)\s+)?(?:bolo|bol|bhejo|message\s+karo|keh\s+do|reply\s+karo)\s*(?:ke|kay|k|:)?\s*(.+)$/i) ??
    text.match(/^(?:whatsapp|message|reply\s+to)\s+([A-Za-z][A-Za-z\s]{1,28}?)\s+(?:that|saying|ke|:)\s*(.+)$/i);
  if (directBoloMatch && !/^(usko|isko|unhe|use)$/i.test(directBoloMatch[1]!.trim())) {
    const channel = /\btelegram\b/i.test(lower) ? 'TELEGRAM' : /\bemail\b/i.test(lower) ? 'EMAIL' : 'WHATSAPP';
    return {
      intent: 'DRAFT_REPLY',
      confidence: 0.97,
      extracted: {
        channel,
        recipientQuery: directBoloMatch[1]!.trim(),
        messageContent: directBoloMatch[2]!.trim(),
      },
    };
  }

  const directEmailMatch = text.match(/^(?:send\s+(?:an?\s+)?)?email\s+(?:to\s+)?([a-zA-Z0-9._@ -]{2,40}?)(?:\s+(?:and\s+tell\s+him|and\s+tell\s+her|saying|that|about|:)\s+)(.+)$/i);
  if (directEmailMatch) {
    return {
      intent: 'DRAFT_REPLY',
      confidence: 0.97,
      extracted: {
        channel: 'EMAIL',
        recipientQuery: directEmailMatch[1]!.trim(),
        messageContent: directEmailMatch[2]!.trim(),
      },
    };
  }

  // 12. Contextual Pronoun Reply ("Usko reply karo", "Isko reply karo", "Iska professional reply draft karo", "Usko bolo ke ...")
  const pronounReplyWithMsg = text.match(/^(?:usko|isko|use|unhe)\s+(?:whatsapp\s+(?:pe|par)\s+)?(?:bolo|reply\s+karo|bhejo|message\s+karo)\s+(?:ke|kay|that|:)\s*(.+)$/i);
  if (pronounReplyWithMsg) {
    return {
      intent: 'DRAFT_REPLY',
      confidence: 0.97,
      extracted: { messageContent: pronounReplyWithMsg[1]!.trim() },
    };
  }

  if (
    /\b(usko|isko|iska|is ka|use|this one|last message)\b/i.test(lower) &&
    /\b(reply|jawab|draft|message karo)\b/i.test(lower)
  ) {
    return { intent: 'DRAFT_REPLY', confidence: 0.96 };
  }

  // 13. Email Availability Check ("Koi email aayi hai mere paas?", "Any new emails?", "Gmail check karo")
  if (
    /\b(email|emails|mail|mails|gmail|outlook)\b/i.test(lower) &&
    /\b(aayi|aaye|hai|hain|received|any|check|mere paas|kitni|kitne|koi)\b/i.test(lower) &&
    !/\b(saare platforms|all platforms|whatsapp)\b/i.test(lower)
  ) {
    const channel = lower.includes('gmail') ? 'GMAIL' : lower.includes('outlook') ? 'OUTLOOK' : 'EMAIL';
    const accountQuery = lower.includes('company')
      ? 'company'
      : lower.includes('personal')
        ? 'personal'
        : lower.includes('sales')
          ? 'sales'
          : undefined;
    return {
      intent: accountQuery ? 'ACCOUNT_BRIEFING' : 'EMAIL_AVAILABILITY',
      confidence: 0.96,
      extracted: { channel, accountQuery },
    };
  }

  // 14. Overall Platform Briefing / Received Message Count across ALL platforms
  // Handles: "Aaj saare platforms par kitne messages aaye hain?", "Get the messages aaye hain mere paas saare platforms pe",
  // "Iske ilawa kitne messages aaye hain saare platforms se?", "Aaj ki important messages batao"
  if (
    /\b(saare platforms|all platforms|sab platforms|har platform|overall briefing|daily briefing|important messages|important emails|important communications|aaj kya important|aaj ki important|koi urgent message|what'?s important today|iske ilawa kitne messages|kitne messages aaye)\b/i.test(
      lower,
    )
  ) {
    const isCountQuery = /\b(kitne|how many|count|total)\b/i.test(lower);
    return {
      intent: isCountQuery ? 'RECEIVED_MESSAGE_COUNT' : 'OVERALL_COMMUNICATION_BRIEFING',
      confidence: 0.96,
    };
  }

  // 15. Level 3 Conversation Continuity Drill-Down ("Pehli wali detail mein batao", "Doosri email", "Zainab wala message", "Management wali")
  if (
    (/\b(pehli|first one|first email|doosri|second one|second email|teesri|third|detail mein|tell me more|parh kar sunao|read the|full thread)\b/i.test(lower) &&
      ctx.hasBriefingItems) ||
    /\b(zainab|management|ahmed|bilal)\s+wal[aei]\b/i.test(lower)
  ) {
    const ordinalIndex = /\b(doosri|second)\b/i.test(lower) ? 1 : /\b(teesri|third)\b/i.test(lower) ? 2 : 0;
    const named = text.match(/\b(zainab|management|ahmed|bilal)\b/i)?.[1];
    return {
      intent: 'MESSAGE_DETAILS',
      confidence: 0.95,
      extracted: { ordinalIndex, recipientQuery: named },
    };
  }

  // 16. Topic-Based Cross-Channel Search ("INSOCTOR project se related sab messages batao", "quotation maangi")
  const topicMatch =
    text.match(/\b([A-Za-z0-9_-]{3,40})\s+(?:project|se\s+related)\b/i) ??
    text.match(/(?:related\s+to|about\s+project)\s+([A-Za-z0-9_-]{2,40})/i);
  if (topicMatch || /\b(quotation maangi|payment related emails|deployment-related)\b/i.test(lower)) {
    const topic = topicMatch?.[1] ?? (lower.includes('quotation') ? 'quotation' : lower.includes('payment') ? 'payment' : 'deployment');
    return { intent: 'TOPIC_SEARCH', confidence: 0.95, extracted: { topic } };
  }

  // 17. Channel / Account Specific Briefing ("Mujhe WhatsApp ke messages batao", "Sirf WhatsApp ki detail batao", "Company Outlook ki emails")
  if (/\b(whatsapp|telegram|outlook|gmail|instagram|messenger|webchat)\b/i.test(lower)) {
    const channel = lower.includes('whatsapp')
      ? 'WHATSAPP'
      : lower.includes('telegram')
        ? 'TELEGRAM'
        : lower.includes('outlook')
          ? 'OUTLOOK'
          : lower.includes('gmail')
            ? 'GMAIL'
            : lower.includes('instagram')
              ? 'INSTAGRAM'
              : lower.includes('messenger')
                ? 'MESSENGER'
                : 'WEBCHAT';
    const accountQuery = lower.includes('company')
      ? 'company'
      : lower.includes('personal')
        ? 'personal'
        : lower.includes('sales')
          ? 'sales'
          : undefined;
    return {
      intent: accountQuery ? 'ACCOUNT_BRIEFING' : 'CHANNEL_BRIEFING',
      confidence: 0.95,
      extracted: { channel, accountQuery },
    };
  }

  // 18. Unread / Pending Replies queries
  if (/\b(unread|pending replies|reply pending|waiting for reply|jawab dena hai)\b/i.test(lower)) {
    return { intent: 'PENDING_REPLIES', confidence: 0.93 };
  }

  // 19. Explicit Business Queries ONLY when explicitly requested!
  if (/\b(khata|udhaar|udhar|receivable|credit balance|lena hai|baqiya|overdue payment)\b/i.test(lower)) {
    return { intent: 'CREDIT_LEDGER', confidence: 0.94 };
  }
  if (/\b(rate list|qeemat|price of|aata|chawal|oil|cheeni)\b/i.test(lower)) {
    return { intent: 'RATE_LIST', confidence: 0.93 };
  }
  if (/\b(sales|becha|bikri|revenue|kamai|daily summary|business summary|aaj ka hisab)\b/i.test(lower)) {
    return { intent: 'BUSINESS_SUMMARY', confidence: 0.93 };
  }
  if (/\b(pending orders|orders|delivery status|rider|parcel)\b/i.test(lower)) {
    return { intent: 'ORDERS', confidence: 0.92 };
  }
  if (/\b(policy|return policy|delivery fee|dha|faq|knowledge base)\b/i.test(lower)) {
    return { intent: 'KNOWLEDGE_BASE', confidence: 0.92, extracted: { topic: text } };
  }

  // 20. SAFE FALLBACK: NEVER run get_daily_business_summary on unknown speech!
  // Short ambiguous fragment -> CLARIFICATION_REQUIRED; longer conversational statement -> GENERAL_CONVERSATION
  if (text.split(/\s+/).length <= 3) {
    return { intent: 'CLARIFICATION_REQUIRED', confidence: 0.7 };
  }
  return { intent: 'GENERAL_CONVERSATION', confidence: 0.7 };
}
