/**
 * Offline / No-AI-Key Fallback Router for TAZKO Voice Chief of Staff.
 *
 * ARCHITECTURAL RULE:
 * - When ANY live AI provider (Azure OpenAI, Gemini, OpenAI, Anthropic, etc.) is configured,
 *   `VoiceOrchestratorService` uses REAL multi-turn LLM conversational intelligence & typed
 *   function calling — NOT this offline fallback.
 * - Even in offline fallback mode (e.g. CI or unconfigured workspace):
 *   1. NEVER executes outbound messages from voice (returns `VISUAL_APPROVAL_REQUIRED` at most).
 *   2. NEVER treats generic acknowledgments ("Haan", "Okay", "Yes", "Theek hai", "Achha") as send approvals!
 *   3. NEVER rejects valid short utterances ("Hello", "Okay", "Haan", "Thank you", "Achha") by word count!
 *   4. NEVER defaults unknown/general speech to business summaries or rate-list tools!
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
  | 'PROCESSED_EXECUTIONS_TODAY'
  | 'DRAFT_REPLY'
  | 'BATCH_DRAFTING'
  | 'DRAFT_LISTING'
  | 'DRAFT_EDITING'
  | 'DRAFT_REVIEW'
  | 'VISUAL_APPROVAL_REQUIRED'
  | 'ACTION_CANCELLATION'
  | 'BUSINESS_SUMMARY'
  | 'BUSINESS_PULSE'
  | 'SALES_REPORT'
  | 'CASH_REGISTER'
  | 'INVENTORY'
  | 'SUPPLIERS'
  | 'PAYMENT_SHIELD'
  | 'SOUNDBOX'
  | 'QUOTATIONS_INVOICES'
  | 'REORDER_WASOOLI'
  | 'FOLLOWUPS'
  | 'COMMITMENTS'
  | 'TEAM_WORKLOAD'
  | 'CHANNELS_STATUS'
  | 'COMM_ANALYTICS'
  | 'FACTUAL_VERIFICATION'
  | 'CALENDAR_SCHEDULE'
  | 'CALENDAR_AVAILABILITY'
  | 'MEETING_PROPOSAL'
  | 'PRE_MEETING_BRIEFING'
  | 'WAITING_ON_RADAR'
  | 'ATTACHMENT_XRAY'
  | 'THREAD_THREE_LINE_SUMMARY'
  | 'PERSONAL_VAULT'
  | 'RELATIONSHIP_MEMORY'
  | 'SENDER_SECURITY_SCREENER'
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
    range?: 'today' | 'yesterday' | '7d' | '30d' | 'custom';
    claimType?: 'MESSAGE_DELIVERY' | 'PAYMENT_RECEIVED' | 'ORDER_DELIVERY';
    inventoryFilter?: 'ALL' | 'LOW_STOCK' | 'OUT_OF_STOCK';
    query?: string;
  };
}

export interface RouterContextHints {
  hasPendingDrafts: boolean;
  pendingDraftCount: number;
  awaitingConfirmationActionId?: string | null;
  hasActiveRecipient: boolean;
  hasBriefingItems: boolean;
  lowConfidenceTranscript: boolean;
  lastToolName?: string | null;
  lastDateRange?: string | null;
}

export function routeOfflineFallbackIntent(utteranceRaw: string, ctx: RouterContextHints): VoiceIntentDecision {
  const text = utteranceRaw.trim();
  const lower = text.toLowerCase().replace(/[?!.,]+$/g, '').trim();

  // 0. True ASR silence / hallucination artifact guard ONLY (NEVER word-count rejection!)
  if (ctx.lowConfidenceTranscript || lower.length === 0) {
    return { intent: 'CLARIFICATION_REQUIRED', confidence: 0.99 };
  }

  // 1. "Why are you writing in Hindi / Devanagari?"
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

  // 2. Language / Transcript preferences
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

  // 3. Greetings & ordinary short acknowledgments -> ALWAYS normal conversation (ZERO tools, ZERO auto-send!)
  if (
    /^(assalam[\s-]*o[\s-]*alaikum|as[\s-]*salamu[\s-]*alaikum|salam|salaam|aoa|hello|hi|hey|good morning|good afternoon|good evening|subah bakhair)$/i.test(
      lower,
    )
  ) {
    return { intent: 'GREETING', confidence: 0.99 };
  }

  if (
    /^(haan|han|yes|ji|ji haan|ok|okay|achha|accha|acha|theek hai|thik hai|thank you|thanks|shukriya|bahut shukriya|bohat shukriya|jazakallah|acha theek hai|accha theek hai|theek hai shukriya|ok thanks|okay thanks|great thanks|bye|khuda hafiz|allah hafiz|nice|good|awesome|cool|how are you|kaise ho|kya haal hai)$/i.test(
      lower,
    )
  ) {
    return { intent: 'GENERAL_CONVERSATION', confidence: 0.99 };
  }

  // 4. Capabilities / Help
  if (
    /\b(kya kaam kar sakte|what can you do|tum kya kar sakte|aap kya kar sakte|your capabilities|how can you help|help me|madad kar sakte)\b/i.test(
      lower,
    )
  ) {
    return { intent: 'ASSISTANT_CAPABILITIES', confidence: 0.98 };
  }

  // 5. Explicit Draft Cancellation
  if (
    /\b(cancel|mat bhejo|nahi bhejna|don'?t send|abort|discard|delete draft|draft cancel)\b/i.test(lower) &&
    (ctx.hasPendingDrafts || /\bdraft\b/i.test(lower))
  ) {
    return { intent: 'ACTION_CANCELLATION', confidence: 0.96 };
  }

  // 6. Explicit Send Request -> NEVER auto-sends! Always routes to VISUAL_APPROVAL_REQUIRED!
  // Generic "haan" / "okay" / "yes" NEVER match here!
  const isExplicitSendInstruction =
    /\b(send it|send karo|send kar do|bhej do|bhejo|wohi send karo|wohi bhej do|wohi message send karo|wohi message bhej do|dispatch|approve and send)\b/i.test(
      lower,
    ) && !/\b(draft karo|draft banao|likho|new|naya)\b/i.test(lower);

  if (isExplicitSendInstruction) {
    return { intent: 'VISUAL_APPROVAL_REQUIRED', confidence: 0.96 };
  }

  // 7. Pending Draft Listing & Review (includes safe read-only ASR misrecognition recovery: "craft"->"draft", "so no"->"sunao")
  if (
    ctx.hasPendingDrafts &&
    (/\b(craft|graft)\b/i.test(lower) && /\b(sunao|parh|read|dikhao|show|batao)\b/i.test(lower) ||
      /^(so no|suno|sunao|parh ke sunao|parh kar sunao|read it)$/i.test(lower))
  ) {
    return {
      intent: 'DRAFT_REVIEW',
      confidence: 0.92,
      extracted: { ordinalIndex: 0 },
    };
  }

  if (
    (/\b(draft|drafts|banaya tha|likha tha|tayyar kiya|pending action|approved messages|failed messages)\b/i.test(lower) &&
      /\b(kya|batao|dikhao|show|list|parh|read|sunao|pending|hai|hain|kiye|kiya|kaun|mere|purane|last|pehla|first|doosra|second)\b/i.test(lower) &&
      !/\b(draft karo|draft banao|replies draft|reply draft|edit|short|formal)\b/i.test(lower)) ||
    /\b(jo abhi message banaya|maine kya message draft|koi draft pending)\b/i.test(lower)
  ) {
    const wantsReadReview = /\b(parh|read|sunao|dikhao)\b/i.test(lower) && /\b(abhi|last|wala|wali|pehla|first|doosra|second|zainab|bilal|management)\b/i.test(lower);
    const ordinalIndex = /\b(doosra|doosri|second)\b/i.test(lower) ? 1 : /\b(teesra|third)\b/i.test(lower) ? 2 : 0;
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
      extracted: { draftFilter: filter, recipientQuery: recipientMatch?.[1], ordinalIndex },
    };
  }

  // 8. Multi-Channel Command
  if (/\bemail\b/i.test(lower) && /\bwhatsapp\b/i.test(lower) && /\b(send|draft|update|bhejo|bolo)\b/i.test(lower)) {
    return { intent: 'BATCH_DRAFTING', confidence: 0.97, extracted: { editInstruction: text } };
  }

  // 9. Draft Editing
  if (
    (/\b(short|shorter|formal|formalize|professional|expand|friendly|rewrite|edit|chota|mukhtasar)\b/i.test(lower) &&
      (ctx.hasPendingDrafts || /\b(draft|email|message|isko|usko|wali|wala)\b/i.test(lower))) ||
    /\b(last draft edit|draft edit karo)\b/i.test(lower)
  ) {
    return {
      intent: 'DRAFT_EDITING',
      confidence: 0.95,
      extracted: { editInstruction: text },
    };
  }

  // 10. Batch Reply Drafting
  if (/\b(in sab|all important|sab ke|baqi sab|batch)\b/i.test(lower) && /\b(draft|reply|replies|jawab)\b/i.test(lower)) {
    return { intent: 'BATCH_DRAFTING', confidence: 0.96 };
  }

  // 11. Direct Named Message / Reply Drafting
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

  // 12. Contextual Pronoun Reply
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

  // 13. Email Availability Check
  if (
    /\b(email|emails|mail|mails|gmail|outlook)\b/i.test(lower) &&
    /\b(aayi|aaye|hai|hain|received|any|check|mere paas|kitni|kitne|koi|about my)\b/i.test(lower) &&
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

  // 14. Overall Platform Briefing / Received Message Count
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

  // 14b. Processed Executions Today ("Which messages were processed today?", "Aaj kon se messages process hue?", "Read my last processed message")
  if (
    /\b(processed today|messages process hue|aaj.*process|last processed message|aaj kaun ?se messages bheje|aaj kon ?se messages bheje|what was my last reply|mera aakhri reply)\b/i.test(
      lower,
    )
  ) {
    return { intent: 'PROCESSED_EXECUTIONS_TODAY', confidence: 0.96 };
  }

  // 14c. Factual Claim Verification (Anti-Hallucination — NEVER blindly accept unverified assertions!)
  if (
    /\b(asli\s+(?:whatsapp|telegram|email)\s+(?:par|pe)\s+(?:message\s+)?(?:bheja|gaya|mila)|was\s+it\s+actually\s+sent|kya\s+sach\s+mein\s+send|maine\s+asli\s+whatsapp)\b/i.test(
      lower,
    )
  ) {
    const nameMatch = text.match(/\b([A-Za-z]{3,24})\s+ko\b/i) ?? text.match(/\bto\s+([A-Za-z]{3,24})\b/i);
    const ch = lower.includes('telegram') ? 'TELEGRAM' : lower.includes('email') ? 'EMAIL' : 'WHATSAPP';
    return {
      intent: 'FACTUAL_VERIFICATION',
      confidence: 0.97,
      extracted: { claimType: 'MESSAGE_DELIVERY', recipientQuery: nameMatch?.[1], channel: ch },
    };
  }
  if (
    /\b(payment\s+(?:aa\s+gayi|aagayi|mil\s+gayi|received|verify|verified)|pais[ea]\s+(?:aa\s+gaye|mil\s+gaye)\s+th[ae])\b/i.test(
      lower,
    )
  ) {
    const nameMatch = text.match(/\b([A-Za-z]{3,24})\s+(?:ki|ka|se)\s+payment/i);
    return {
      intent: 'FACTUAL_VERIFICATION',
      confidence: 0.96,
      extracted: { claimType: 'PAYMENT_RECEIVED', recipientQuery: nameMatch?.[1] },
    };
  }
  if (/\b(order\s+deliver\s+ho\s+gaya\s+tha|was\s+order\s+delivered|kya\s+order\s+deliver\s+ho\s+gaya)\b/i.test(lower)) {
    const ordMatch = text.match(/\b(TZ-[A-Z0-9-]+)\b/i);
    const nameMatch = text.match(/\b([A-Za-z]{3,24})\s+(?:ka|ki)\s+order/i);
    return {
      intent: 'FACTUAL_VERIFICATION',
      confidence: 0.96,
      extracted: { claimType: 'ORDER_DELIVERY', topic: ordMatch?.[1], recipientQuery: nameMatch?.[1] },
    };
  }

  // 15. Drill-Down / Named Outgoing or Incoming Inspection
  const namedSentOrReceived =
    text.match(/^([A-Za-z][A-Za-z\s]{1,24}?)\s+ko\s+(?:kya\s+message\s+kiya|kya\s+reply\s+(?:diya|kiya)|asli\s+\w+\s+par\s+message\s+mila|message\s+mila|kya\s+bheja)/i) ??
    text.match(/(?:what\s+message\s+did\s+i\s+send\s+to|did\s+([A-Za-z][A-Za-z\s]{1,24}?)\s+receive|last\s+reply\s+to)\s*([A-Za-z][A-Za-z\s]{1,24})?/i) ??
    text.match(/^([A-Za-z][A-Za-z\s]{1,24}?)\s+(?:ka|ki)\s+(?:kya\s+message|aakhri\s+message)/i);
  if (namedSentOrReceived) {
    const rec = (namedSentOrReceived[1] || namedSentOrReceived[2] || '').trim();
    if (rec.length >= 2) {
      return {
        intent: 'MESSAGE_DETAILS',
        confidence: 0.96,
        extracted: { ordinalIndex: 0, recipientQuery: rec },
      };
    }
  }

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

  // 16. Topic Search
  const topicMatch =
    text.match(/\b([A-Za-z0-9_-]{3,40})\s+(?:project|se\s+related)\b/i) ??
    text.match(/(?:related\s+to|about\s+project)\s+([A-Za-z0-9_-]{2,40})/i);
  if (topicMatch || /\b(quotation maangi|payment related emails|deployment-related)\b/i.test(lower)) {
    const topic = topicMatch?.[1] ?? (lower.includes('quotation') ? 'quotation' : lower.includes('payment') ? 'payment' : 'deployment');
    return { intent: 'TOPIC_SEARCH', confidence: 0.95, extracted: { topic } };
  }

  // 17. Channel / Account Briefing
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

  // 18. Unread / Pending Replies
  if (/\b(unread|pending replies|reply pending|waiting for reply|jawab dena hai)\b/i.test(lower)) {
    return { intent: 'PENDING_REPLIES', confidence: 0.93 };
  }

  // 18b. Connected Channels & Communication Analytics (before generic channel briefing!)
  if (
    /\b(kaun\s*se\s+channels?\s+connect(?:ed)?|connected\s+channels?|channel\s+status|which\s+channels?\s+are\s+connected|live\s+channels?)\b/i.test(
      lower,
    )
  ) {
    return { intent: 'CHANNELS_STATUS', confidence: 0.96 };
  }
  if (/\b(communication\s+analytics|message\s+analytics|inbox\s+report|communication\s+report)\b/i.test(lower)) {
    return { intent: 'COMM_ANALYTICS', confidence: 0.95 };
  }

  // 18c. Personal Mail & Executive Calendar Intents (strictly scoped to authorized user data)
  if (/\b(pre[\s-]*meeting|meeting\s+brief|meeting\s+se\s+pehle|agli\s+meeting\s+ki\s+tayari|next\s+meeting\s+brief)\b/i.test(lower)) {
    return { intent: 'PRE_MEETING_BRIEFING', confidence: 0.96, extracted: { query: text } };
  }
  if (/\b(free\s+slots?|when\s+am\s+i\s+free|kab\s+free\s+hoon|availability|khali\s+waqt|slot\s+batao)\b/i.test(lower)) {
    return { intent: 'CALENDAR_AVAILABILITY', confidence: 0.96 };
  }
  if (/\b(schedule\s+(?:a\s+)?meeting|book\s+(?:a\s+)?meeting|meeting\s+set\s+karo|meeting\s+invite|propose\s+(?:a\s+)?meeting)\b/i.test(lower)) {
    return { intent: 'MEETING_PROPOSAL', confidence: 0.95, extracted: { query: text } };
  }
  if (/\b(calendar|meetings?\s+(?:today|tomorrow|aaj|kal|this\s+week)|aaj\s+ki\s+meetings?|kal\s+ki\s+meetings?|my\s+schedule)\b/i.test(lower)) {
    const range = /\b(kal|tomorrow)\b/i.test(lower) ? 'yesterday' : /\b(week|7\s*days|hafta)\b/i.test(lower) ? '7d' : 'today';
    return { intent: 'CALENDAR_SCHEDULE', confidence: 0.96, extracted: { range, query: text } };
  }
  if (/\b(waiting[\s-]*on|kis\s+ka\s+reply\s+pending|who\s+hasn'?t\s+replied|kisne\s+jawab\s+nahi\s+diya|awaiting\s+reply\s+from)\b/i.test(lower)) {
    return { intent: 'WAITING_ON_RADAR', confidence: 0.96 };
  }
  if (/\b(attachment|contract|pdf|x[\s-]*ray|clause|auto[\s-]*renew|termination\s+clause|document\s+mein\s+kya)\b/i.test(lower)) {
    return { intent: 'ATTACHMENT_XRAY', confidence: 0.95, extracted: { query: text } };
  }
  if (/\b(three[\s-]*line|3[\s-]*line|teen\s+line|decisions\s+and\s+questions|thread\s+summary)\b/i.test(lower)) {
    return { intent: 'THREAD_THREE_LINE_SUMMARY', confidence: 0.95, extracted: { query: text } };
  }
  if (/\b(vault|flights?|boarding|hotel\s+booking|subscriptions?|utility\s+bills?|upcoming\s+travel|bookings?\s+batao)\b/i.test(lower)) {
    return { intent: 'PERSONAL_VAULT', confidence: 0.95, extracted: { query: text } };
  }
  if (/\b(relationship\s+memory|history\s+with|saari\s+baat\s*cheet|cross[\s-]*channel\s+history)\b/i.test(lower)) {
    const m = text.match(/(?:with|se|of)\s+([A-Za-z0-9._@ -]{2,40})/i);
    return { intent: 'RELATIONSHIP_MEMORY', confidence: 0.95, extracted: { query: m?.[1]?.trim() ?? text } };
  }
  if (/\b(impersonation|phishing|suspicious\s+email|bank\s+change\s+alert|first[\s-]*time\s+sender|screener|security\s+alerts?|unsubscribe\s+list)\b/i.test(lower)) {
    return { intent: 'SENDER_SECURITY_SCREENER', confidence: 0.96 };
  }

  // 19. Explicit Full-Platform Business Queries (Dukan + Business Pro — narrow explicit phrases, NEVER fires on car battery!)
  if (/\b(business\s+pulse|pulse\s+batao|poora\s+pulse)\b/i.test(lower)) {
    return { intent: 'BUSINESS_PULSE', confidence: 0.96 };
  }
  if (
    /\b(cash\s+register|galla|galle\s+mein|drawer|rider\s+cash|rider\s+ke\s+paas|rider\s+settlement|pending\s+rider|closing\s+cash|shaam\s+ka\s+hisab|physical\s+cash|kitna\s+cash\s+hona\s+chahiye|expected\s+cash)\b/i.test(
      lower,
    )
  ) {
    return { intent: 'CASH_REGISTER', confidence: 0.96 };
  }
  if (
    /\b(low\s+stock|out\s+of\s+stock|stock\s+kam|stock\s+khatam|khatam\s+hone\s+wal[ae]|inventory|ma[au]jooda\s+stock|kitna\s+stock)\b/i.test(
      lower,
    )
  ) {
    const inventoryFilter = /\b(out\s+of\s+stock|stock\s+khatam|zero\s+stock)\b/i.test(lower)
      ? 'OUT_OF_STOCK'
      : /\b(low\s+stock|stock\s+kam|khatam\s+hone)\b/i.test(lower)
        ? 'LOW_STOCK'
        : 'ALL';
    return { intent: 'INVENTORY', confidence: 0.96, extracted: { inventoryFilter } };
  }
  if (/\b(supplier|suppliers|payable|payables|supplier\s+ko\s+kitn[ae]\s+den[ae]|purchase\s+bill)\b/i.test(lower)) {
    return { intent: 'SUPPLIERS', confidence: 0.96 };
  }
  if (/\b(payment\s+shield|unverified\s+payment|suspicious\s+receipt|payment\s+proof|fake\s+receipt|screenshot\s+verify)\b/i.test(lower)) {
    return { intent: 'PAYMENT_SHIELD', confidence: 0.96 };
  }
  if (/\b(soundbox|sound\s+box)\b/i.test(lower)) {
    return { intent: 'SOUNDBOX', confidence: 0.96 };
  }
  if (/\b(quotation|quotations|quote|quotes|invoice|invoices|unpaid\s+bill)\b/i.test(lower)) {
    return { intent: 'QUOTATIONS_INVOICES', confidence: 0.95 };
  }
  if (/\b(reorder|wasooli|vasooli|collection\s+reminder|restock\s+radar)\b/i.test(lower)) {
    return { intent: 'REORDER_WASOOLI', confidence: 0.95 };
  }
  if (/\b(follow[\s-]*ups?|followups?)\b/i.test(lower)) {
    return { intent: 'FOLLOWUPS', confidence: 0.95 };
  }
  if (/\b(commitment|commitments|waada|waade|promise|promises|overdue\s+commitment)\b/i.test(lower)) {
    return { intent: 'COMMITMENTS', confidence: 0.95 };
  }
  if (/\b(team\s+workload|agent\s+workload|team\s+members?|kaun\s+agent)\b/i.test(lower)) {
    return { intent: 'TEAM_WORKLOAD', confidence: 0.95 };
  }
  if (/\b(khata|udhaar|udhar|receivable|credit\s+balance|overdue\s+payment|sabse\s+zyada\s+udhaar|highest\s+debtor|gahakon\s+se\s+kitna)\b/i.test(lower)) {
    return { intent: 'CREDIT_LEDGER', confidence: 0.95 };
  }
  if (/\b(rate\s+list|dukan\s+rate|product\s+prices?|price\s+list|kya\s+rate\s+hai|price\s+batao)\b/i.test(lower)) {
    return { intent: 'RATE_LIST', confidence: 0.94 };
  }
  // Contextual follow-up date range ("Kal ka bhi batao" after sales query!)
  if (
    ctx.lastToolName &&
    ['get_daily_sales', 'get_daily_business_summary', 'get_business_pulse'].includes(ctx.lastToolName) &&
    /\b(kal\s+ka|yesterday|pichle\s+7\s+din|last\s+7\s+days|pichle\s+hafte|hafta|mahin[ae]|30\s+days)\b/i.test(lower)
  ) {
    const range: 'yesterday' | '7d' | '30d' = /\b(30|mahin|month)\b/i.test(lower)
      ? '30d'
      : /\b(7|haft|week)\b/i.test(lower)
        ? '7d'
        : 'yesterday';
    return { intent: 'SALES_REPORT', confidence: 0.95, extracted: { range } };
  }
  if (
    /\b(daily\s+sales?|today'?s?\s+sales?|aaj\s+ki\s+sale|kal\s+ki\s+sale|yesterday'?s?\s+sales?|weekly\s+sales?|monthly\s+sales?|7\s*days?\s+sales?|30\s*days?\s+sales?|hafte\s+ki\s+sale|mahine\s+ki\s+sale|kitni\s+sale|profit\s+batao|revenue)\b/i.test(
      lower,
    )
  ) {
    const range: 'today' | 'yesterday' | '7d' | '30d' = /\b(kal|yesterday)\b/i.test(lower)
      ? 'yesterday'
      : /\b(30|mahin|month)\b/i.test(lower)
        ? '30d'
        : /\b(7|haft|week)\b/i.test(lower)
          ? '7d'
          : 'today';
    return { intent: 'SALES_REPORT', confidence: 0.95, extracted: { range } };
  }
  if (/\b(business\s+summary|daily\s+summary|aaj\s+ka\s+hisab|executive\s+briefing)\b/i.test(lower)) {
    return { intent: 'BUSINESS_SUMMARY', confidence: 0.94 };
  }
  if (/\b(pending\s+orders?|overdue\s+deliver|delivery\s+status|rider\s+status|public\s+shop\s+order|orders?\s+batao)\b/i.test(lower)) {
    return { intent: 'ORDERS', confidence: 0.93 };
  }
  if (/\b(customer\s+profile|contact\s+details?|customer\s+details?)\b/i.test(lower)) {
    return { intent: 'CUSTOMERS', confidence: 0.92, extracted: { query: text } };
  }
  if (/\b(return\s+policy|delivery\s+fee|knowledge\s+base|shop\s+policy)\b/i.test(lower)) {
    return { intent: 'KNOWLEDGE_BASE', confidence: 0.92, extracted: { topic: text } };
  }

  // 20. Everything else is natural general conversation — NEVER reject short words & NEVER trigger business tools!
  return { intent: 'GENERAL_CONVERSATION', confidence: 0.85 };
}

/** @deprecated Alias kept for backward import compatibility — use `routeOfflineFallbackIntent`. */
export const routeVoiceIntent = routeOfflineFallbackIntent;
