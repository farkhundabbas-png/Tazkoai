import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AI_PROVIDER_CAPABILITIES,
  AiGateway,
  resolveModelForTask,
  type AiFallbackPolicy,
  type AiProviderConfig,
  type AiProviderName,
} from '@tazko/ai';
import { Prisma, prisma } from '@tazko/database';
import { decryptSecret } from '@tazko/security';
import { getLanguageByCode, type WorkspaceRole } from '@tazko/shared';
import crypto from 'node:crypto';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { CommunicationIntelligenceService } from '../communication/communication-intelligence.service.js';
import { VoiceOrchestratorService } from './voice-orchestrator.service.js';
import { BUSINESS_VOICE_TOOL_SCHEMAS, VoiceToolsService, type VoiceToolResult } from './voice-tools.service.js';

/**
 * Reused verbatim from verified AI-VOICE `voice-session.service.ts`:
 * "One Brain" architecture — Azure Realtime is strictly microphone + speaker (`create_response: false`),
 * while TAZKO's grounded backend executes tools and produces verified answers.
 */
const ONE_BRAIN_REALTIME_INSTRUCTIONS = [
  'You are the audio interface for TAZKO AI Communication Chief of Staff. You are not the assistant.',
  'Your only jobs are to transcribe what the user says verbatim in their spoken language (English, Urdu, Roman Urdu, Arabic, Hindi) without translating, and to read out grounded text you are given.',
  'Never answer questions yourself. Never claim an email or WhatsApp message was sent or an order was changed.',
].join('\n');

interface VoiceSessionMemory {
  briefingItems?: Array<{
    index: number;
    kind: 'email_thread' | 'conversation';
    id: string;
    channel: string;
    accountId?: string;
    accountLabel?: string;
    sender: string;
    subjectOrTitle: string;
    priority: string;
  }>;
  selectedItem?: { kind: 'email_thread' | 'conversation'; id: string; subjectOrTitle: string; channel: string };
  activeChannel?: string;
  activeAccountId?: string;
  activeActionIds?: string[];
  lastEditedActionId?: string;
}

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const AZURE_SETUP_GUIDE = [
  '1. In Azure Portal (portal.azure.com) or Azure AI Foundry (ai.azure.com), open your Azure OpenAI / AI Services resource.',
  '2. Copy the Resource Endpoint (e.g. https://<your-resource>.openai.azure.com) and API Key (or configure Microsoft Entra ID Service Principal).',
  '3. Under Deployments, verify the exact Deployment Names you created (e.g. gpt-4o-mini, gpt-4o, whisper, text-embedding-3-small, tts-1, gpt-realtime).',
  '4. Enter the Endpoint, Auth Method, Credentials, and Deployment Names in Settings & AI → Provider Profiles → Azure OpenAI.',
  '5. Click Test All Capabilities to verify Text, JSON, Translation, Vision, Audio, Embeddings, TTS, and Realtime WebRTC independently.',
];

@ApiTags('TAZKO Voice Assistant & Business Tools')
@Controller('api/v1/workspaces/:workspaceId/voice')
export class VoiceController {
  private readonly gateway = new AiGateway();

  constructor(
    @Inject(VoiceToolsService) private readonly tools: VoiceToolsService,
    @Inject(CommunicationIntelligenceService) private readonly commIntel: CommunicationIntelligenceService,
    @Inject(VoiceOrchestratorService) private readonly orchestrator: VoiceOrchestratorService,
  ) {}

  private async resolveWorkspaceAiConfigs(workspaceId: string): Promise<{
    workspace: Awaited<ReturnType<typeof prisma.workspace.findUniqueOrThrow>>;
    budgetExceeded: boolean;
    configs: AiProviderConfig[];
    voiceChatConfigs: AiProviderConfig[];
    realtimeConfigs: AiProviderConfig[];
    ttsConfigs: AiProviderConfig[];
  }> {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const [todaySpend, monthSpend, profiles] = await Promise.all([
      prisma.aiUsageLog.aggregate({ where: { workspaceId, createdAt: { gte: startOfDay } }, _sum: { estimatedCostUsd: true } }),
      prisma.aiUsageLog.aggregate({ where: { workspaceId, createdAt: { gte: startOfMonth } }, _sum: { estimatedCostUsd: true } }),
      prisma.aiProviderProfile.findMany({ where: { workspaceId, enabled: true }, orderBy: [{ isPrimary: 'desc' }, { updatedAt: 'desc' }] }),
    ]);

    const dailyBudget = Number(ws.aiDailyBudgetUsd ?? 2);
    const monthlyBudget = Number(ws.aiMonthlyBudgetUsd ?? 50);
    const budgetExceeded =
      (dailyBudget > 0 && Number(todaySpend._sum.estimatedCostUsd ?? 0) >= dailyBudget) ||
      (monthlyBudget > 0 && Number(monthSpend._sum.estimatedCostUsd ?? 0) >= monthlyBudget);

    const configs: AiProviderConfig[] = [];

    // 1. Saved multi-provider profiles (primary first, then explicitly approved fallbacks)
    const orderedProfiles = profiles.filter((p) => p.isPrimary || p.isApprovedFallback || p.provider === ws.aiProvider);
    for (const p of orderedProfiles) {
      let creds: Record<string, string> = {};
      if (p.encryptedCredentials) {
        try {
          creds = JSON.parse(decryptSecret(p.encryptedCredentials, ENC_KEY())) as Record<string, string>;
        } catch {
          creds = {};
        }
      }
      const provider = p.provider as AiProviderName;
      const caps = AI_PROVIDER_CAPABILITIES[provider];
      if (!caps) continue;
      if (!creds.apiKey && !creds.entraClientSecret && provider !== 'local') continue;
      let rtApiKey: string | undefined;
      if (p.realtimeApiKeyEnc) {
        try {
          rtApiKey = (JSON.parse(decryptSecret(p.realtimeApiKeyEnc, ENC_KEY())) as { apiKey?: string }).apiKey;
        } catch {
          rtApiKey = undefined;
        }
      }
      configs.push({
        provider,
        apiKey: creds.apiKey || creds.bearerToken,
        baseUrl: p.endpoint ?? undefined,
        region: p.region ?? undefined,
        apiVersion: p.apiVersion ?? caps.defaultApiVersion,
        authMethod: (p.authMethod as 'API_KEY' | 'ENTRA_ID') || 'API_KEY',
        entraTenantId: creds.entraTenantId,
        entraClientId: creds.entraClientId,
        entraClientSecret: creds.entraClientSecret,
        lightModel: p.lightModel || caps.recommendedLightModel,
        heavyModel: p.heavyModel || caps.recommendedHeavyModel,
        structuredModel: p.structuredModel,
        translationModel: p.translationModel,
        visionModel: p.visionModel,
        audioModel: p.audioModel,
        embeddingModel: p.embeddingModel ?? caps.recommendedEmbeddingModel,
        embeddingDims: p.embeddingDims ?? caps.recommendedEmbeddingDims ?? 768,
        ttsModel: provider === 'azure_openai' ? (p.ttsModel?.trim() || undefined) : (p.ttsModel ?? caps.recommendedTtsModel),
        ttsVoice: p.ttsVoice ?? 'alloy',
        realtimeModel: p.realtimeModel ?? caps.recommendedRealtimeModel,
        realtimeEndpoint: p.realtimeEndpoint ?? undefined,
        realtimeApiKey: rtApiKey,
        realtimeTranscriptionModel: p.realtimeTranscriptionModel ?? 'gpt-live-transcribe',
        fallbackPolicy: (ws.aiFallbackPolicy as AiFallbackPolicy) || 'MANUAL',
      });
    }

    // 2. Always include Workspace primary encrypted key if not already in profiles (preserves existing Gemini key!)
    if (ws.aiEncryptedApiKey && !configs.some((c) => c.provider === ws.aiProvider)) {
      try {
        const key = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
        const provider = ws.aiProvider as AiProviderName;
        const caps = AI_PROVIDER_CAPABILITIES[provider] ?? AI_PROVIDER_CAPABILITIES.gemini;
        configs.unshift({
          provider,
          apiKey: key,
          baseUrl: ws.aiBaseUrl ?? undefined,
          region: ws.aiRegion ?? undefined,
          apiVersion: ws.aiApiVersion ?? caps.defaultApiVersion,
          authMethod: (ws.aiAuthMethod as 'API_KEY' | 'ENTRA_ID') || 'API_KEY',
          lightModel: ws.aiLightModel || caps.recommendedLightModel,
          heavyModel: ws.aiHeavyModel || caps.recommendedHeavyModel,
          structuredModel: ws.aiStructuredModel,
          translationModel: ws.aiTranslationModel,
          visionModel: ws.aiVisionModel,
          audioModel: ws.aiAudioModel,
          embeddingModel: ws.aiEmbeddingModel ?? caps.recommendedEmbeddingModel,
          embeddingDims: ws.aiEmbeddingDims ?? 768,
          ttsModel: provider === 'azure_openai' ? (ws.aiTtsModel?.trim() || undefined) : (ws.aiTtsModel ?? caps.recommendedTtsModel),
          ttsVoice: ws.aiTtsVoice ?? 'alloy',
          realtimeModel: ws.aiRealtimeModel ?? caps.recommendedRealtimeModel,
          fallbackPolicy: (ws.aiFallbackPolicy as AiFallbackPolicy) || 'MANUAL',
        });
      } catch {
        // ignore corrupted key
      }
    }

    // Also inspect ALL enabled profiles specifically for Realtime & TTS capability (if configured on Azure/OpenAI)
    const allEnabledConfigs: AiProviderConfig[] = [...configs];
    for (const p of profiles) {
      if (allEnabledConfigs.some((c) => c.provider === p.provider)) continue;
      if (!p.encryptedCredentials) continue;
      try {
        const creds = JSON.parse(decryptSecret(p.encryptedCredentials, ENC_KEY())) as Record<string, string>;
        const provider = p.provider as AiProviderName;
        const caps = AI_PROVIDER_CAPABILITIES[provider];
        if (!caps || (!creds.apiKey && !creds.entraClientSecret)) continue;
        let rtApiKey: string | undefined;
        if (p.realtimeApiKeyEnc) {
          try {
            rtApiKey = (JSON.parse(decryptSecret(p.realtimeApiKeyEnc, ENC_KEY())) as { apiKey?: string }).apiKey;
          } catch {
            rtApiKey = undefined;
          }
        }
        allEnabledConfigs.push({
          provider,
          apiKey: creds.apiKey || creds.bearerToken,
          baseUrl: p.endpoint ?? undefined,
          region: p.region ?? undefined,
          apiVersion: p.apiVersion ?? caps.defaultApiVersion,
          authMethod: (p.authMethod as 'API_KEY' | 'ENTRA_ID') || 'API_KEY',
          entraTenantId: creds.entraTenantId,
          entraClientId: creds.entraClientId,
          entraClientSecret: creds.entraClientSecret,
          lightModel: p.lightModel || caps.recommendedLightModel,
          heavyModel: p.heavyModel || caps.recommendedHeavyModel,
          ttsModel: p.ttsModel ?? caps.recommendedTtsModel,
          ttsVoice: p.ttsVoice ?? 'alloy',
          realtimeModel: p.realtimeModel ?? caps.recommendedRealtimeModel,
          realtimeEndpoint: p.realtimeEndpoint ?? undefined,
          realtimeApiKey: rtApiKey,
          realtimeTranscriptionModel: p.realtimeTranscriptionModel ?? 'gpt-live-transcribe',
        });
      } catch {
        // ignore
      }
    }

    const realtimeConfigs = allEnabledConfigs.filter(
      (c) =>
        AI_PROVIDER_CAPABILITIES[c.provider]?.supportsRealtime &&
        Boolean(c.realtimeModel) &&
        (c.provider !== 'azure_openai' || Boolean(c.realtimeEndpoint || c.baseUrl)),
    );
    const ttsConfigs = allEnabledConfigs.filter(
      (c) => AI_PROVIDER_CAPABILITIES[c.provider]?.supportsTts && Boolean(c.ttsModel) && (c.provider !== 'azure_openai' || Boolean(c.baseUrl)),
    );

    // Prefer Azure OpenAI deployment as the conversational Voice brain when configured & enabled,
    // STRICTLY honoring workspace `aiFallbackPolicy` (NEVER silently switch providers when policy is MANUAL!).
    const wsFallbackPolicy = ((ws.aiFallbackPolicy as AiFallbackPolicy) || 'MANUAL');
    const allowCrossProviderFallback = wsFallbackPolicy === 'CROSS_PROVIDER_EXPLICIT';
    const azureVoiceCfg = allEnabledConfigs.find(
      (c) => c.provider === 'azure_openai' && Boolean(c.baseUrl) && Boolean(c.apiKey || c.entraClientSecret),
    );
    const voiceChatConfigs: AiProviderConfig[] = azureVoiceCfg
      ? [
          { ...azureVoiceCfg, fallbackPolicy: wsFallbackPolicy },
          ...(allowCrossProviderFallback ? configs.filter((c) => c.provider !== 'azure_openai') : []),
        ]
      : allowCrossProviderFallback
        ? configs
        : configs.slice(0, 1);

    return { workspace: ws, budgetExceeded, configs, voiceChatConfigs, realtimeConfigs, ttsConfigs };
  }

  @RequirePermission('ai:use')
  @Get('preferences')
  async getPreferences(@Req() req: AuthenticatedRequest) {
    const preferences = await this.orchestrator.getUserPreferences(req.auth!.userId);
    return { preferences };
  }

  @RequirePermission('ai:use')
  @Patch('preferences')
  async updatePreferences(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const patch = z
      .object({
        spokenLanguage: z.string().min(2).max(20).optional(),
        transcriptLanguage: z.string().min(2).max(20).optional(),
        transcriptScript: z.enum(['ROMAN_URDU', 'URDU_SCRIPT', 'ENGLISH', 'HINDI_SCRIPT', 'ORIGINAL']).optional(),
        aiResponseLanguage: z.string().min(2).max(20).optional(),
        aiSpokenLanguage: z.string().min(2).max(20).optional(),
        outboundLanguage: z.string().min(2).max(30).optional(),
        autoDetect: z.boolean().optional(),
        codeSwitchingEnabled: z.boolean().optional(),
        preferredVoice: z.string().min(2).max(24).optional(),
        assistantStyle: z.enum(['NATURAL_FRIENDLY', 'PROFESSIONAL', 'EXECUTIVE']).optional(),
        responseVerbosity: z.enum(['CONCISE', 'BALANCED', 'DETAILED']).optional(),
        speakingSpeed: z.number().min(0.8).max(1.25).optional(),
        approvalMode: z.enum(['VISUAL_ONLY', 'VOICE_SCOPED', 'BOTH']).optional(),
        voiceProviderPreference: z.enum(['AUTO', 'AZURE_OPENAI', 'GEMINI']).optional(),
      })
      .parse(body ?? {});
    const preferences = await this.orchestrator.updateUserPreferences(req.auth!.userId, patch);
    return { preferences };
  }

  @RequirePermission('ai:use')
  @Post('preferences/reset')
  async resetPreferences(@Req() req: AuthenticatedRequest) {
    const preferences = await this.orchestrator.resetUserPreferences(req.auth!.userId);
    return { preferences };
  }

  @RequirePermission('ai:use')
  @Get('diagnostics')
  async listDiagnostics(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const rows = await prisma.voiceTurnDiagnostic.findMany({
      where: { workspaceId, userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return { diagnostics: rows };
  }

  @RequirePermission('ai:use')
  @Get('capabilities')
  async getVoiceCapabilities(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    const expiryCutoff = new Date(Date.now() - 30 * 60 * 1000);
    // Cleanly expire stale or legacy-messaging VoiceProposedAction items so old confirmation cards never conflict!
    await prisma.voiceProposedAction.updateMany({
      where: {
        workspaceId,
        status: 'PENDING_CONFIRMATION',
        OR: [
          { createdAt: { lt: expiryCutoff } },
          { toolName: { in: ['prepare_whatsapp_message', 'prepare_telegram_message', 'draft_customer_reply'] } },
        ],
      },
      data: { status: 'EXPIRED', resolvedAt: new Date() },
    });

    const [pendingActions, pendingDrafts, preferences, activeChallenge, latestTtsHealth] = await Promise.all([
      prisma.voiceProposedAction.findMany({
        where: { workspaceId, userId: req.auth!.userId, status: 'PENDING_CONFIRMATION' },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.communicationActionItem.findMany({
        where: { workspaceId, userId: req.auth!.userId, status: { in: ['PENDING_REVIEW', 'APPROVED'] } },
        orderBy: { updatedAt: 'desc' },
        take: 15,
      }),
      this.orchestrator.getUserPreferences(req.auth!.userId),
      prisma.voiceApprovalChallenge.findFirst({
        where: { workspaceId, userId: req.auth!.userId, status: 'ACTIVE', expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.aiCapabilityHealth.findFirst({
        where: { workspaceId, capability: 'tts' },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    const preferredConfigs = this.selectVoiceChatConfigsByPreference(ctx.voiceChatConfigs, ctx.configs, preferences.voiceProviderPreference);
    const primary = preferredConfigs[0] ?? ctx.configs[0] ?? null;
    const rt = ctx.realtimeConfigs[0] ?? null;
    const tts = ctx.ttsConfigs[0] ?? null;
    const stt = ctx.configs.find((c) => AI_PROVIDER_CAPABILITIES[c.provider]?.supportsAudio) ?? null;

    // Determine honest Offline Spoken TTS availability:
    // Never mark TTS Ready when no explicit Azure TTS deployment is configured OR when the latest live TTS test failed.
    const latestTtsFailed =
      latestTtsHealth?.status === 'FAILED' || latestTtsHealth?.status === 'UNSUPPORTED';
    const ttsVerifiedPassed = latestTtsHealth?.status === 'PASSED';
    const ttsAvailable = Boolean(tts) && ctx.workspace.aiEnabled && !ctx.budgetExceeded && !latestTtsFailed;
    const ttsStatus: 'READY' | 'CONFIGURED_UNVERIFIED' | 'FAILED' | 'NOT_CONFIGURED' = !tts
      ? 'NOT_CONFIGURED'
      : latestTtsFailed
        ? 'FAILED'
        : ttsVerifiedPassed
          ? 'READY'
          : 'CONFIGURED_UNVERIFIED';
    const ttsReason = !tts
      ? 'No explicit TTS deployment is configured in this workspace. Add a TTS deployment (e.g. tts-1) under Provider Profiles to enable offline spoken briefings.'
      : latestTtsFailed
        ? 'The configured TTS deployment failed live verification (e.g. deployment not found on Azure). Live Realtime voice still works; deploy or update a TTS model to enable offline spoken briefings.'
        : ttsVerifiedPassed
          ? 'Verified TTS deployment ready for offline spoken briefings.'
          : 'TTS deployment configured; run a capability test under Provider Profiles to verify live offline speech.';

    return {
      aiEnabled: ctx.workspace.aiEnabled,
      budgetExceeded: ctx.budgetExceeded,
      workspaceMode: ctx.workspace.mode,
      realtimeAvailable: Boolean(rt) && ctx.workspace.aiEnabled && !ctx.budgetExceeded,
      realtimeProvider: rt?.provider ?? null,
      realtimeModel: rt ? resolveModelForTask(rt, 'realtime') : null,
      ttsAvailable,
      ttsStatus,
      ttsReason,
      ttsProvider: ttsAvailable && tts ? tts.provider : 'browser_speech_synthesis',
      ttsModel: ttsAvailable && tts ? resolveModelForTask(tts, 'tts') : 'web-speech-api',
      sttAvailable: Boolean(stt),
      sttProvider: stt?.provider ?? 'browser_speech_recognition',
      llmAvailable: Boolean(primary) && ctx.workspace.aiEnabled && !ctx.budgetExceeded,
      llmProvider: primary?.provider ?? 'deterministic_fallback',
      llmModel: primary ? resolveModelForTask(primary, 'text') : 'deterministic-local',
      supportedVoices: ['coral', 'alloy', 'ash', 'ballad', 'echo', 'sage', 'shimmer', 'verse'],
      availableTools: BUSINESS_VOICE_TOOL_SCHEMAS.map((t) => ({ name: t.name, kind: t.kind, description: t.description })),
      pendingActions,
      pendingDrafts,
      activeChallenge,
      preferences,
      azureSetupGuide: AZURE_SETUP_GUIDE,
    };
  }

  private selectVoiceChatConfigsByPreference(
    voiceChatConfigs: AiProviderConfig[],
    defaultConfigs: AiProviderConfig[],
    pref: string,
    wsFallbackPolicy: string = 'MANUAL',
  ): AiProviderConfig[] {
    const allowFallback = wsFallbackPolicy === 'CROSS_PROVIDER_EXPLICIT';
    if (pref === 'GEMINI') {
      const gem = defaultConfigs.find((c) => c.provider === 'gemini');
      if (!gem) return allowFallback ? defaultConfigs : defaultConfigs.slice(0, 1);
      return allowFallback
        ? [gem, ...voiceChatConfigs.filter((c) => c.provider !== 'gemini')]
        : [gem];
    }
    if (pref === 'AZURE_OPENAI') {
      const az = voiceChatConfigs.find((c) => c.provider === 'azure_openai');
      if (!az) return allowFallback ? defaultConfigs : defaultConfigs.slice(0, 1);
      return allowFallback
        ? [az, ...defaultConfigs.filter((c) => c.provider !== 'azure_openai')]
        : [az];
    }
    const base = voiceChatConfigs.length > 0 ? voiceChatConfigs : defaultConfigs;
    return allowFallback ? base : base.slice(0, 1);
  }

  /**
   * Mints a short-lived ephemeral WebRTC session for Azure OpenAI / OpenAI Realtime API,
   * or cleanly initiates a tracked FALLBACK_PIPELINE session using the workspace's active AI (e.g. Gemini).
   */
  @RequirePermission('ai:use')
  @Post('realtime-session')
  async createVoiceSession(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        language: z.string().default('ur'),
        voice: z.string().default('alloy'),
        preferRealtime: z.boolean().default(true),
      })
      .parse(body ?? {});

    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    if (!ctx.workspace.aiEnabled) {
      throw new ForbiddenException('Workspace AI Firewall is active — enable AI in Settings to use Voice Assistant.');
    }
    if (ctx.budgetExceeded) {
      throw new ForbiddenException('Workspace AI budget exceeded — increase budget in Settings & AI.');
    }

    const lang = getLanguageByCode(data.language);
    const instructions = `You are TAZKO Voice Assistant (AI Communication Chief of Staff) for "${ctx.workspace.name}" (${ctx.workspace.mode} Mode, Currency: ${ctx.workspace.currency}). Speak naturally and concisely in ${lang.label} (${lang.native}). Always call business tools to look up real orders, sales, Khata balances, messages, rate list, or knowledge base — NEVER invent amounts or customer details. For ANY outbound WhatsApp/Telegram message, order creation, rate update, or Khata entry, ALWAYS call the corresponding proposed-action tool and ask the user for explicit confirmation before sending or committing.`;

    if (data.preferRealtime && ctx.realtimeConfigs.length > 0) {
      const rt = await this.gateway.createRealtimeSession({
        workspaceId,
        instructions,
        voice: data.voice,
        tools: BUSINESS_VOICE_TOOL_SCHEMAS.map(({ type, name, description, parameters }) => ({ type, name, description, parameters })),
        workspaceAiEnabled: ctx.workspace.aiEnabled,
        providerConfigs: ctx.realtimeConfigs,
      });

      if (rt.ok && rt.ephemeralToken && rt.callsUrl) {
        const session = await prisma.voiceSession.create({
          data: {
            workspaceId,
            userId: req.auth!.userId,
            mode: 'REALTIME_WEBRTC',
            provider: rt.provider,
            model: rt.model,
            language: data.language,
            voice: rt.voice,
            status: 'ACTIVE',
          },
        });
        return {
          sessionId: session.id,
          mode: 'REALTIME_WEBRTC' as const,
          provider: rt.provider,
          model: rt.model,
          voice: rt.voice,
          ephemeralToken: rt.ephemeralToken,
          callsUrl: rt.callsUrl,
          expiresAt: rt.expiresAt,
          tools: BUSINESS_VOICE_TOOL_SCHEMAS,
        };
      }

      // If Realtime session mint failed, fall back cleanly with honest diagnostic note
      const primary = ctx.configs[0];
      const session = await prisma.voiceSession.create({
        data: {
          workspaceId,
          userId: req.auth!.userId,
          mode: 'FALLBACK_PIPELINE',
          provider: primary?.provider ?? 'deterministic_fallback',
          model: primary ? (resolveModelForTask(primary, 'text') ?? 'deterministic') : 'deterministic',
          language: data.language,
          voice: data.voice,
          status: 'ACTIVE',
        },
      });
      return {
        sessionId: session.id,
        mode: 'FALLBACK_PIPELINE' as const,
        provider: session.provider,
        model: session.model,
        voice: data.voice,
        realtimeFallbackReason: rt.errorMessage ?? 'Realtime endpoint unavailable; using STT + LLM + TTS fallback pipeline.',
      };
    }

    const primary = ctx.configs[0];
    const session = await prisma.voiceSession.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        mode: 'FALLBACK_PIPELINE',
        provider: primary?.provider ?? 'deterministic_fallback',
        model: primary ? (resolveModelForTask(primary, 'text') ?? 'deterministic') : 'deterministic',
        language: data.language,
        voice: data.voice,
        status: 'ACTIVE',
      },
    });
    return {
      sessionId: session.id,
      mode: 'FALLBACK_PIPELINE' as const,
      provider: session.provider,
      model: session.model,
      voice: data.voice,
      realtimeFallbackReason:
        'Azure OpenAI Realtime deployment is not yet configured; running live STT + Business-Aware LLM + Speech voice pipeline.',
    };
  }

  /**
   * Server-side WebRTC SDP Negotiation (reused from verified AI-VOICE `azure-realtime.provider.ts`).
   * Browser posts SDP offer -> server mints ephemeral token, exchanges SDP with Azure `?webrtcfilter=on`,
   * discards token immediately -> returns ONLY `sdpAnswer`. ZERO credentials ever touch the browser!
   */
  @RequirePermission('ai:use')
  @Post('realtime-negotiate')
  async negotiateRealtimeWebRtc(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        sdpOffer: z.string().min(20),
        language: z.string().default('ur'),
        voice: z.string().default('alloy'),
        assistantMode: z.enum(['SIMPLE', 'ADVANCED']).default('ADVANCED'),
      })
      .parse(body);

    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    if (!ctx.workspace.aiEnabled) {
      throw new ForbiddenException('Workspace AI Firewall is active.');
    }
    if (ctx.budgetExceeded) {
      throw new ForbiddenException('Workspace AI budget exceeded.');
    }
    if (ctx.realtimeConfigs.length === 0) {
      throw new BadRequestException('No Realtime speech-to-speech provider is configured for this workspace.');
    }

    const negotiated = await this.gateway.negotiateRealtimeCall({
      workspaceId,
      sdpOffer: data.sdpOffer,
      instructions: ONE_BRAIN_REALTIME_INSTRUCTIONS,
      voice: data.voice,
      workspaceAiEnabled: ctx.workspace.aiEnabled,
      providerConfigs: ctx.realtimeConfigs,
    });

    if (!negotiated.ok || !negotiated.sdpAnswer) {
      throw new BadRequestException(negotiated.errorMessage ?? 'Realtime WebRTC negotiation failed');
    }

    const session = await prisma.voiceSession.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        mode: 'REALTIME_WEBRTC',
        assistantMode: data.assistantMode,
        callId: negotiated.callId ?? null,
        provider: negotiated.provider,
        model: negotiated.model,
        language: data.language,
        voice: negotiated.voice,
        status: 'ACTIVE',
      },
    });

    return {
      sessionId: session.id,
      mode: 'REALTIME_WEBRTC' as const,
      provider: negotiated.provider,
      model: negotiated.model,
      voice: negotiated.voice,
      transcriptionModel: negotiated.transcriptionModel,
      sdpAnswer: negotiated.sdpAnswer,
      callId: negotiated.callId ?? null,
    };
  }

  /**
   * Executes a single conversational turn for the Voice Assistant:
   * 1. Handles Conversational Session Memory (briefing drill-down, channel/account briefing, topic search,
   *    voice-to-email, multi-channel commands, batch reply drafting, voice editing of drafts!).
   * 2. Routes business queries into all 24 validated TAZKO business tools.
   * 3. Synthesizes a grounded spoken reply + visual Source Cards + contextual Next-Action Suggestions!
   */
  @RequirePermission('ai:use')
  @Post('turn')
  async runVoiceTurn(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        utterance: z.string().min(1).max(2000),
        sessionId: z.string().optional(),
        turnId: z.string().max(120).optional(),
        transcriptConfidence: z.number().min(0).max(1).nullable().optional(),
        language: z.string().optional(),
        assistantMode: z.enum(['SIMPLE', 'ADVANCED']).optional(),
      })
      .parse(body);

    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    if (!ctx.workspace.aiEnabled) {
      throw new ForbiddenException('Workspace AI Firewall blocks Voice Assistant processing.');
    }
    if (ctx.budgetExceeded) {
      throw new ForbiddenException('Workspace AI budget exceeded.');
    }

    const prefs = await this.orchestrator.getUserPreferences(req.auth!.userId);
    const chosenConfigs = this.selectVoiceChatConfigsByPreference(
      ctx.voiceChatConfigs,
      ctx.configs,
      prefs.voiceProviderPreference,
      ctx.workspace.aiFallbackPolicy,
    );

    return this.orchestrator.runOrchestratedTurn({
      workspaceId,
      workspaceName: ctx.workspace.name,
      workspaceMode: ctx.workspace.mode,
      workspaceAiEnabled: ctx.workspace.aiEnabled,
      userId: req.auth!.userId,
      role: (req.auth!.role ?? 'VIEWER') as WorkspaceRole,
      rawUtterance: data.utterance,
      sessionId: data.sessionId,
      turnId: data.turnId,
      transcriptConfidence: data.transcriptConfidence,
      assistantMode: data.assistantMode,
      providerConfigs: chosenConfigs,
    });
  }

  /**
   * Direct server-side tool execution bridge for active WebRTC Realtime sessions.
   */
  @RequirePermission('ai:use')
  @Post('tools/execute')
  async executeRealtimeTool(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        toolName: z.string().min(2),
        arguments: z.record(z.unknown()).default({}),
        sessionId: z.string().optional(),
      })
      .parse(body);

    const res = await this.tools.executeTool(
      {
        workspaceId,
        userId: req.auth!.userId,
        role: (req.auth!.role ?? 'VIEWER') as WorkspaceRole,
        sessionId: data.sessionId,
      },
      data.toolName,
      data.arguments,
    );
    return { result: res };
  }

  /**
   * Multipart audio upload for the Voice Assistant microphone fallback pipeline.
   */
  @RequirePermission('ai:use')
  @Post('transcribe')
  async transcribeVoiceInput(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    if (!ctx.workspace.aiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks audio transcription');
    if (ctx.budgetExceeded) throw new ForbiddenException('Workspace AI budget exceeded');

    const file = await (req as unknown as { file: () => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }).file();
    if (!file) throw new BadRequestException('Audio file is required');
    const cleanMime = (file.mimetype || 'audio/webm').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!cleanMime.startsWith('audio/')) {
      throw new BadRequestException('Only audio/* uploads are permitted for voice transcription');
    }
    const buffer = await file.toBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > 15 * 1024 * 1024) {
      throw new BadRequestException('Audio payload must be between 1 byte and 15 MB');
    }

    const res = await this.gateway.transcribeAudio({
      workspaceId,
      audioBuffer: buffer,
      mimeType: file.mimetype || 'audio/webm',
      fileName: file.filename || 'voice.webm',
      workspaceAiEnabled: ctx.workspace.aiEnabled,
      providerConfigs: ctx.configs,
    });
    return {
      transcript: res.data?.transcript ?? '',
      detectedLanguage: res.data?.detectedLanguage ?? 'ur',
      mode: res.mode,
      provider: res.provider,
      model: res.model,
      warning: res.warning,
    };
  }

  /**
   * Text-to-Speech synthesis endpoint (Azure OpenAI / OpenAI TTS when configured, honest browser fallback otherwise).
   */
  @RequirePermission('ai:use')
  @Post('tts')
  async synthesizeVoiceReply(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z.object({ text: z.string().min(1).max(2000), voice: z.string().optional() }).parse(body);
    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    if (!ctx.workspace.aiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks TTS');
    if (ctx.budgetExceeded) throw new ForbiddenException('Workspace AI budget exceeded');

    const res = await this.gateway.synthesizeSpeech({
      workspaceId,
      text: data.text,
      voice: data.voice,
      workspaceAiEnabled: ctx.workspace.aiEnabled,
      providerConfigs: ctx.ttsConfigs,
    });

    if (res.ok && res.audioBuffer) {
      return {
        mode: 'live' as const,
        provider: res.provider,
        model: res.model,
        mimeType: res.mimeType,
        audioBase64: res.audioBuffer.toString('base64'),
        latencyMs: res.latencyMs,
      };
    }

    return {
      mode: 'browser_fallback' as const,
      provider: 'browser_speech_synthesis',
      model: 'web-speech-api',
      reason: res.errorMessage,
    };
  }

  @RequirePermission('ai:use')
  @Get('actions')
  async listProposedActions(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const actions = await prisma.voiceProposedAction.findMany({
      where: { workspaceId, userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    return { actions };
  }

  @RequirePermission('ai:use')
  @Post('actions/:actionId/confirm')
  async confirmAction(
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tools.confirmProposedAction(
      { workspaceId, userId: req.auth!.userId, role: (req.auth!.role ?? 'VIEWER') as WorkspaceRole },
      actionId,
    );
  }

  @RequirePermission('ai:use')
  @Post('actions/:actionId/cancel')
  async cancelAction(
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const updated = await prisma.voiceProposedAction.updateMany({
      where: { id: actionId, workspaceId, userId: req.auth!.userId, status: 'PENDING_CONFIRMATION' },
      data: { status: 'CANCELLED', resolvedAt: new Date() },
    });
    return { ok: true, cancelled: updated.count > 0 };
  }

  @RequirePermission('ai:use')
  @Post('sessions/:sessionId/end')
  async endSession(
    @Param('workspaceId') workspaceId: string,
    @Param('sessionId') sessionId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    // Invalidate ONLY this user's active scoped voice approval challenges when their session ends!
    await prisma.voiceApprovalChallenge.updateMany({
      where: { workspaceId, userId: req.auth!.userId, sessionId, status: 'ACTIVE' },
      data: { status: 'INVALIDATED', invalidatedReason: 'Voice session ended' },
    });
    const { durationSec = 0 } = z.object({ durationSec: z.number().int().min(0).default(0) }).parse(body ?? {});
    await prisma.voiceSession.updateMany({
      where: { id: sessionId, workspaceId, userId: req.auth!.userId },
      data: { status: 'ENDED', durationSec, endedAt: new Date() },
    });
    return { ok: true };
  }

  private async planVoiceTools(
    utterance: string,
    configs: AiProviderConfig[],
    workspaceAiEnabled: boolean,
    workspaceId: string,
  ): Promise<Array<{ name: string; args: Record<string, unknown> }>> {
    const toolMenu = BUSINESS_VOICE_TOOL_SCHEMAS.map((t) => `- ${t.name} (${t.kind}): ${t.description} | args: ${JSON.stringify(t.parameters)}`).join('\n');

    if (configs.length > 0) {
      const schema = z.object({
        calls: z
          .array(
            z.object({
              name: z.string(),
              args: z.record(z.unknown()).default({}),
            }),
          )
          .max(3),
      });
      const plan = await this.gateway.completeStructured(
        {
          workspaceId,
          feature: 'voice_tool_router',
          complexity: 'light',
          taskKind: 'structuredJson',
          workspaceAiEnabled,
          providerConfigs: configs,
          maxTokens: 320,
          systemPrompt: `You are TAZKO's strict tool router. Given the user's spoken request (in English, Roman Urdu, Urdu, or Arabic), select 1-2 exact tools from the list below with valid JSON args. Return ONLY JSON: {"calls":[{"name":"...","args":{}}]}.
Tools:\n${toolMenu}`,
          userPrompt: utterance,
        },
        schema,
        () => ({ calls: this.deterministicRouteVoiceTools(utterance) }),
      );
      if (plan.mode === 'live' && plan.data?.calls?.length) {
        const validNames = new Set(BUSINESS_VOICE_TOOL_SCHEMAS.map((t) => t.name));
        const filtered = plan.data.calls
          .filter((c) => validNames.has(c.name))
          .map((c) => ({ name: c.name, args: (c.args ?? {}) as Record<string, unknown> }));
        if (filtered.length > 0) return filtered;
      }
    }

    return this.deterministicRouteVoiceTools(utterance);
  }

  private deterministicRouteVoiceTools(utterance: string): Array<{ name: string; args: Record<string, unknown> }> {
    const lower = utterance.toLowerCase();

    // e.g. "Ali ko WhatsApp pe bolo ke order ready hai"
    const waMatch = utterance.match(/([a-zA-Z\u0600-\u06FF]+)\s+ko\s+whatsapp\s+(?:pe|par|per)?\s*(?:bolo|bhejo|message karo|keh do)\s*(?:ke|kay|k)?\s*(.+)/i)
      ?? utterance.match(/whatsapp\s+([a-zA-Z]+)\s+(?:that|saying|:)?\s*(.+)/i);
    if (waMatch) {
      return [{ name: 'prepare_whatsapp_message', args: { customerQuery: waMatch[1]!.trim(), message: waMatch[2]!.trim() } }];
    }

    const tgMatch = utterance.match(/([a-zA-Z\u0600-\u06FF]+)\s+ko\s+telegram\s+(?:pe|par)?\s*(?:bolo|bhejo)\s*(?:ke)?\s*(.+)/i)
      ?? utterance.match(/telegram\s+([a-zA-Z]+)\s+(?:that|saying|:)?\s*(.+)/i);
    if (tgMatch) {
      return [{ name: 'prepare_telegram_message', args: { customerQuery: tgMatch[1]!.trim(), message: tgMatch[2]!.trim() } }];
    }

    if (/\b(khata|udhaar|udhar|receivable|balance|credit|lena hai|baqiya|payment due)\b/i.test(lower)) {
      return [{ name: 'get_outstanding_credit_balances', args: {} }];
    }
    if (/\b(rate|price|qeemat|aata|chawal|oil|sugar|cheeni)\b/i.test(lower)) {
      return [{ name: 'get_rate_list_prices', args: {} }];
    }
    if (/\b(sales|becha|bikri|revenue|kamai)\b/i.test(lower)) {
      return [{ name: 'get_daily_sales', args: {} }];
    }
    if (/\b(order|delivery|rider|parcel)\b/i.test(lower)) {
      return [{ name: 'get_pending_orders', args: {} }];
    }
    if (/\b(unread|reply|messages|inbox|chats|missed)\b/i.test(lower)) {
      return [{ name: 'get_unread_conversations', args: {} }];
    }
    if (/\b(promise|commitment|wada|overdue)\b/i.test(lower)) {
      return [{ name: 'get_commitments', args: {} }];
    }
    if (/\b(policy|return|delivery fee|dha|faq|knowledge)\b/i.test(lower)) {
      return [{ name: 'search_knowledge_base', args: { query: utterance } }];
    }
    if (/\b(team|agent|workload)\b/i.test(lower)) {
      return [{ name: 'get_team_workload', args: {} }];
    }

    return [{ name: 'get_daily_business_summary', args: {} }];
  }

  private buildDeterministicVoiceReply(executed: VoiceToolResult[], langCode: string): string {
    const proposal = executed.find((e) => e.proposedAction)?.proposedAction;
    if (proposal) {
      return langCode === 'en'
        ? `I have prepared this action for your approval: ${proposal.title}. ${proposal.summary}. Please confirm if you want me to proceed.`
        : `Maine yeh action tayyar kar liya hai: ${proposal.title}. ${proposal.summary}. Kya main isay confirm kar doon?`;
    }
    const err = executed.find((e) => !e.ok)?.error;
    if (err) return err;
    const first = executed[0];
    if (!first?.data) return 'Business data checked.';
    return `Verified workspace data (${first.toolName}): ${JSON.stringify(first.data).slice(0, 260)}`;
  }

  /**
   * Handles Advanced Conversational Chief-of-Staff flows with persistent VoiceSessionMemory:
   * - Level 1 Overall Briefing ("Aaj ki important messages batao" / "What's important today?")
   * - Level 2 Channel / Account Briefing ("Sirf WhatsApp ki detail batao" / "Company Outlook ki important emails batao")
   * - Topic-Based Search ("INSOCTOR project se related sab messages batao")
   * - Level 3 Conversation Continuity Drill-Down ("Pehli wali detail mein batao" / "Management wali")
   * - Batch Reply Drafting ("In sab ke replies draft karo")
   * - Voice Editing of Existing Draft ("Management wali email short aur formal kar do" / "Make it shorter")
   * - Multi-Channel Voice Command ("Email management... and WhatsApp the technical team...")
   * - Voice-to-Email ("Email Ahmed and tell him the quotation is ready")
   */
  private async tryHandleCommunicationIntent(params: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    sessionId: string;
    utterance: string;
    language: string;
    memory: VoiceSessionMemory;
  }): Promise<{
    replyText: string;
    mode: string;
    provider: string;
    model: string;
    latencyMs: number;
    toolsExecuted: Array<{ toolName: string; kind: 'READ_ONLY' | 'PROPOSED_ACTION'; ok: boolean }>;
    actionItems?: Array<Record<string, unknown>>;
    visualCards?: Array<Record<string, unknown>>;
    nextActionSuggestions?: Array<{ label: string; prompt: string; actionType: string }>;
    nextMemory: VoiceSessionMemory;
  } | null> {
    const started = Date.now();
    const text = params.utterance.trim();
    const lower = text.toLowerCase();
    const nextMemory: VoiceSessionMemory = { ...params.memory };

    // 1. Voice Editing of an existing draft in Action Queue ("short aur formal kar do" / "make it shorter" / "more formal")
    if (
      /\b(short|shorter|formal|formalize|expand|friendly|rewrite|edit)\b/i.test(lower) &&
      (nextMemory.activeActionIds?.length || nextMemory.lastEditedActionId)
    ) {
      const candidateIds = nextMemory.activeActionIds ?? (nextMemory.lastEditedActionId ? [nextMemory.lastEditedActionId] : []);
      const actions = await prisma.communicationActionItem.findMany({
        where: { id: { in: candidateIds }, workspaceId: params.workspaceId, userId: params.userId, status: { in: ['PENDING_REVIEW', 'APPROVED'] } },
      });
      if (actions.length > 0) {
        // Pick matching target (e.g. "management" / "email" / "whatsapp") or most recent
        const target =
          actions.find((a) =>
            (lower.includes('management') && `${a.recipientName} ${a.recipientAddress} ${a.subject ?? ''}`.toLowerCase().includes('management')) ||
            (lower.includes('whatsapp') && a.channel.toUpperCase() === 'WHATSAPP') ||
            (lower.includes('email') && ['EMAIL', 'GMAIL', 'OUTLOOK', 'IMAP_SMTP'].includes(a.channel.toUpperCase())),
          ) ?? actions[0]!;

        const actionKind = /\b(short|shorter)\b/i.test(lower)
          ? 'SHORTEN'
          : /\b(formal|formalize)\b/i.test(lower)
            ? 'FORMALIZE'
            : /\b(expand|detail)\b/i.test(lower)
              ? 'EXPAND'
              : 'IMPROVE';

        const revised = await this.commIntel.generateChannelDraft({
          workspaceId: params.workspaceId,
          userId: params.userId,
          channel: target.channel,
          instruction: text,
          recipientName: target.recipientName,
          recipientIdentifier: target.recipientAddress,
          accountId: target.accountId,
          replyToSubject: target.subject ?? undefined,
          action: actionKind,
          existingDraft: target.bodyPlain,
          explicitTone: /\bformal\b/i.test(lower) ? 'EXECUTIVE_FORMAL' : /\bfriendly\b/i.test(lower) ? 'FRIENDLY' : undefined,
          explicitLength: /\b(short|shorter)\b/i.test(lower) ? 'VERY_SHORT' : undefined,
        });

        const updated = await prisma.communicationActionItem.update({
          where: { id: target.id },
          data: {
            subject: revised.subject ?? target.subject,
            bodyPlain: revised.bodyPlain,
            // Material edit ALWAYS invalidates any previous approval!
            status: 'PENDING_REVIEW',
            approvedAt: null,
            approvalInvalidatedAt: target.status === 'APPROVED' ? new Date() : target.approvalInvalidatedAt,
          },
        });
        nextMemory.lastEditedActionId = updated.id;
        return {
          replyText: `Maine "${updated.recipientName}" (${updated.channel}) ka draft update kar diya hai${updated.subject ? ` — Subject: "${updated.subject}"` : ''}. Please screen par review karke confirm karein.`,
          mode: revised.mode,
          provider: revised.provider,
          model: revised.model,
          latencyMs: Date.now() - started,
          toolsExecuted: [{ toolName: 'update_draft', kind: 'PROPOSED_ACTION', ok: true }],
          actionItems: [updated as unknown as Record<string, unknown>],
          nextActionSuggestions: [{ label: 'Approve & Send updated draft', prompt: 'Theek hai approve kar do', actionType: 'APPROVE' }],
          nextMemory,
        };
      }
    }

    // 2. Multi-Channel Voice Command ("Email management ... and WhatsApp technical team ...")
    if (/\bemail\b/i.test(lower) && /\bwhatsapp\b/i.test(lower)) {
      const accounts = await prisma.communicationAccount.findMany({
        where: { workspaceId: params.workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
        take: 3,
      });
      const sendAccount = accounts.find((a) => this.commIntel.canAccessAccount(a, params.userId, params.role)) ?? null;
      const emailDraft = await this.commIntel.generateChannelDraft({
        workspaceId: params.workspaceId,
        userId: params.userId,
        channel: sendAccount?.provider ?? 'EMAIL',
        instruction: text,
        recipientName: 'Management Team',
        recipientIdentifier: 'management@company.com',
        accountId: sendAccount?.id,
        explicitTone: 'EXECUTIVE_FORMAL',
      });
      const waDraft = await this.commIntel.generateChannelDraft({
        workspaceId: params.workspaceId,
        userId: params.userId,
        channel: 'WHATSAPP',
        instruction: text,
        recipientName: 'Technical Team',
        recipientIdentifier: 'technical-team',
        explicitLength: 'CONCISE',
      });

      const batchId = `multi_${Date.now()}`;
      const [emailAct, waAct] = await Promise.all([
        prisma.communicationActionItem.create({
          data: {
            workspaceId: params.workspaceId,
            userId: params.userId,
            sessionId: params.sessionId,
            batchId,
            channel: sendAccount?.provider ?? 'EMAIL',
            accountId: sendAccount?.id ?? null,
            recipientName: 'Management Team',
            recipientAddress: 'management@company.com',
            subject: emailDraft.subject ?? 'Project Progress Update',
            bodyPlain: emailDraft.bodyPlain,
            missingInfoWarningsJson: emailDraft.missingInfoWarnings as Prisma.InputJsonValue,
            status: 'PENDING_REVIEW',
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            idempotencyKey: `multi_email_${batchId}_${crypto.randomBytes(3).toString('hex')}`,
          },
        }),
        prisma.communicationActionItem.create({
          data: {
            workspaceId: params.workspaceId,
            userId: params.userId,
            sessionId: params.sessionId,
            batchId,
            channel: 'WHATSAPP',
            recipientName: 'Technical Team',
            recipientAddress: 'technical-team',
            bodyPlain: waDraft.bodyPlain,
            missingInfoWarningsJson: waDraft.missingInfoWarnings as Prisma.InputJsonValue,
            status: 'PENDING_REVIEW',
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            idempotencyKey: `multi_wa_${batchId}_${crypto.randomBytes(3).toString('hex')}`,
          },
        }),
      ]);

      nextMemory.activeActionIds = [emailAct.id, waAct.id];
      return {
        replyText: `Maine 2 alag channel-specific drafts tayyar kar diye hain: (1) Management ke liye professional Email ("${emailAct.subject}"), aur (2) Technical Team ke liye mukhtasar WhatsApp message. Dono screen par review aur approval ke liye ready hain.`,
        mode: emailDraft.mode,
        provider: emailDraft.provider,
        model: emailDraft.model,
        latencyMs: Date.now() - started,
        toolsExecuted: [
          { toolName: 'draft_email_reply', kind: 'PROPOSED_ACTION', ok: true },
          { toolName: 'draft_chat_reply', kind: 'PROPOSED_ACTION', ok: true },
        ],
        actionItems: [emailAct as unknown as Record<string, unknown>, waAct as unknown as Record<string, unknown>],
        nextActionSuggestions: [{ label: 'Make management email shorter', prompt: 'Management wali email short aur formal kar do', actionType: 'EDIT_DRAFT' }],
        nextMemory,
      };
    }

    // 3. Batch Reply Drafting ("In sab ke replies draft karo" / "draft replies to all")
    if (/\b(in sab|all important|sab ke|baqi sab|batch)\b/i.test(lower) && /\b(draft|reply|replies|jawab)\b/i.test(lower)) {
      let targets = (nextMemory.briefingItems ?? []).slice(0, 6).map((b) => ({ kind: b.kind, id: b.id }));
      if (targets.length === 0) {
        const overall = await this.commIntel.getOverallBriefing({
          workspaceId: params.workspaceId,
          userId: params.userId,
          role: params.role,
          dateFrom: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        });
        targets = overall.items.filter((i) => i.needsReply).slice(0, 5).map((i) => ({ kind: i.kind, id: i.id }));
      }
      if (targets.length === 0) {
        return {
          replyText: 'Filhaal koi reply-pending email ya message nahi mila jis ka draft banaya jaye.',
          mode: 'live',
          provider: 'tazko',
          model: 'communication-engine',
          latencyMs: Date.now() - started,
          toolsExecuted: [{ toolName: 'draft_batch_replies', kind: 'PROPOSED_ACTION', ok: true }],
          nextMemory,
        };
      }
      const batch = await this.commIntel.createBatchReplyDrafts({
        workspaceId: params.workspaceId,
        userId: params.userId,
        role: params.role,
        sessionId: params.sessionId,
        targets,
      });
      nextMemory.activeActionIds = batch.items.map((i) => String(i.id));
      return {
        replyText: `Maine ${batch.createdCount} channel-specific reply drafts tayyar kar diye hain (${batch.skippedCount} automated/non-reply items skip kiye gaye). Aap har draft screen par dekh kar edit ya approve kar sakte hain.`,
        mode: 'live',
        provider: 'tazko',
        model: 'channel-aware-ai',
        latencyMs: Date.now() - started,
        toolsExecuted: [{ toolName: 'draft_batch_replies', kind: 'PROPOSED_ACTION', ok: true }],
        actionItems: batch.items,
        nextActionSuggestions: [{ label: 'Shorten first draft', prompt: 'Make it shorter and more formal', actionType: 'EDIT_DRAFT' }],
        nextMemory,
      };
    }

    // 4. Draft Reply to Selected Item from Conversation Memory ("Iska professional reply draft karo")
    if (
      (/\b(iska|is ka|this one|reply draft|jawab draft)\b/i.test(lower) && /\b(draft|reply|jawab)\b/i.test(lower)) &&
      nextMemory.selectedItem
    ) {
      const sel = nextMemory.selectedItem;
      const batch = await this.commIntel.createBatchReplyDrafts({
        workspaceId: params.workspaceId,
        userId: params.userId,
        role: params.role,
        sessionId: params.sessionId,
        targets: [{ kind: sel.kind, id: sel.id, instruction: text }],
      });
      nextMemory.activeActionIds = batch.items.map((i) => String(i.id));
      const first = batch.items[0] as { subject?: string; recipientName?: string; channel?: string } | undefined;
      return {
        replyText: first
          ? `"${sel.subjectOrTitle}" ke liye ${first.channel} reply draft tayyar hai${first.subject ? ` (Subject: "${first.subject}")` : ''}. Review karke approve kar dein.`
          : 'Is communication par AI drafting policy ya permissions ki wajah se draft nahi ban saka.',
        mode: 'live',
        provider: 'tazko',
        model: 'channel-aware-ai',
        latencyMs: Date.now() - started,
        toolsExecuted: [{ toolName: sel.kind === 'email_thread' ? 'draft_email_reply' : 'draft_chat_reply', kind: 'PROPOSED_ACTION', ok: batch.createdCount > 0 }],
        actionItems: batch.items,
        nextMemory,
      };
    }

    // 5. Voice-to-Email ("Email Ahmed and tell him the quotation is ready...")
    const emailCmd = text.match(/^(?:send\s+(?:an?\s+)?)?email\s+(?:to\s+)?([a-zA-Z0-9._@ -]{2,40}?)(?:\s+(?:and\s+tell\s+him|saying|that|about|:)\s+)(.+)$/i);
    if (emailCmd) {
      const recipientRaw = emailCmd[1]!.trim();
      const bodyInstruction = emailCmd[2]!.trim();
      const accounts = await prisma.communicationAccount.findMany({
        where: { workspaceId: params.workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
      });
      const sendAccount = accounts.find((a) => this.commIntel.canAccessAccount(a, params.userId, params.role)) ?? null;
      const recipProfile = await prisma.recipientProfile.findFirst({
        where: {
          workspaceId: params.workspaceId,
          OR: [
            { displayName: { contains: recipientRaw, mode: 'insensitive' } },
            { emailOrHandle: { contains: recipientRaw, mode: 'insensitive' } },
          ],
        },
      });
      const recipientAddress = recipProfile?.emailOrHandle ?? (recipientRaw.includes('@') ? recipientRaw : `${recipientRaw.toLowerCase().replace(/\s+/g, '.')}@example.com`);
      const draft = await this.commIntel.generateChannelDraft({
        workspaceId: params.workspaceId,
        userId: params.userId,
        channel: sendAccount?.provider ?? 'EMAIL',
        instruction: bodyInstruction,
        recipientName: recipProfile?.displayName ?? recipientRaw,
        recipientIdentifier: recipientAddress,
        accountId: sendAccount?.id,
      });
      const actionItem = await prisma.communicationActionItem.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          sessionId: params.sessionId,
          channel: sendAccount?.provider ?? 'EMAIL',
          accountId: sendAccount?.id ?? null,
          recipientName: recipProfile?.displayName ?? recipientRaw,
          recipientAddress,
          subject: draft.subject ?? 'Business Update',
          bodyPlain: draft.bodyPlain,
          missingInfoWarningsJson: draft.missingInfoWarnings as Prisma.InputJsonValue,
          status: 'PENDING_REVIEW',
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          idempotencyKey: `v2e_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        },
      });
      nextMemory.activeActionIds = [actionItem.id];
      return {
        replyText: `${actionItem.recipientName} (${recipientAddress}) ke liye professional email draft ready hai — Subject: "${actionItem.subject}". Sending account: ${sendAccount?.displayName ?? 'Default Email'}. Kya main isay approve karke send kar doon?`,
        mode: draft.mode,
        provider: draft.provider,
        model: draft.model,
        latencyMs: Date.now() - started,
        toolsExecuted: [{ toolName: 'draft_email_reply', kind: 'PROPOSED_ACTION', ok: true }],
        actionItems: [actionItem as unknown as Record<string, unknown>],
        nextMemory,
      };
    }

    // 6. Level 3 Conversation Continuity Drill-Down ("Pehli wali detail mein batao" / "first email" / "second one")
    if (
      /\b(pehli|first one|first email|doosri|second one|second email|detail mein|tell me more|parh kar sunao|read the)\b/i.test(lower) &&
      (nextMemory.briefingItems?.length ?? 0) > 0
    ) {
      const idx = /\b(doosri|second)\b/i.test(lower) ? 1 : /\b(teesri|third)\b/i.test(lower) ? 2 : 0;
      const picked =
        (lower.includes('management')
          ? nextMemory.briefingItems!.find((b) => `${b.sender} ${b.subjectOrTitle}`.toLowerCase().includes('management'))
          : null) ??
        nextMemory.briefingItems![idx] ??
        nextMemory.briefingItems![0]!;

      nextMemory.selectedItem = {
        kind: picked.kind,
        id: picked.id,
        subjectOrTitle: picked.subjectOrTitle,
        channel: picked.channel,
      };

      if (picked.kind === 'email_thread') {
        const thread = await prisma.emailThread.findFirst({
          where: { id: picked.id, workspaceId: params.workspaceId },
          include: {
            account: { select: { displayName: true, emailAddress: true, provider: true } },
            messages: { orderBy: { receivedAt: 'asc' }, include: { attachments: { select: { id: true, filename: true, mimeType: true } } } },
          },
        });
        const latest = thread?.messages[thread.messages.length - 1];
        const summary = latest
          ? `Email "${thread.subject}" (${thread.account.displayName}) — From ${latest.fromName || latest.fromEmail}: ${latest.latestVisibleText.slice(0, 320)}.`
          : `Email "${picked.subjectOrTitle}" selected.`;
        return {
          replyText: `${summary} Kya main iska professional reply draft kar doon?`,
          mode: 'live',
          provider: 'tazko',
          model: 'thread-intelligence',
          latencyMs: Date.now() - started,
          toolsExecuted: [{ toolName: 'get_email_thread', kind: 'READ_ONLY', ok: true }],
          visualCards: [
            {
              kind: 'email_thread',
              id: picked.id,
              title: picked.subjectOrTitle,
              channel: picked.channel,
              sender: latest?.fromEmail ?? picked.sender,
              priority: thread?.priority ?? picked.priority,
              bodyPreview: latest?.latestVisibleText.slice(0, 400) ?? '',
              attachments: latest?.attachments ?? [],
            },
          ],
          nextActionSuggestions: [{ label: 'Draft professional reply', prompt: 'Iska professional reply draft karo', actionType: 'DRAFT_REPLY' }],
          nextMemory,
        };
      }
    }

    // 7. Topic-Based Cross-Channel Search ("INSOCTOR project se related..." / "related to ..." / "quotation maangi")
    const topicMatch =
      text.match(/\b([A-Za-z0-9_-]{3,40})\s+(?:project|se\s+related)\b/i) ??
      text.match(/(?:related\s+to|about\s+project)\s+([A-Za-z0-9_-]{2,40})/i);
    if (topicMatch || /\b(quotation maangi|payment related emails|deployment-related)\b/i.test(lower)) {
      const q = topicMatch?.[1] ?? (lower.includes('quotation') ? 'quotation' : lower.includes('payment') ? 'payment' : 'deployment');
      const found = await this.commIntel.searchCommunications({
        workspaceId: params.workspaceId,
        userId: params.userId,
        role: params.role,
        query: q,
      });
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
      return {
        replyText: found.spokenSummary,
        mode: 'live',
        provider: 'tazko',
        model: 'topic-search',
        latencyMs: Date.now() - started,
        toolsExecuted: [{ toolName: 'search_communications', kind: 'READ_ONLY', ok: true }],
        visualCards: found.results.slice(0, 5).map((r) => ({
          kind: r.kind,
          id: r.id,
          title: r.title,
          channel: r.channel,
          accountLabel: r.accountLabel,
          priority: r.priority,
          bodyPreview: r.excerpt,
        })),
        nextActionSuggestions:
          found.results.length > 0
            ? [{ label: 'Inspect #1 result', prompt: 'Pehli wali detail mein batao', actionType: 'DRILL_DOWN' }]
            : [],
        nextMemory,
      };
    }

    // 8. Level 2 Channel / Account Briefing ("Sirf WhatsApp ki detail batao" / "Company Outlook ki important emails batao")
    if (/\b(sirf|only|company outlook|personal gmail|sales mailbox|outlook ki|gmail ki|whatsapp ki|telegram ki)\b/i.test(lower)) {
      const channel =
        lower.includes('whatsapp')
          ? 'WHATSAPP'
          : lower.includes('telegram')
            ? 'TELEGRAM'
            : lower.includes('outlook')
              ? 'OUTLOOK'
              : lower.includes('gmail')
                ? 'GMAIL'
                : undefined;
      const accountQuery = lower.includes('company')
        ? 'company'
        : lower.includes('personal')
          ? 'personal'
          : lower.includes('sales')
            ? 'sales'
            : undefined;
      const lvl2 = await this.commIntel.getChannelOrAccountBriefing({
        workspaceId: params.workspaceId,
        userId: params.userId,
        role: params.role,
        channel,
        accountQuery,
      });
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
      nextMemory.activeChannel = channel;
      return {
        replyText: lvl2.spokenSummary,
        mode: 'live',
        provider: 'tazko',
        model: 'briefing-engine-l2',
        latencyMs: Date.now() - started,
        toolsExecuted: [{ toolName: accountQuery ? 'get_account_briefing' : 'get_channel_briefing', kind: 'READ_ONLY', ok: true }],
        visualCards: lvl2.items.slice(0, 5).map((i) => ({
          kind: i.kind,
          id: i.id,
          title: i.subjectOrTitle,
          channel: i.channel,
          accountLabel: i.accountLabel,
          priority: i.priority,
          priorityReason: i.priorityReason,
          bodyPreview: i.preview,
        })),
        nextActionSuggestions:
          lvl2.items.length > 0
            ? [
                { label: 'Inspect #1 item', prompt: 'Pehli wali detail mein batao', actionType: 'DRILL_DOWN' },
                { label: 'Draft replies for these', prompt: 'In sab ke replies draft karo', actionType: 'BATCH_DRAFT' },
              ]
            : [],
        nextMemory,
      };
    }

    // 9. Level 1 Overall Cross-Channel Briefing ("Aaj ki important messages batao" / "What's important today?" / "daily briefing")
    if (
      /\b(important messages|important emails|daily briefing|aaj kya important|aaj ki important|koi urgent message|what'?s important today)\b/i.test(
        lower,
      )
    ) {
      const lvl1 = await this.commIntel.getOverallBriefing({
        workspaceId: params.workspaceId,
        userId: params.userId,
        role: params.role,
        dateFrom: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      });
      nextMemory.briefingItems = lvl1.items.map((i) => ({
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
      return {
        replyText: lvl1.spokenSummary,
        mode: 'live',
        provider: 'tazko',
        model: 'briefing-engine-l1',
        latencyMs: Date.now() - started,
        toolsExecuted: [{ toolName: 'get_overall_briefing', kind: 'READ_ONLY', ok: true }],
        visualCards: lvl1.items.slice(0, 6).map((i) => ({
          kind: i.kind,
          id: i.id,
          title: i.subjectOrTitle,
          channel: i.channel,
          accountLabel: i.accountLabel,
          priority: i.priority,
          priorityReason: i.priorityReason,
          bodyPreview: i.preview,
        })),
        nextActionSuggestions: lvl1.nextActionSuggestions,
        nextMemory,
      };
    }

    return null;
  }
}
