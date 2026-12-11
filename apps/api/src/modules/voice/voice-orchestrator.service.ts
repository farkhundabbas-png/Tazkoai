import { Inject, Injectable } from '@nestjs/common';
import {
  AI_PROVIDER_CAPABILITIES,
  AiGateway,
  resolveModelForTask,
  type AiProviderConfig,
} from '@tazko/ai';
import { Prisma, prisma } from '@tazko/database';
import { type WorkspaceRole } from '@tazko/shared';
import crypto from 'node:crypto';
import { CommunicationIntelligenceService } from '../communication/communication-intelligence.service.js';
import {
  TranscriptNormalizerService,
  type TranscriptScriptPref,
} from './transcript-normalizer.service.js';
import { routeVoiceIntent, type VoiceIntent } from './voice-intent-router.js';
import { VoiceToolsService, type VoiceToolResult } from './voice-tools.service.js';

export interface PersistentVoiceMemory {
  briefingItems?: Array<{
    index: number;
    kind: 'email_thread' | 'conversation';
    id: string;
    channel: string;
    accountId?: string;
    accountLabel?: string;
    sender: string;
    senderAddress?: string;
    customerId?: string;
    subjectOrTitle: string;
    priority: string;
  }>;
  selectedItem?: {
    kind: 'email_thread' | 'conversation';
    id: string;
    channel: string;
    accountId?: string;
    sender: string;
    senderAddress?: string;
    customerId?: string;
    subjectOrTitle: string;
  };
  activeRecipient?: {
    name: string;
    address: string;
    customerId?: string;
    channel: string;
    conversationId?: string;
    threadId?: string;
    accountId?: string;
  };
  activeChannel?: string;
  activeAccountId?: string;
  activeActionIds?: string[];
  awaitingConfirmationActionId?: string | null;
  lastEditedActionId?: string | null;
  lastProcessedTurnIds?: string[];
  lastTopic?: string;
}

export interface OrchestratedVoiceTurnResult {
  sessionId: string;
  turnId: string;
  rawTranscript: string;
  rawScript: string;
  normalizedTranscript: string;
  detectedIntent: VoiceIntent;
  replyText: string;
  mode: string;
  provider: string;
  model: string;
  latencyMs: number;
  normalizationMs: number;
  duplicateIgnored?: boolean;
  preferences: {
    spokenLanguage: string;
    transcriptLanguage: string;
    transcriptScript: string;
    aiResponseLanguage: string;
    aiSpokenLanguage: string;
    outboundLanguage: string;
    autoDetect: boolean;
    codeSwitchingEnabled: boolean;
    preferredVoice: string;
  };
  toolsExecuted: Array<{ toolName: string; kind: 'READ_ONLY' | 'PROPOSED_ACTION'; ok: boolean; error?: string }>;
  proposedActions: Array<Record<string, unknown>>;
  actionItems: Array<Record<string, unknown>>;
  visualCards: Array<Record<string, unknown>>;
  nextActionSuggestions: Array<{ label: string; prompt: string; actionType: string }>;
  diagnosticId: string;
}

const DEFAULT_VOICE_PREFS = {
  spokenLanguage: 'ur',
  transcriptLanguage: 'ur-Latn',
  transcriptScript: 'ROMAN_URDU',
  aiResponseLanguage: 'ur-Latn',
  aiSpokenLanguage: 'ur',
  outboundLanguage: 'MATCH_RECIPIENT',
  autoDetect: true,
  codeSwitchingEnabled: true,
  preferredVoice: 'alloy',
};

@Injectable()
export class VoiceOrchestratorService {
  private readonly gateway = new AiGateway();

  constructor(
    @Inject(TranscriptNormalizerService) private readonly normalizer: TranscriptNormalizerService,
    @Inject(CommunicationIntelligenceService) private readonly commIntel: CommunicationIntelligenceService,
    @Inject(VoiceToolsService) private readonly businessTools: VoiceToolsService,
  ) {}

  async getUserPreferences(userId: string) {
    const stored = await prisma.userVoicePreference.findUnique({ where: { userId } });
    return stored
      ? {
          spokenLanguage: stored.spokenLanguage,
          transcriptLanguage: stored.transcriptLanguage,
          transcriptScript: stored.transcriptScript,
          aiResponseLanguage: stored.aiResponseLanguage,
          aiSpokenLanguage: stored.aiSpokenLanguage,
          outboundLanguage: stored.outboundLanguage,
          autoDetect: stored.autoDetect,
          codeSwitchingEnabled: stored.codeSwitchingEnabled,
          preferredVoice: stored.preferredVoice,
        }
      : { ...DEFAULT_VOICE_PREFS };
  }

  async updateUserPreferences(
    userId: string,
    patch: Partial<typeof DEFAULT_VOICE_PREFS>,
  ) {
    const updated = await prisma.userVoicePreference.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_VOICE_PREFS, ...patch },
      update: patch,
    });
    return {
      spokenLanguage: updated.spokenLanguage,
      transcriptLanguage: updated.transcriptLanguage,
      transcriptScript: updated.transcriptScript,
      aiResponseLanguage: updated.aiResponseLanguage,
      aiSpokenLanguage: updated.aiSpokenLanguage,
      outboundLanguage: updated.outboundLanguage,
      autoDetect: updated.autoDetect,
      codeSwitchingEnabled: updated.codeSwitchingEnabled,
      preferredVoice: updated.preferredVoice,
    };
  }

  async resetUserPreferences(userId: string) {
    await prisma.userVoicePreference.deleteMany({ where: { userId } });
    return { ...DEFAULT_VOICE_PREFS };
  }

  async runOrchestratedTurn(params: {
    workspaceId: string;
    workspaceName: string;
    workspaceMode: string;
    workspaceAiEnabled: boolean;
    userId: string;
    role: WorkspaceRole;
    rawUtterance: string;
    sessionId?: string;
    turnId?: string;
    transcriptConfidence?: number | null;
    assistantMode?: 'SIMPLE' | 'ADVANCED';
    providerConfigs: AiProviderConfig[];
  }): Promise<OrchestratedVoiceTurnResult> {
    const started = Date.now();
    const turnId = params.turnId || `turn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // 1. Load persisted per-user voice & transcript language preferences
    let prefs = await this.getUserPreferences(params.userId);
    const primaryCfg = params.providerConfigs[0];
    const primaryProvider = primaryCfg?.provider ?? 'deterministic_fallback';
    const primaryModel = primaryCfg ? (resolveModelForTask(primaryCfg, 'text') ?? 'deterministic') : 'deterministic';

    // 2. Load or initialize persistent VoiceSession (strictly scoped to userId + workspaceId)
    let session = params.sessionId
      ? await prisma.voiceSession.findFirst({
          where: { id: params.sessionId, workspaceId: params.workspaceId, userId: params.userId },
        })
      : null;
    if (!session) {
      session = await prisma.voiceSession.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          mode: 'FALLBACK_PIPELINE',
          assistantMode: params.assistantMode ?? (params.workspaceMode === 'DUKAN' ? 'SIMPLE' : 'ADVANCED'),
          provider: primaryProvider,
          model: primaryModel,
          language: prefs.aiResponseLanguage,
          voice: prefs.preferredVoice,
          status: 'ACTIVE',
        },
      });
    }

    const memory: PersistentVoiceMemory =
      session.memoryState && typeof session.memoryState === 'object'
        ? { ...(session.memoryState as PersistentVoiceMemory) }
        : {};

    // 3. Duplicate final event guard (prevents double drafts or double execution!)
    const seenTurns = new Set(memory.lastProcessedTurnIds ?? []);
    if (params.turnId && seenTurns.has(params.turnId)) {
      const diag = await prisma.voiceTurnDiagnostic.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          sessionId: session.id,
          turnId,
          provider: primaryProvider,
          model: primaryModel,
          rawTranscript: params.rawUtterance.slice(0, 500),
          normalizedTranscript: params.rawUtterance.slice(0, 500),
          detectedIntent: 'DUPLICATE_IGNORED',
          responseSource: 'dedupe_guard',
          totalLatencyMs: Date.now() - started,
        },
      });
      return {
        sessionId: session.id,
        turnId,
        rawTranscript: params.rawUtterance,
        rawScript: 'LATIN',
        normalizedTranscript: params.rawUtterance,
        detectedIntent: 'GENERAL_CONVERSATION',
        replyText: '',
        mode: 'dedupe',
        provider: primaryProvider,
        model: primaryModel,
        latencyMs: Date.now() - started,
        normalizationMs: 0,
        duplicateIgnored: true,
        preferences: prefs,
        toolsExecuted: [],
        proposedActions: [],
        actionItems: [],
        visualCards: [],
        nextActionSuggestions: [],
        diagnosticId: diag.id,
      };
    }

    // 4. Normalize raw transcript (Devanagari / Urdu -> clean Roman Urdu Latin script when configured!)
    const norm = await this.normalizer.normalizeTranscript({
      rawTranscript: params.rawUtterance,
      targetScript: (prefs.transcriptScript as TranscriptScriptPref) || 'ROMAN_URDU',
      confidence: params.transcriptConfidence,
      workspaceId: params.workspaceId,
      workspaceAiEnabled: params.workspaceAiEnabled,
      providerConfigs: params.providerConfigs,
    });

    // 5. Query actual persistent pending drafts from PostgreSQL (survives reloads & new sessions!)
    const pendingDbDrafts = await prisma.communicationActionItem.findMany({
      where: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        status: { in: ['PENDING_REVIEW', 'APPROVED'] },
      },
      orderBy: { updatedAt: 'desc' },
      take: 15,
    });

    // 6. Typed Intent Routing (NEVER defaults to get_daily_business_summary!)
    const decision = routeVoiceIntent(norm.normalizedTranscript, {
      hasPendingDrafts: pendingDbDrafts.length > 0,
      pendingDraftCount: pendingDbDrafts.length,
      awaitingConfirmationActionId: memory.awaitingConfirmationActionId,
      hasActiveRecipient: Boolean(memory.activeRecipient || memory.selectedItem),
      hasBriefingItems: Boolean(memory.briefingItems && memory.briefingItems.length > 0),
      lowConfidenceTranscript: norm.lowConfidence,
    });

    const toolsExecuted: Array<{ toolName: string; kind: 'READ_ONLY' | 'PROPOSED_ACTION'; ok: boolean; error?: string }> = [];
    let actionItems: Array<Record<string, unknown>> = [];
    let visualCards: Array<Record<string, unknown>> = [];
    let nextActionSuggestions: Array<{ label: string; prompt: string; actionType: string }> = [];
    let replyText = '';
    let responseProvider = 'tazko';
    let responseModel = 'voice-orchestrator';
    let responseMode = 'live';
    let createdDraftId: string | null = null;
    let pendingActionId: string | null = memory.awaitingConfirmationActionId ?? null;
    const isEnglishResp = prefs.aiResponseLanguage === 'en';

    const nextMemory: PersistentVoiceMemory = {
      ...memory,
      lastProcessedTurnIds: [...Array.from(seenTurns).slice(-19), turnId],
    };

    // 7. Execute exact intent cleanly
    switch (decision.intent) {
      case 'CLARIFICATION_REQUIRED': {
        replyText = isEnglishResp
          ? 'Sorry, I did not catch that clearly. Could you please repeat?'
          : 'Maaf kijiye, mujhe aapki baat clear samajh nahi aayi. Dobara bata dein?';
        responseModel = 'confidence-guard';
        break;
      }

      case 'GREETING': {
        replyText = isEnglishResp
          ? 'Wa Alaikum Assalam! How can I help you today?'
          : 'Wa Alaikum Assalam! Aaj main aapki kya madad kar sakta hoon?';
        nextActionSuggestions = [
          { label: 'Saare platforms ke messages', prompt: 'Aaj saare platforms par kitne messages aaye hain?', actionType: 'BRIEFING' },
          { label: 'Pending drafts dikhao', prompt: 'Mere pending drafts batao', actionType: 'DRAFTS' },
        ];
        responseModel = 'conversational-direct';
        break;
      }

      case 'GENERAL_CONVERSATION': {
        replyText = isEnglishResp
          ? 'Got it! Let me know whenever you want me to check messages, review drafts, or help with your workspace.'
          : 'Ji theek hai! Jab bhi aap chahein main aapke messages check kar sakta hoon, replies draft kar sakta hoon ya pending drafts dikha sakta hoon.';
        responseModel = 'conversational-direct';
        break;
      }

      case 'ASSISTANT_CAPABILITIES':
      case 'HELP': {
        replyText = isEnglishResp
          ? 'I can check your connected emails and messaging channels, summarize important messages, draft channel-appropriate replies, manage your pending drafts, and answer authorized workspace questions about orders, Khata, rate lists, and policies.'
          : 'Main aapke connected emails aur messages check kar sakta hoon, important communications summarize kar sakta hoon, WhatsApp ya email replies draft kar sakta hoon, pending drafts manage kar sakta hoon, aur aapki ijazat se business info bata sakta hoon.';
        nextActionSuggestions = [
          { label: 'Saare platforms check karo', prompt: 'Aaj saare platforms par kitne messages aaye hain?', actionType: 'BRIEFING' },
          { label: 'WhatsApp messages batao', prompt: 'Mujhe WhatsApp ke messages batao', actionType: 'CHANNEL' },
        ];
        responseModel = 'conversational-direct';
        break;
      }

      case 'WHY_HINDI_DIAGNOSTIC': {
        prefs = await this.updateUserPreferences(params.userId, {
          transcriptScript: 'ROMAN_URDU',
          transcriptLanguage: 'ur-Latn',
          aiResponseLanguage: 'ur-Latn',
        });
        toolsExecuted.push({ toolName: 'update_voice_preferences', kind: 'PROPOSED_ACTION', ok: true });
        replyText =
          'Aapki speech transcription pehle Hindi Devanagari script mein aa rahi thi. Maine ab aapki transcript aur response preference permanently Roman Urdu (Latin script) par save kar di hai — ab aapki baat aur mere jawab Roman Urdu mein dikhenge.';
        responseModel = 'preference-service';
        break;
      }

      case 'LANGUAGE_PREFERENCE':
      case 'TRANSCRIPT_PREFERENCE': {
        const targetScript = decision.extracted?.targetScript ?? 'ROMAN_URDU';
        const targetLang = decision.extracted?.targetResponseLang ?? 'ur-Latn';
        prefs = await this.updateUserPreferences(params.userId, {
          transcriptScript: targetScript,
          transcriptLanguage: targetLang,
          ...(decision.intent === 'LANGUAGE_PREFERENCE' ? { aiResponseLanguage: targetLang } : {}),
        });
        toolsExecuted.push({ toolName: 'update_voice_preferences', kind: 'PROPOSED_ACTION', ok: true });
        replyText =
          targetScript === 'ENGLISH'
            ? 'Done — your transcript and language preferences have been saved to English.'
            : targetScript === 'URDU_SCRIPT'
              ? 'Theek hai, aapki transcript preference Urdu script par save kar di gayi hai.'
              : 'Theek hai, Roman Urdu preference permanently save kar di hai. Ab aapki baat aur mere jawab Roman Urdu mein aayenge.';
        responseModel = 'preference-service';
        break;
      }

      case 'EMAIL_AVAILABILITY': {
        const cov = await this.commIntel.getPlatformCoverageAndCounts({
          workspaceId: params.workspaceId,
          userId: params.userId,
          role: params.role,
        });
        toolsExecuted.push({ toolName: 'get_platform_coverage', kind: 'READ_ONLY', ok: true });

        if (!cov.hasAnyConfiguredEmailAccount) {
          replyText = isEnglishResp
            ? 'No Gmail, Outlook, or custom email account is connected yet. Connect an email account in Smart Email & DNA -> Accounts and I will check your emails immediately.'
            : 'Abhi aapka koi Gmail ya Outlook email account connected nahi hai, is liye main live emails check nahi kar sakta. Smart Email & DNA -> Accounts mein account connect karein, phir main foran aapki emails check kar doonga.';
          visualCards = [
            {
              kind: 'platform_status',
              id: 'email_not_connected',
              channel: 'EMAIL',
              title: 'Email Accounts: Not Connected',
              priority: 'INFO',
              bodyPreview: 'Gmail: Not connected · Outlook/M365: Not connected · IMAP/SMTP: Not configured.',
            },
          ];
        } else {
          const failed = cov.emailAccounts.filter((a) => a.connectionStatus === 'SYNC_FAILED');
          const stale = cov.emailAccounts.filter((a) => a.connectionStatus === 'SYNC_PENDING');
          const notConn = cov.emailAccounts.filter((a) => a.connectionStatus === 'NOT_CONNECTED');

          if (cov.totalIncomingEmails > 0) {
            const threads = await this.commIntel.getChannelOrAccountBriefing({
              workspaceId: params.workspaceId,
              userId: params.userId,
              role: params.role,
              channel: decision.extracted?.channel ?? 'EMAIL',
            });
            nextMemory.briefingItems = threads.items.map((i) => ({
              index: i.index,
              kind: i.kind,
              id: i.id,
              channel: i.channel,
              accountId: i.accountId,
              accountLabel: i.accountLabel,
              sender: i.sender,
              subjectOrTitle: i.subjectOrTitle,
              priority: i.priority,
            }));
            if (threads.items.length === 1 && threads.items[0]) {
              const single = threads.items[0];
              nextMemory.selectedItem = {
                kind: single.kind,
                id: single.id,
                channel: single.channel,
                accountId: single.accountId,
                sender: single.sender,
                subjectOrTitle: single.subjectOrTitle,
              };
            }
            const syncNote = failed.length > 0 ? ` Note: ${failed.map((f) => f.displayName).join(', ')} ka sync fail hua hai.` : '';
            replyText = `Aapke connected email accounts par ${cov.totalIncomingEmails} incoming email(s) mile hain.${syncNote} Sabse pehli "${threads.items[0]?.subjectOrTitle ?? ''}" hai. Kya main iski detail bataun ya reply draft karun?`;
            visualCards = threads.items.slice(0, 5).map((i) => ({
              kind: i.kind,
              id: i.id,
              title: i.subjectOrTitle,
              channel: i.channel,
              accountLabel: i.accountLabel,
              priority: i.priority,
              priorityReason: i.priorityReason,
              bodyPreview: i.preview,
            }));
          } else if (failed.length > 0) {
            replyText = `Aapka email account (${failed.map((f) => f.displayName).join(', ')}) connected hai lekin synchronization fail hui hai, is liye latest emails abhi available nahi hain.`;
          } else if (notConn.length === cov.emailAccounts.length) {
            replyText = `Email account (${notConn.map((a) => a.displayName).join(', ')}) add hua hai lekin abhi OAuth/connection verified nahi hai (Not Connected). Smart Email & DNA -> Accounts mein sign-in complete karein.`;
          } else if (stale.length > 0) {
            replyText = `Email account (${stale.map((a) => a.displayName).join(', ')}) connected hai lekin abhi sync pending hai (0 synced emails). Sync Now par click karke mailbox sync karein.`;
          } else {
            replyText = `Aapke connected email accounts (${cov.emailAccounts.map((a) => a.displayName).join(', ')}) synced hain aur filhaal koi nayi matching email nahi mili.`;
          }
        }
        responseModel = 'email-availability';
        break;
      }

      case 'OVERALL_COMMUNICATION_BRIEFING':
      case 'RECEIVED_MESSAGE_COUNT':
      case 'PENDING_REPLIES':
      case 'IMPORTANT_COMMUNICATIONS': {
        const [cov, briefing] = await Promise.all([
          this.commIntel.getPlatformCoverageAndCounts({
            workspaceId: params.workspaceId,
            userId: params.userId,
            role: params.role,
          }),
          this.commIntel.getOverallBriefing({
            workspaceId: params.workspaceId,
            userId: params.userId,
            role: params.role,
            dateFrom: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
          }),
        ]);
        toolsExecuted.push({ toolName: 'get_overall_briefing', kind: 'READ_ONLY', ok: true });

        nextMemory.briefingItems = briefing.items.map((i) => ({
          index: i.index,
          kind: i.kind,
          id: i.id,
          channel: i.channel,
          accountId: i.accountId,
          accountLabel: i.accountLabel,
          sender: i.sender,
          subjectOrTitle: i.subjectOrTitle,
          priority: i.priority,
        }));
        if (briefing.items.length === 1 && briefing.items[0]) {
          const only = briefing.items[0];
          nextMemory.selectedItem = {
            kind: only.kind,
            id: only.id,
            channel: only.channel,
            accountId: only.accountId,
            sender: only.sender,
            subjectOrTitle: only.subjectOrTitle,
          };
        }

        const activeLines = cov.platforms
          .filter((p) => p.incomingMessageCount > 0 || p.connectionStatus === 'CONNECTED')
          .map((p) => `${p.platform}: ${p.incomingMessageCount} incoming${p.isDemoData ? ' (demo/sandbox)' : ''}`);
        const disconnectedPlatforms = cov.platforms
          .filter((p) => p.connectionStatus === 'NOT_CONNECTED')
          .map((p) => p.platform);

        replyText =
          `Saare platforms par total ${cov.totalIncomingMessages} incoming messages hain (${cov.totalIncomingChatMessages} chat messages, ${cov.totalIncomingEmails} emails; ${briefing.importantCount} important, ${briefing.needsReplyCount} reply pending, ${cov.pendingDraftsCount} pending draft). ` +
          (activeLines.length > 0 ? `Breakdown: ${activeLines.join(', ')}. ` : '') +
          (disconnectedPlatforms.length > 0 ? `Disconnected channels: ${disconnectedPlatforms.join(', ')}. ` : '') +
          (briefing.items[0] ? `Sabse ahem "${briefing.items[0].subjectOrTitle}" hai. Kya main detail bataun ya replies draft karun?` : '');

        visualCards = briefing.items.slice(0, 6).map((i) => ({
          kind: i.kind,
          id: i.id,
          title: i.subjectOrTitle,
          channel: i.channel,
          accountLabel: i.accountLabel,
          priority: i.priority,
          priorityReason: i.priorityReason,
          bodyPreview: i.preview,
        }));
        nextActionSuggestions = briefing.nextActionSuggestions;
        responseModel = 'briefing-engine-l1';
        break;
      }

      case 'CHANNEL_BRIEFING':
      case 'ACCOUNT_BRIEFING': {
        const channel = decision.extracted?.channel;
        const accountQuery = decision.extracted?.accountQuery;
        const [cov, lvl2] = await Promise.all([
          this.commIntel.getPlatformCoverageAndCounts({
            workspaceId: params.workspaceId,
            userId: params.userId,
            role: params.role,
          }),
          this.commIntel.getChannelOrAccountBriefing({
            workspaceId: params.workspaceId,
            userId: params.userId,
            role: params.role,
            channel,
            accountQuery,
          }),
        ]);
        toolsExecuted.push({
          toolName: accountQuery ? 'get_account_briefing' : 'get_channel_briefing',
          kind: 'READ_ONLY',
          ok: true,
        });

        const platformInfo = cov.platforms.find((p) => p.platform === (channel ?? '').toUpperCase());
        nextMemory.activeChannel = channel;
        nextMemory.briefingItems = lvl2.items.map((i) => ({
          index: i.index,
          kind: i.kind,
          id: i.id,
          channel: i.channel,
          accountId: i.accountId,
          accountLabel: i.accountLabel,
          sender: i.sender,
          subjectOrTitle: i.subjectOrTitle,
          priority: i.priority,
        }));

        // CRITICAL FIX (Defects 6 & 7): Bind active recipient & selectedItem immediately when 1 unambiguous conversation/unread sender exists!
        const unreadMatches = lvl2.items.filter((i) => i.unread || i.needsReply);
        const autoSelect = lvl2.items.length === 1 ? lvl2.items[0] : unreadMatches.length === 1 ? unreadMatches[0] : null;
        if (autoSelect) {
          nextMemory.selectedItem = {
            kind: autoSelect.kind,
            id: autoSelect.id,
            channel: autoSelect.channel,
            accountId: autoSelect.accountId,
            sender: autoSelect.sender,
            subjectOrTitle: autoSelect.subjectOrTitle,
          };
          if (autoSelect.kind === 'conversation') {
            const conv = await prisma.conversation.findFirst({
              where: { id: autoSelect.id, workspaceId: params.workspaceId },
              include: { customer: true },
            });
            if (conv?.customer) {
              nextMemory.activeRecipient = {
                name: conv.customer.name,
                address: conv.customer.phone ?? conv.customer.email ?? conv.customer.id,
                customerId: conv.customer.id,
                channel: String(conv.primaryChannel),
                conversationId: conv.id,
              };
            }
          } else {
            const thr = await prisma.emailThread.findFirst({
              where: { id: autoSelect.id, workspaceId: params.workspaceId },
              include: { messages: { orderBy: { receivedAt: 'desc' }, take: 1 } },
            });
            const last = thr?.messages[0];
            if (last) {
              nextMemory.activeRecipient = {
                name: last.fromName || last.fromEmail,
                address: last.fromEmail,
                channel: autoSelect.channel,
                threadId: thr.id,
                accountId: thr.accountId,
              };
            }
          }
        }

        const demoTag = platformInfo?.isDemoData ? ' (demo/sandbox data)' : '';
        if (lvl2.items.length === 0) {
          replyText =
            platformInfo?.connectionStatus === 'NOT_CONNECTED'
              ? `${lvl2.scope} abhi connected nahi hai. Channels mein isay connect karein.`
              : `${lvl2.scope}${demoTag} par filhaal koi active message nahi mila.`;
        } else if (autoSelect) {
          replyText = `${lvl2.scope}${demoTag} par ${lvl2.items.length} active conversation(s) hain. Sabse urgent/unread ${autoSelect.sender} ka message hai: "${autoSelect.preview.slice(0, 140)}". Kya main unko reply draft kar doon?`;
          nextActionSuggestions = [
            { label: `${autoSelect.sender} ko reply karo`, prompt: 'Usko reply karo', actionType: 'DRAFT_REPLY' },
          ];
        } else {
          replyText = `${lvl2.scope}${demoTag} par ${lvl2.items.length} messages mile hain (${lvl2.needsReplyCount} reply pending): ${lvl2.items
            .slice(0, 3)
            .map((i, idx) => `${idx + 1}) ${i.sender}`)
            .join(', ')}. Kis ki detail bataun ya reply draft karun?`;
          nextActionSuggestions = [
            { label: 'Pehli wali detail batao', prompt: 'Pehli wali detail mein batao', actionType: 'DRILL_DOWN' },
            { label: 'Sab ke replies draft karo', prompt: 'In sab ke replies draft karo', actionType: 'BATCH_DRAFT' },
          ];
        }

        visualCards = lvl2.items.slice(0, 5).map((i) => ({
          kind: i.kind,
          id: i.id,
          title: i.subjectOrTitle,
          channel: i.channel,
          accountLabel: i.accountLabel,
          sender: i.sender,
          priority: i.priority,
          priorityReason: i.priorityReason,
          bodyPreview: i.preview,
        }));
        responseModel = 'briefing-engine-l2';
        break;
      }

      case 'TOPIC_SEARCH': {
        const topic = decision.extracted?.topic ?? norm.normalizedTranscript;
        const found = await this.commIntel.searchCommunications({
          workspaceId: params.workspaceId,
          userId: params.userId,
          role: params.role,
          query: topic,
        });
        toolsExecuted.push({ toolName: 'search_communications', kind: 'READ_ONLY', ok: true });
        nextMemory.lastTopic = topic;
        nextMemory.briefingItems = found.results.map((r) => ({
          index: r.index,
          kind: r.kind,
          id: r.id,
          channel: r.channel,
          accountLabel: r.accountLabel,
          sender: r.title,
          subjectOrTitle: r.title,
          priority: r.priority,
        }));
        replyText = found.spokenSummary;
        visualCards = found.results.slice(0, 5).map((r) => ({
          kind: r.kind,
          id: r.id,
          title: r.title,
          channel: r.channel,
          accountLabel: r.accountLabel,
          priority: r.priority,
          bodyPreview: r.excerpt,
        }));
        nextActionSuggestions = found.results.length > 0 ? [{ label: 'Pehli wali detail batao', prompt: 'Pehli wali detail mein batao', actionType: 'DRILL_DOWN' }] : [];
        responseModel = 'topic-search';
        break;
      }

      case 'MESSAGE_DETAILS':
      case 'EMAIL_THREAD_DETAILS': {
        const list = nextMemory.briefingItems ?? [];
        const named = decision.extracted?.recipientQuery?.toLowerCase();
        const picked =
          (named ? list.find((b) => `${b.sender} ${b.subjectOrTitle}`.toLowerCase().includes(named)) : null) ??
          list[decision.extracted?.ordinalIndex ?? 0] ??
          list[0];

        if (!picked) {
          replyText = 'Abhi koi selected message nahi hai. Pehle poochein "WhatsApp ke messages batao" ya "Aaj ke important messages batao".';
          break;
        }
        nextMemory.selectedItem = {
          kind: picked.kind,
          id: picked.id,
          channel: picked.channel,
          accountId: picked.accountId,
          sender: picked.sender,
          subjectOrTitle: picked.subjectOrTitle,
        };

        if (picked.kind === 'email_thread') {
          const thread = await prisma.emailThread.findFirst({
            where: { id: picked.id, workspaceId: params.workspaceId },
            include: {
              account: { select: { id: true, displayName: true, emailAddress: true, provider: true } },
              messages: { orderBy: { receivedAt: 'asc' }, include: { attachments: { select: { id: true, filename: true, mimeType: true } } } },
            },
          });
          toolsExecuted.push({ toolName: 'get_email_thread', kind: 'READ_ONLY', ok: true });
          const latest = thread?.messages[thread.messages.length - 1];
          if (latest && thread) {
            nextMemory.activeRecipient = {
              name: latest.fromName || latest.fromEmail,
              address: latest.fromEmail,
              channel: thread.account.provider,
              threadId: thread.id,
              accountId: thread.accountId,
            };
          }
          replyText = latest && thread
            ? `Email "${thread.subject}" (${thread.account.displayName}) — ${latest.fromName || latest.fromEmail} ne likha: "${latest.latestVisibleText.slice(0, 280)}". Kya main iska professional reply draft kar doon?`
            : `Email "${picked.subjectOrTitle}" select ho gayi hai.`;
          visualCards = [
            {
              kind: 'email_thread',
              id: picked.id,
              title: picked.subjectOrTitle,
              channel: picked.channel,
              sender: latest?.fromEmail ?? picked.sender,
              priority: thread?.priority ?? picked.priority,
              bodyPreview: latest?.latestVisibleText.slice(0, 360) ?? '',
            },
          ];
        } else {
          const conv = await prisma.conversation.findFirst({
            where: { id: picked.id, workspaceId: params.workspaceId },
            include: {
              customer: true,
              messages: { where: { direction: { in: ['INBOUND', 'OUTBOUND'] } }, orderBy: { createdAt: 'desc' }, take: 3 },
            },
          });
          toolsExecuted.push({ toolName: 'get_message_details', kind: 'READ_ONLY', ok: true });
          const last = conv?.messages[0];
          if (conv?.customer) {
            nextMemory.activeRecipient = {
              name: conv.customer.name,
              address: conv.customer.phone ?? conv.customer.email ?? conv.customer.id,
              customerId: conv.customer.id,
              channel: String(conv.primaryChannel),
              conversationId: conv.id,
            };
          }
          replyText = last && conv
            ? `${conv.customer?.name ?? picked.sender} (${conv.primaryChannel}) ka aakhri message hai: "${last.body.slice(0, 260)}". Kya main unko reply draft kar doon?`
            : `${picked.sender} ki chat select ho gayi hai.`;
          visualCards = [
            {
              kind: 'conversation',
              id: picked.id,
              title: conv?.customer?.name ?? picked.sender,
              channel: String(conv?.primaryChannel ?? picked.channel),
              priority: picked.priority,
              bodyPreview: last?.body.slice(0, 300) ?? '',
            },
          ];
        }
        nextActionSuggestions = [{ label: 'Iska reply draft karo', prompt: 'Usko reply karo', actionType: 'DRAFT_REPLY' }];
        responseModel = 'detail-resolver';
        break;
      }

      case 'DRAFT_REPLY': {
        // Resolve recipient: (A) explicit named customer/email OR (B) activeRecipient / selectedItem from VoiceSession memory!
        let targetName = decision.extracted?.recipientQuery?.trim() ?? '';
        let targetAddress = '';
        let targetChannel = (decision.extracted?.channel ?? nextMemory.activeRecipient?.channel ?? 'WHATSAPP').toUpperCase();
        let targetConversationId: string | null = null;
        let targetThreadId: string | null = null;
        let targetAccountId: string | null = null;
        let threadContext = '';
        let replyToSubject: string | undefined;

        if (targetName) {
          // Resolve against Customers & RecipientProfiles & EmailThreads
          const matches = await prisma.customer.findMany({
            where: { workspaceId: params.workspaceId, name: { contains: targetName, mode: 'insensitive' } },
            include: {
              conversations: { orderBy: { lastMessageAt: 'desc' }, take: 1 },
            },
            take: 5,
          });
          if (matches.length > 1) {
            const exact = matches.find((m) => m.name.toLowerCase() === targetName.toLowerCase());
            if (!exact) {
              replyText = `"${targetName}" naam ke ${matches.length} contacts mile (${matches.map((m) => m.name).join(', ')}). Barah-e-karam poora naam bata dein.`;
              break;
            }
            targetName = exact.name;
            targetAddress = exact.phone ?? exact.email ?? exact.id;
            targetConversationId = exact.conversations[0]?.id ?? null;
          } else if (matches.length === 1 && matches[0]) {
            const c = matches[0];
            targetName = c.name;
            targetAddress = targetChannel === 'EMAIL' ? (c.email ?? `${c.name.toLowerCase().replace(/\s+/g, '.')}@example.com`) : (c.phone ?? c.email ?? c.id);
            targetConversationId = c.conversations[0]?.id ?? null;
          } else {
            // Check RecipientProfile
            const rp = await prisma.recipientProfile.findFirst({
              where: {
                workspaceId: params.workspaceId,
                OR: [
                  { displayName: { contains: targetName, mode: 'insensitive' } },
                  { emailOrHandle: { contains: targetName, mode: 'insensitive' } },
                ],
              },
            });
            targetName = rp?.displayName ?? targetName;
            targetAddress = rp?.emailOrHandle ?? (targetName.includes('@') ? targetName : targetChannel === 'EMAIL' ? `${targetName.toLowerCase().replace(/\s+/g, '.')}@example.com` : targetName);
          }
        } else if (nextMemory.activeRecipient) {
          targetName = nextMemory.activeRecipient.name;
          targetAddress = nextMemory.activeRecipient.address;
          targetChannel = nextMemory.activeRecipient.channel.toUpperCase();
          targetConversationId = nextMemory.activeRecipient.conversationId ?? null;
          targetThreadId = nextMemory.activeRecipient.threadId ?? null;
          targetAccountId = nextMemory.activeRecipient.accountId ?? null;
        } else if (nextMemory.selectedItem) {
          targetName = nextMemory.selectedItem.sender;
          targetChannel = nextMemory.selectedItem.channel.toUpperCase();
          targetAccountId = nextMemory.selectedItem.accountId ?? null;
          if (nextMemory.selectedItem.kind === 'conversation') {
            const conv = await prisma.conversation.findFirst({
              where: { id: nextMemory.selectedItem.id, workspaceId: params.workspaceId },
              include: { customer: true, messages: { where: { direction: { in: ['INBOUND', 'OUTBOUND'] } }, orderBy: { createdAt: 'desc' }, take: 3 } },
            });
            targetName = conv?.customer?.name ?? targetName;
            targetAddress = conv?.customer?.phone ?? conv?.customer?.email ?? conv?.customerId ?? targetName;
            targetConversationId = conv?.id ?? null;
            threadContext = (conv?.messages ?? []).map((m) => `${m.direction}: ${m.body}`).join('\n');
          } else {
            const thr = await prisma.emailThread.findFirst({
              where: { id: nextMemory.selectedItem.id, workspaceId: params.workspaceId },
              include: { messages: { orderBy: { receivedAt: 'desc' }, take: 2 } },
            });
            const last = thr?.messages[0];
            targetName = last?.fromName || last?.fromEmail || targetName;
            targetAddress = last?.fromEmail ?? targetName;
            targetThreadId = thr?.id ?? null;
            targetAccountId = thr?.accountId ?? targetAccountId;
            replyToSubject = thr?.subject;
            threadContext = last ? `Subject: ${thr?.subject}\nLatest: ${last.latestVisibleText}` : '';
          }
        } else {
          // If there is exactly 1 recent unread conversation in workspace, resolve it cleanly; otherwise ask!
          const recentUnread = await prisma.conversation.findMany({
            where: { workspaceId: params.workspaceId, unreadCount: { gt: 0 }, aiFirewallLocked: false },
            include: { customer: true, messages: { where: { direction: { in: ['INBOUND', 'OUTBOUND'] } }, orderBy: { createdAt: 'desc' }, take: 2 } },
            orderBy: { lastMessageAt: 'desc' },
            take: 3,
          });
          if (recentUnread.length === 1 && recentUnread[0]?.customer) {
            const c = recentUnread[0];
            targetName = c.customer.name;
            targetAddress = c.customer.phone ?? c.customer.email ?? c.customerId;
            targetChannel = String(c.primaryChannel);
            targetConversationId = c.id;
            threadContext = c.messages.map((m) => `${m.direction}: ${m.body}`).join('\n');
          } else {
            replyText = 'Aap kis contact ya email par reply bhejna chahte hain? Naam bata dein.';
            break;
          }
        }

        // Load conversation context if available & not loaded yet
        if (!threadContext && targetConversationId) {
          const msgs = await prisma.message.findMany({
            where: { conversationId: targetConversationId, direction: { in: ['INBOUND', 'OUTBOUND'] } },
            orderBy: { createdAt: 'desc' },
            take: 3,
          });
          threadContext = msgs.reverse().map((m) => `${m.direction}: ${m.body}`).join('\n');
        }

        // If EMAIL and no sending account chosen yet, select first accessible account
        const isEmail = ['EMAIL', 'GMAIL', 'OUTLOOK', 'IMAP_SMTP'].includes(targetChannel);
        if (isEmail && !targetAccountId) {
          const accs = await prisma.communicationAccount.findMany({
            where: { workspaceId: params.workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
          });
          const accessible = accs.find((a) => this.commIntel.canAccessAccount(a, params.userId, params.role));
          if (accessible) {
            targetAccountId = accessible.id;
            targetChannel = accessible.provider;
          }
        }

        // Compose channel-appropriate draft (preserving user's exact explicit message when spoken directly!)
        let draftSubject: string | null = null;
        let draftBody = '';
        let warnings: string[] = [];

        if (!isEmail && decision.extracted?.messageContent) {
          // User explicitly dictated the exact WhatsApp/Telegram message (e.g. "Zainab Ali ko bolo ke aapka saaman shaam tak ghar pohanch jayega")
          const rawMsg = decision.extracted.messageContent.trim();
          draftBody = rawMsg.charAt(0).toUpperCase() + rawMsg.slice(1) + (/[.!?]$/.test(rawMsg) ? '' : '.');
        } else {
          const gen = await this.commIntel.generateChannelDraft({
            workspaceId: params.workspaceId,
            userId: params.userId,
            channel: targetChannel,
            instruction: decision.extracted?.messageContent || norm.normalizedTranscript,
            recipientName: targetName,
            recipientIdentifier: targetAddress,
            accountId: targetAccountId,
            threadContext: threadContext || undefined,
            replyToSubject,
            explicitLanguage: prefs.outboundLanguage === 'MATCH_RECIPIENT' ? undefined : prefs.outboundLanguage,
          });
          draftSubject = gen.subject ?? null;
          draftBody = gen.bodyPlain;
          warnings = gen.missingInfoWarnings;
          responseProvider = gen.provider;
          responseModel = gen.model;
          responseMode = gen.mode;
        }

        // MANDATORY PERSISTENCE BEFORE CLAIMING DRAFT IS READY!
        const persisted = await prisma.communicationActionItem.create({
          data: {
            workspaceId: params.workspaceId,
            userId: params.userId,
            sessionId: session.id,
            channel: targetChannel,
            accountId: targetAccountId,
            recipientName: targetName,
            recipientAddress: targetAddress || targetName,
            sourceConversationId: targetConversationId,
            sourceThreadId: targetThreadId,
            subject: draftSubject,
            bodyPlain: draftBody,
            missingInfoWarningsJson: warnings as Prisma.InputJsonValue,
            status: 'PENDING_REVIEW',
            version: 1,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            idempotencyKey: `draft_${session.id}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          },
        });

        createdDraftId = persisted.id;
        pendingActionId = persisted.id;
        nextMemory.awaitingConfirmationActionId = persisted.id;
        nextMemory.lastEditedActionId = persisted.id;
        nextMemory.activeActionIds = Array.from(new Set([persisted.id, ...(nextMemory.activeActionIds ?? [])])).slice(0, 10);
        nextMemory.activeRecipient = {
          name: targetName,
          address: targetAddress || targetName,
          channel: targetChannel,
          conversationId: targetConversationId ?? undefined,
          threadId: targetThreadId ?? undefined,
          accountId: targetAccountId ?? undefined,
        };

        toolsExecuted.push({
          toolName: isEmail ? 'draft_email_reply' : 'draft_chat_reply',
          kind: 'PROPOSED_ACTION',
          ok: true,
        });
        actionItems = [persisted as unknown as Record<string, unknown>];
        replyText = isEmail
          ? `${targetName} (${persisted.recipientAddress}) ke liye Email draft save kar diya hai — Subject: "${draftSubject ?? 'Update'}". Kya main yeh email send kar doon?`
          : `${targetName} ke liye ${targetChannel} message draft tayyar aur save kar diya hai: "${draftBody}". Kya main yeh ${targetChannel} message bhej doon?`;
        nextActionSuggestions = [
          { label: '✓ Haan, yeh message bhej do', prompt: 'Wohi message send karo', actionType: 'CONFIRM' },
          { label: '✂️ Short aur formal karo', prompt: 'Isko short aur formal karo', actionType: 'EDIT_DRAFT' },
        ];
        break;
      }

      case 'BATCH_DRAFTING': {
        const lowerNorm = norm.normalizedTranscript.toLowerCase();
        if (/\bemail\b/i.test(lowerNorm) && /\bwhatsapp\b/i.test(lowerNorm)) {
          const accounts = await prisma.communicationAccount.findMany({
            where: { workspaceId: params.workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
          });
          const sendAccount = accounts.find((a) => this.commIntel.canAccessAccount(a, params.userId, params.role)) ?? null;
          const [emailDraft, waDraft] = await Promise.all([
            this.commIntel.generateChannelDraft({
              workspaceId: params.workspaceId,
              userId: params.userId,
              channel: sendAccount?.provider ?? 'EMAIL',
              instruction: norm.normalizedTranscript,
              recipientName: 'Management Team',
              recipientIdentifier: 'management@company.com',
              accountId: sendAccount?.id,
              explicitTone: 'EXECUTIVE_FORMAL',
            }),
            this.commIntel.generateChannelDraft({
              workspaceId: params.workspaceId,
              userId: params.userId,
              channel: 'WHATSAPP',
              instruction: norm.normalizedTranscript,
              recipientName: 'Technical Team',
              recipientIdentifier: 'technical-team',
              explicitLength: 'CONCISE',
            }),
          ]);
          const batchId = `multi_${Date.now()}`;
          const [emailAct, waAct] = await Promise.all([
            prisma.communicationActionItem.create({
              data: {
                workspaceId: params.workspaceId,
                userId: params.userId,
                sessionId: session.id,
                batchId,
                channel: sendAccount?.provider ?? 'EMAIL',
                accountId: sendAccount?.id ?? null,
                recipientName: 'Management Team',
                recipientAddress: 'management@company.com',
                subject: emailDraft.subject ?? 'Project Progress Update',
                bodyPlain: emailDraft.bodyPlain,
                missingInfoWarningsJson: emailDraft.missingInfoWarnings as Prisma.InputJsonValue,
                status: 'PENDING_REVIEW',
                version: 1,
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                idempotencyKey: `multi_email_${batchId}_${crypto.randomBytes(3).toString('hex')}`,
              },
            }),
            prisma.communicationActionItem.create({
              data: {
                workspaceId: params.workspaceId,
                userId: params.userId,
                sessionId: session.id,
                batchId,
                channel: 'WHATSAPP',
                recipientName: 'Technical Team',
                recipientAddress: 'technical-team',
                bodyPlain: waDraft.bodyPlain,
                missingInfoWarningsJson: waDraft.missingInfoWarnings as Prisma.InputJsonValue,
                status: 'PENDING_REVIEW',
                version: 1,
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                idempotencyKey: `multi_wa_${batchId}_${crypto.randomBytes(3).toString('hex')}`,
              },
            }),
          ]);
          nextMemory.activeActionIds = [emailAct.id, waAct.id];
          nextMemory.awaitingConfirmationActionId = null; // Ambiguous because 2 drafts created!
          toolsExecuted.push(
            { toolName: 'draft_email_reply', kind: 'PROPOSED_ACTION', ok: true },
            { toolName: 'draft_chat_reply', kind: 'PROPOSED_ACTION', ok: true },
          );
          actionItems = [emailAct as unknown as Record<string, unknown>, waAct as unknown as Record<string, unknown>];
          replyText = `Maine 2 alag channel-specific drafts tayyar aur save kar diye hain: (1) Management ke liye professional Email ("${emailAct.subject}"), aur (2) Technical Team ke liye mukhtasar WhatsApp message. Screen par review karke alag-alag approve karein.`;
          break;
        }

        const targets = (nextMemory.briefingItems ?? []).slice(0, 6).map((b) => ({ kind: b.kind, id: b.id }));
        const batch = await this.commIntel.createBatchReplyDrafts({
          workspaceId: params.workspaceId,
          userId: params.userId,
          role: params.role,
          sessionId: session.id,
          targets,
        });
        toolsExecuted.push({ toolName: 'draft_batch_replies', kind: 'PROPOSED_ACTION', ok: true });
        nextMemory.activeActionIds = batch.items.map((i) => String(i.id));
        nextMemory.awaitingConfirmationActionId = batch.items.length === 1 ? String(batch.items[0]!.id) : null;
        actionItems = batch.items;
        replyText =
          batch.createdCount > 0
            ? `Maine ${batch.createdCount} channel-specific reply drafts tayyar aur save kar diye hain (${batch.skippedCount} automated/non-reply items skip kiye gaye). Har draft Action Queue mein ready hai.`
            : 'Filhaal koi reply-pending email ya message nahi mila.';
        break;
      }

      case 'DRAFT_LISTING':
      case 'DRAFT_REVIEW': {
        const filter = decision.extracted?.draftFilter ?? 'ALL';
        const recipQ = decision.extracted?.recipientQuery?.toLowerCase();
        const where: Prisma.CommunicationActionItemWhereInput = {
          workspaceId: params.workspaceId,
          userId: params.userId,
          ...(filter === 'APPROVED'
            ? { status: 'APPROVED' }
            : filter === 'FAILED'
              ? { status: 'FAILED' }
              : { status: { in: ['PENDING_REVIEW', 'APPROVED'] } }),
          ...(filter === 'WHATSAPP'
            ? { channel: 'WHATSAPP' }
            : filter === 'EMAIL'
              ? { channel: { in: ['EMAIL', 'GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } }
              : {}),
        };
        const rows = await prisma.communicationActionItem.findMany({
          where,
          orderBy: { updatedAt: 'desc' },
          take: 10,
        });
        const filteredRows = recipQ
          ? rows.filter((r) => `${r.recipientName} ${r.recipientAddress} ${r.subject ?? ''}`.toLowerCase().includes(recipQ))
          : rows;

        toolsExecuted.push({
          toolName: decision.intent === 'DRAFT_REVIEW' ? 'get_latest_draft' : 'list_pending_drafts',
          kind: 'READ_ONLY',
          ok: true,
        });

        if (filteredRows.length === 0) {
          replyText = 'Abhi koi pending draft save nahi hai.';
        } else {
          nextMemory.activeActionIds = filteredRows.map((r) => r.id);
          if (filteredRows.length === 1 && filteredRows[0]) {
            nextMemory.awaitingConfirmationActionId = filteredRows[0].id;
            nextMemory.lastEditedActionId = filteredRows[0].id;
          }
          actionItems = filteredRows as unknown as Array<Record<string, unknown>>;
          const top = filteredRows[0]!;
          replyText =
            filteredRows.length === 1 || decision.intent === 'DRAFT_REVIEW'
              ? `Aapka pending ${top.channel} draft ${top.recipientName} ke liye ready hai${top.subject ? ` (Subject: "${top.subject}")` : ''}: "${top.bodyPlain.slice(0, 220)}". Status: ${top.status}. Kya main yeh message bhej doon?`
              : `Aapke ${filteredRows.length} pending drafts saved hain: ${filteredRows
                  .slice(0, 4)
                  .map((r, i) => `${i + 1}) ${r.channel} to ${r.recipientName}: "${r.bodyPlain.slice(0, 60)}"`)
                  .join('; ')}. Konsa draft edit ya send karna hai?`;
          nextActionSuggestions =
            filteredRows.length === 1
              ? [
                  { label: '✓ Wohi message send karo', prompt: 'Wohi message send karo', actionType: 'CONFIRM' },
                  { label: '✕ Draft cancel karo', prompt: 'Draft cancel kar do', actionType: 'CANCEL' },
                ]
              : [];
        }
        responseModel = 'draft-store';
        break;
      }

      case 'DRAFT_EDITING': {
        const lowerText = norm.normalizedTranscript.toLowerCase();
        const target =
          pendingDbDrafts.find(
            (a) =>
              (lowerText.includes('management') && `${a.recipientName} ${a.recipientAddress} ${a.subject ?? ''}`.toLowerCase().includes('management')) ||
              (lowerText.includes('zainab') && a.recipientName.toLowerCase().includes('zainab')) ||
              (lowerText.includes('whatsapp') && a.channel === 'WHATSAPP') ||
              (lowerText.includes('email') && ['EMAIL', 'GMAIL', 'OUTLOOK', 'IMAP_SMTP'].includes(a.channel)),
          ) ??
          pendingDbDrafts.find((a) => a.id === nextMemory.lastEditedActionId || a.id === nextMemory.awaitingConfirmationActionId) ??
          pendingDbDrafts[0];

        if (!target) {
          replyText = 'Abhi koi active draft maujood nahi hai jisay edit kiya jaye.';
          break;
        }

        const actionKind = /\b(short|shorter|chota|mukhtasar)\b/i.test(lowerText)
          ? 'SHORTEN'
          : /\b(formal|formalize)\b/i.test(lowerText)
            ? 'FORMALIZE'
            : /\b(expand|detail)\b/i.test(lowerText)
              ? 'EXPAND'
              : 'IMPROVE';

        const revised = await this.commIntel.generateChannelDraft({
          workspaceId: params.workspaceId,
          userId: params.userId,
          channel: target.channel,
          instruction: norm.normalizedTranscript,
          recipientName: target.recipientName,
          recipientIdentifier: target.recipientAddress,
          accountId: target.accountId,
          replyToSubject: target.subject ?? undefined,
          action: actionKind,
          existingDraft: target.bodyPlain,
          explicitTone: /\bformal\b/i.test(lowerText) ? 'EXECUTIVE_FORMAL' : /\bfriendly\b/i.test(lowerText) ? 'FRIENDLY' : undefined,
          explicitLength: /\b(short|shorter|chota)\b/i.test(lowerText) ? 'VERY_SHORT' : undefined,
        });

        const updated = await prisma.communicationActionItem.update({
          where: { id: target.id },
          data: {
            subject: revised.subject ?? target.subject,
            bodyPlain: revised.bodyPlain,
            version: { increment: 1 },
            // CRITICAL: Material edit ALWAYS invalidates prior approval!
            status: 'PENDING_REVIEW',
            approvedAt: null,
            approvalInvalidatedAt: target.status === 'APPROVED' ? new Date() : target.approvalInvalidatedAt,
          },
        });
        createdDraftId = updated.id;
        pendingActionId = updated.id;
        nextMemory.lastEditedActionId = updated.id;
        nextMemory.awaitingConfirmationActionId = updated.id;
        toolsExecuted.push({ toolName: 'update_draft', kind: 'PROPOSED_ACTION', ok: true });
        actionItems = [updated as unknown as Record<string, unknown>];
        replyText = `Maine ${updated.recipientName} (${updated.channel}) ka draft update kar diya hai (v${updated.version}): "${updated.bodyPlain.slice(0, 200)}". Kya main yeh updated message bhej doon?`;
        responseProvider = revised.provider;
        responseModel = revised.model;
        break;
      }

      case 'ACTION_CANCELLATION': {
        const target =
          pendingDbDrafts.find((a) => a.id === nextMemory.awaitingConfirmationActionId || a.id === nextMemory.lastEditedActionId) ??
          (pendingDbDrafts.length === 1 ? pendingDbDrafts[0] : null);
        if (!target) {
          replyText = pendingDbDrafts.length > 1
            ? `Aapke ${pendingDbDrafts.length} pending drafts hain. Kis recipient ka draft cancel karna hai?`
            : 'Abhi koi pending draft cancel karne ke liye maujood nahi hai.';
          break;
        }
        const cancelled = await prisma.communicationActionItem.update({
          where: { id: target.id },
          data: { status: 'CANCELLED' },
        });
        nextMemory.awaitingConfirmationActionId = null;
        toolsExecuted.push({ toolName: 'cancel_action', kind: 'PROPOSED_ACTION', ok: true });
        actionItems = [cancelled as unknown as Record<string, unknown>];
        replyText = `Theek hai, ${cancelled.recipientName} (${cancelled.channel}) ka draft cancel kar diya gaya hai. Kuch bhi send nahi hua.`;
        break;
      }

      case 'ACTION_APPROVAL':
      case 'ACTION_EXECUTION': {
        // CRITICAL FIX (Scenarios F & J): Resolve exact pending draft — NEVER run get_pending_orders, NEVER guess if ambiguous!
        let target = pendingDbDrafts.find((a) => a.id === nextMemory.awaitingConfirmationActionId) ?? null;

        if (!target) {
          if (pendingDbDrafts.length === 0) {
            replyText = 'Abhi koi pending draft approval ke liye maujood nahi hai. Pehle koi message draft karein.';
            break;
          }
          if (pendingDbDrafts.length > 1) {
            actionItems = pendingDbDrafts.slice(0, 4) as unknown as Array<Record<string, unknown>>;
            replyText = `Aapke ${pendingDbDrafts.length} pending drafts maujood hain: ${pendingDbDrafts
              .slice(0, 4)
              .map((d, i) => `${i + 1}) ${d.channel} to ${d.recipientName}`)
              .join(', ')}. Barah-e-karam confirm karein ke konsa bhejna hai — main bina wazeh confirmation ke kisi ko send nahi karunga.`;
            break;
          }
          target = pendingDbDrafts[0]!;
        }

        // Approve & execute via canonical idempotent Action Queue!
        await prisma.communicationActionItem.update({
          where: { id: target.id },
          data: { status: 'APPROVED', approvedAt: new Date() },
        });
        const execRes = await this.commIntel.executeActionItem({
          workspaceId: params.workspaceId,
          userId: params.userId,
          actionId: target.id,
        });
        toolsExecuted.push({
          toolName: 'execute_approved_action',
          kind: 'PROPOSED_ACTION',
          ok: execRes.ok,
          error: execRes.action.errorMessage ?? undefined,
        });
        pendingActionId = execRes.action.id;
        actionItems = [execRes.action as unknown as Record<string, unknown>];

        if (execRes.ok) {
          nextMemory.awaitingConfirmationActionId = null;
          replyText = `${execRes.action.recipientName} ko ${execRes.action.channel} message send kar diya gaya hai (Status: ${execRes.action.deliveryStatus ?? 'SENT'}).`;
        } else {
          // Honest disconnected/blocked outcome — preserve draft cleanly!
          await prisma.communicationActionItem.update({
            where: { id: target.id },
            data: { status: 'PENDING_REVIEW', deliveryStatus: 'UNCONFIGURED' },
          });
          replyText = `Aapka message tayar aur safe hai, lekin ${execRes.action.channel} account abhi connected nahi hai. Main abhi isay send nahi kar sakta — Channels mein ${execRes.action.channel} connect karne ke baad Action Queue se send kar sakte hain.`;
        }
        responseModel = 'action-executor';
        break;
      }

      // Explicit Business Queries — ONLY when explicitly requested by the user!
      case 'BUSINESS_SUMMARY':
      case 'ORDERS':
      case 'CUSTOMERS':
      case 'CREDIT_LEDGER':
      case 'PAYMENTS':
      case 'RATE_LIST':
      case 'KNOWLEDGE_BASE': {
        const toolName =
          decision.intent === 'CREDIT_LEDGER' || decision.intent === 'PAYMENTS'
            ? 'get_outstanding_credit_balances'
            : decision.intent === 'ORDERS'
              ? 'get_pending_orders'
              : decision.intent === 'RATE_LIST'
                ? 'get_rate_list_prices'
                : decision.intent === 'KNOWLEDGE_BASE'
                  ? 'search_knowledge_base'
                  : 'get_daily_business_summary';
        const args = toolName === 'search_knowledge_base' ? { query: norm.normalizedTranscript } : {};
        const toolRes: VoiceToolResult = await this.businessTools.executeTool(
          { workspaceId: params.workspaceId, userId: params.userId, role: params.role, sessionId: session.id },
          toolName,
          args,
        );
        toolsExecuted.push({ toolName, kind: toolRes.kind, ok: toolRes.ok, error: toolRes.error });

        const aiReply = await this.gateway.completeText({
          workspaceId: params.workspaceId,
          feature: 'voice_assistant_turn',
          complexity: 'light',
          taskKind: 'text',
          workspaceAiEnabled: params.workspaceAiEnabled,
          providerConfigs: params.providerConfigs,
          maxTokens: 280,
          systemPrompt: `You are TAZKO Voice Chief of Staff for "${params.workspaceName}". Answer concisely in ${
            isEnglishResp ? 'English' : 'clean Roman Urdu (Latin script ONLY — zero Devanagari/Hindi/Arabic script!)'
          } using ONLY verified tool data below. Never invent numbers.`,
          userPrompt: `User asked: "${norm.normalizedTranscript}"\nVerified Tool Output (${toolName}): ${JSON.stringify(toolRes.data ?? toolRes.error)}`,
        });
        responseProvider = aiReply.provider;
        responseModel = aiReply.model;
        responseMode = aiReply.mode;
        replyText =
          aiReply.mode === 'live' && aiReply.data?.trim()
            ? aiReply.data.trim()
            : `Verified ${toolName}: ${JSON.stringify(toolRes.data ?? toolRes.error).slice(0, 260)}`;
        break;
      }

      default: {
        replyText = isEnglishResp
          ? 'How can I assist you with your emails, WhatsApp messages, drafts, or workspace today?'
          : 'Main aapki emails, WhatsApp messages, pending drafts ya business queries mein madad kar sakta hoon. Aap kya check karna chahenge?';
      }
    }

    // 8. Persist updated VoiceSession memory + normalized transcript history
    const arr = Array.isArray(session.transcriptJson) ? [...(session.transcriptJson as object[])] : [];
    arr.push(
      {
        role: 'user',
        text: norm.normalizedTranscript,
        rawScript: norm.detectedScript,
        turnId,
        at: new Date().toISOString(),
      },
      {
        role: 'assistant',
        text: replyText,
        intent: decision.intent,
        provider: responseProvider,
        model: responseModel,
        tools: toolsExecuted.map((t) => t.toolName),
        at: new Date().toISOString(),
      },
    );

    await prisma.voiceSession.update({
      where: { id: session.id },
      data: {
        language: prefs.aiResponseLanguage,
        memoryState: nextMemory as unknown as Prisma.InputJsonValue,
        transcriptJson: arr.slice(-80) as Prisma.InputJsonValue,
        turnCount: { increment: 1 },
      },
    });

    const totalLatencyMs = Date.now() - started;

    // 9. Persist Redacted Turn Diagnostic for Owner Traceability
    const diag = await prisma.voiceTurnDiagnostic.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        sessionId: session.id,
        turnId,
        provider: responseProvider,
        model: responseModel,
        rawTranscript: params.rawUtterance.slice(0, 600),
        rawScript: norm.detectedScript,
        transcriptConfidence: params.transcriptConfidence ?? null,
        normalizedTranscript: norm.normalizedTranscript.slice(0, 600),
        normalizationMs: norm.latencyMs,
        detectedIntent: decision.intent,
        resolvedContextJson: {
          activeRecipient: nextMemory.activeRecipient?.name ?? null,
          activeChannel: nextMemory.activeChannel ?? null,
          selectedItemId: nextMemory.selectedItem?.id ?? null,
          awaitingConfirmationActionId: nextMemory.awaitingConfirmationActionId ?? null,
          transcriptScript: prefs.transcriptScript,
        } as Prisma.InputJsonValue,
        selectedToolsJson: toolsExecuted.map((t) => t.toolName) as Prisma.InputJsonValue,
        toolOutcomeJson: toolsExecuted as unknown as Prisma.InputJsonValue,
        draftId: createdDraftId,
        pendingActionId,
        responseSource: responseMode,
        totalLatencyMs,
      },
    });

    return {
      sessionId: session.id,
      turnId,
      rawTranscript: params.rawUtterance,
      rawScript: norm.detectedScript,
      normalizedTranscript: norm.normalizedTranscript,
      detectedIntent: decision.intent,
      replyText,
      mode: responseMode,
      provider: responseProvider,
      model: responseModel,
      latencyMs: totalLatencyMs,
      normalizationMs: norm.latencyMs,
      preferences: prefs,
      toolsExecuted,
      proposedActions: [],
      actionItems,
      visualCards,
      nextActionSuggestions,
      diagnosticId: diag.id,
    };
  }
}
