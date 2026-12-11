import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AI_PROVIDER_CAPABILITIES,
  AiGateway,
  resolveModelForTask,
  type AiFallbackPolicy,
  type AiProviderConfig,
  type AiProviderName,
} from '@tazko/ai';
import { prisma } from '@tazko/database';
import { decryptSecret } from '@tazko/security';
import { getLanguageByCode, type WorkspaceRole } from '@tazko/shared';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { BUSINESS_VOICE_TOOL_SCHEMAS, VoiceToolsService, type VoiceToolResult } from './voice-tools.service.js';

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

  constructor(@Inject(VoiceToolsService) private readonly tools: VoiceToolsService) {}

  private async resolveWorkspaceAiConfigs(workspaceId: string): Promise<{
    workspace: Awaited<ReturnType<typeof prisma.workspace.findUniqueOrThrow>>;
    budgetExceeded: boolean;
    configs: AiProviderConfig[];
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
        ttsModel: p.ttsModel ?? caps.recommendedTtsModel,
        ttsVoice: p.ttsVoice ?? 'alloy',
        realtimeModel: p.realtimeModel ?? caps.recommendedRealtimeModel,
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
          ttsModel: ws.aiTtsModel ?? caps.recommendedTtsModel,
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
        });
      } catch {
        // ignore
      }
    }

    const realtimeConfigs = allEnabledConfigs.filter(
      (c) => AI_PROVIDER_CAPABILITIES[c.provider]?.supportsRealtime && Boolean(c.realtimeModel) && (c.provider !== 'azure_openai' || Boolean(c.baseUrl)),
    );
    const ttsConfigs = allEnabledConfigs.filter(
      (c) => AI_PROVIDER_CAPABILITIES[c.provider]?.supportsTts && Boolean(c.ttsModel) && (c.provider !== 'azure_openai' || Boolean(c.baseUrl)),
    );

    return { workspace: ws, budgetExceeded, configs, realtimeConfigs, ttsConfigs };
  }

  @RequirePermission('ai:use')
  @Get('capabilities')
  async getVoiceCapabilities(@Param('workspaceId') workspaceId: string) {
    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    const pendingActions = await prisma.voiceProposedAction.findMany({
      where: { workspaceId, status: 'PENDING_CONFIRMATION' },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    const primary = ctx.configs[0] ?? null;
    const rt = ctx.realtimeConfigs[0] ?? null;
    const tts = ctx.ttsConfigs[0] ?? null;
    const stt = ctx.configs.find((c) => AI_PROVIDER_CAPABILITIES[c.provider]?.supportsAudio) ?? null;

    return {
      aiEnabled: ctx.workspace.aiEnabled,
      budgetExceeded: ctx.budgetExceeded,
      workspaceMode: ctx.workspace.mode,
      realtimeAvailable: Boolean(rt) && ctx.workspace.aiEnabled && !ctx.budgetExceeded,
      realtimeProvider: rt?.provider ?? null,
      realtimeModel: rt ? resolveModelForTask(rt, 'realtime') : null,
      ttsAvailable: Boolean(tts),
      ttsProvider: tts?.provider ?? 'browser_speech_synthesis',
      ttsModel: tts ? resolveModelForTask(tts, 'tts') : 'web-speech-api',
      sttAvailable: Boolean(stt),
      sttProvider: stt?.provider ?? 'browser_speech_recognition',
      llmAvailable: Boolean(primary) && ctx.workspace.aiEnabled && !ctx.budgetExceeded,
      llmProvider: primary?.provider ?? 'deterministic_fallback',
      llmModel: primary ? resolveModelForTask(primary, 'text') : 'deterministic-local',
      supportedVoices: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'],
      availableTools: BUSINESS_VOICE_TOOL_SCHEMAS.map((t) => ({ name: t.name, kind: t.kind, description: t.description })),
      pendingActions,
      azureSetupGuide: AZURE_SETUP_GUIDE,
    };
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
   * Executes a single conversational turn for the Voice Assistant:
   * 1. Routes intent into validated business tool calls (read-only OR proposed-action).
   * 2. Executes read-only tools directly & persists proposed actions for explicit confirmation.
   * 3. Generates a natural spoken reply grounded strictly in real tool output.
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
        language: z.string().default('ur'),
      })
      .parse(body);

    const ctx = await this.resolveWorkspaceAiConfigs(workspaceId);
    if (!ctx.workspace.aiEnabled) {
      throw new ForbiddenException('Workspace AI Firewall blocks Voice Assistant processing.');
    }
    if (ctx.budgetExceeded) {
      throw new ForbiddenException('Workspace AI budget exceeded.');
    }

    const lang = getLanguageByCode(data.language);
    const toolCtx = {
      workspaceId,
      userId: req.auth!.userId,
      role: (req.auth!.role ?? 'VIEWER') as WorkspaceRole,
      sessionId: data.sessionId,
    };

    // 1. Plan tool call(s) via structured LLM output (with reliable deterministic multilingual fallback)
    const plannedTools = await this.planVoiceTools(data.utterance, ctx.configs, ctx.workspace.aiEnabled, workspaceId);

    // 2. Execute each planned tool safely (read-only runs directly; mutating creates PENDING_CONFIRMATION proposal!)
    const executed: VoiceToolResult[] = [];
    for (const call of plannedTools.slice(0, 3)) {
      try {
        const res = await this.tools.executeTool(toolCtx, call.name, call.args);
        executed.push(res);
      } catch (err) {
        executed.push({
          toolName: call.name,
          kind: 'READ_ONLY',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 3. Synthesize natural, grounded spoken reply from tool results
    const toolFacts = JSON.stringify(
      executed.map((e) => ({
        tool: e.toolName,
        kind: e.kind,
        ok: e.ok,
        ...(e.data ? { data: e.data } : {}),
        ...(e.proposedAction ? { proposedAction: { title: e.proposedAction.title, summary: e.proposedAction.summary, status: 'AWAITING_USER_CONFIRMATION' } } : {}),
        ...(e.error ? { error: e.error } : {}),
      })),
    );

    const aiReply = await this.gateway.completeText({
      workspaceId,
      feature: 'voice_assistant_turn',
      complexity: 'light',
      taskKind: 'text',
      workspaceAiEnabled: ctx.workspace.aiEnabled,
      providerConfigs: ctx.configs,
      maxTokens: 320,
      systemPrompt: `You are TAZKO Voice Assistant for "${ctx.workspace.name}" (${ctx.workspace.mode} Mode). Speak naturally and concisely (2-4 short sentences ideal for voice playback) in ${lang.label} (${lang.native}).
CRITICAL RULES:
- Use ONLY numbers, names, balances, orders, and messages present in the verified Tool Results JSON.
- NEVER invent sales figures, customer names, prices, or payments.
- If a tool created a proposedAction (status AWAITING_USER_CONFIRMATION), clearly read back the exact recipient & message/amount and explicitly ask the user to confirm before sending or saving.
- If an error or ambiguity occurred, explain it politely and ask for clarification.`,
      userPrompt: `User said: "${data.utterance}"\n\nVerified Tool Results:\n${toolFacts}`,
    });

    await prisma.aiUsageLog.create({
      data: {
        workspaceId,
        feature: 'voice_assistant_turn',
        provider: aiReply.provider,
        model: aiReply.model,
        mode: aiReply.mode,
        success: aiReply.mode === 'live',
        errorCode: aiReply.errorCode ?? null,
        inputTokens: aiReply.inputTokens,
        outputTokens: aiReply.outputTokens,
        estimatedCostUsd: aiReply.estimatedCostUsd,
        latencyMs: aiReply.latencyMs,
      },
    });

    const replyText =
      aiReply.mode === 'live' && aiReply.data?.trim()
        ? aiReply.data.trim()
        : this.buildDeterministicVoiceReply(executed, lang.code);

    // Persist transcript turn if session exists
    if (data.sessionId) {
      const existing = await prisma.voiceSession.findFirst({ where: { id: data.sessionId, workspaceId } });
      if (existing) {
        const arr = Array.isArray(existing.transcriptJson) ? [...(existing.transcriptJson as object[])] : [];
        arr.push(
          { role: 'user', text: data.utterance, at: new Date().toISOString() },
          {
            role: 'assistant',
            text: replyText,
            provider: aiReply.provider,
            model: aiReply.model,
            tools: executed.map((e) => e.toolName),
            at: new Date().toISOString(),
          },
        );
        await prisma.voiceSession.update({ where: { id: existing.id }, data: { transcriptJson: arr } });
      }
    }

    return {
      sessionId: data.sessionId ?? null,
      replyText,
      mode: aiReply.mode,
      provider: aiReply.provider,
      model: aiReply.model,
      latencyMs: aiReply.latencyMs,
      warning: aiReply.warning,
      toolsExecuted: executed.map((e) => ({ toolName: e.toolName, kind: e.kind, ok: e.ok, error: e.error })),
      proposedActions: executed.filter((e) => e.proposedAction).map((e) => e.proposedAction!),
    };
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
    const buffer = await file.toBuffer();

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
  async listProposedActions(@Param('workspaceId') workspaceId: string) {
    const actions = await prisma.voiceProposedAction.findMany({
      where: { workspaceId },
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
  async cancelAction(@Param('workspaceId') workspaceId: string, @Param('actionId') actionId: string) {
    const updated = await prisma.voiceProposedAction.updateMany({
      where: { id: actionId, workspaceId, status: 'PENDING_CONFIRMATION' },
      data: { status: 'CANCELLED', resolvedAt: new Date() },
    });
    return { ok: true, cancelled: updated.count > 0 };
  }

  @RequirePermission('ai:use')
  @Post('sessions/:sessionId/end')
  async endSession(@Param('workspaceId') workspaceId: string, @Param('sessionId') sessionId: string, @Body() body: unknown) {
    const { durationSec = 0 } = z.object({ durationSec: z.number().int().min(0).default(0) }).parse(body ?? {});
    await prisma.voiceSession.updateMany({
      where: { id: sessionId, workspaceId },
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
}
