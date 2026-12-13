import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AI_CAPABILITY_NAMES,
  AI_PROVIDER_CAPABILITIES,
  AiFirewallBlockedError,
  AiGateway,
  estimateCostUsd,
  evaluateToneGuard,
  hybridScoreChunk,
  normalizeModelId,
  resolveModelForTask,
  sanitizeProviderError,
  suggestModelAlternatives,
  validateAiEndpointUrl,
  type AiCapabilityName,
  type AiFallbackPolicy,
  type AiProviderConfig,
  type AiProviderName,
  type CapabilityTestResult,
  type DiscoveredModel,
  type ModelRecommendation,
} from '@tazko/ai';
import { matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import { decryptSecret, encryptSecret, hashToken, safeFetchExternalText, validateSafeExternalUrlWithDns } from '@tazko/security';
import { getLanguageByCode, getPlanEntitlements } from '@tazko/shared';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { extractDocumentText } from '../../common/document-parser.js';
import { StorageService } from '../../common/storage.service.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const MODEL_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

function resolveDateRange(range?: string, fromStr?: string, toStr?: string): { from?: Date; to?: Date } {
  const now = new Date();
  if (range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start, to: now };
  }
  if (range === 'yesterday') {
    const start = new Date(now);
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { from: start, to: end };
  }
  if (range === '7d') {
    return { from: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), to: now };
  }
  if (range === '30d') {
    return { from: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000), to: now };
  }
  if (range === 'custom' && (fromStr || toStr)) {
    return {
      from: fromStr ? new Date(fromStr) : undefined,
      to: toStr ? new Date(toStr) : undefined,
    };
  }
  return {};
}

export type GlobalAiStatus =
  | 'AI_ACTIVE'
  | 'AI_PARTIALLY_ACTIVE'
  | 'AI_NOT_CONFIGURED'
  | 'AI_CONNECTION_FAILED'
  | 'AI_DISABLED'
  | 'AI_BUDGET_EXHAUSTED'
  | 'AI_RATE_LIMITED'
  | 'AI_VERIFICATION_REQUIRED';

@ApiTags('AI Intelligence Engine, Multimodal, Discovery, Health & RAG')
@Controller('api/v1/workspaces/:workspaceId/ai')
export class AiController {
  private readonly gateway = new AiGateway();

  constructor(@Inject(StorageService) private readonly storage: StorageService) {}

  private async getProviderConfigs(workspaceId: string): Promise<{
    workspace: Awaited<ReturnType<typeof prisma.workspace.findUniqueOrThrow>>;
    workspaceAiEnabled: boolean;
    dailyBudgetExceeded: boolean;
    monthlyBudgetExceeded: boolean;
    budgetExceeded: boolean;
    todaySpendUsd: number;
    monthSpendUsd: number;
    hasWorkspaceKey: boolean;
    primaryConfig: AiProviderConfig;
    configs: AiProviderConfig[];
  }> {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const [todaySpend, monthSpend] = await Promise.all([
      prisma.aiUsageLog.aggregate({
        where: { workspaceId, createdAt: { gte: startOfDay } },
        _sum: { estimatedCostUsd: true },
      }),
      prisma.aiUsageLog.aggregate({
        where: { workspaceId, createdAt: { gte: startOfMonth } },
        _sum: { estimatedCostUsd: true },
      }),
    ]);

    const todaySpendUsd = Number(todaySpend._sum.estimatedCostUsd ?? 0);
    const monthSpendUsd = Number(monthSpend._sum.estimatedCostUsd ?? 0);
    const dailyBudgetUsd = Number(ws.aiDailyBudgetUsd ?? 2);
    const monthlyBudgetUsd = Number(ws.aiMonthlyBudgetUsd ?? 50);
    const dailyBudgetExceeded = dailyBudgetUsd > 0 && todaySpendUsd >= dailyBudgetUsd;
    const monthlyBudgetExceeded = monthlyBudgetUsd > 0 && monthSpendUsd >= monthlyBudgetUsd;
    const budgetExceeded = dailyBudgetExceeded || monthlyBudgetExceeded;

    const provider = (ws.aiProvider as AiProviderName) || 'gemini';
    const providerCaps = AI_PROVIDER_CAPABILITIES[provider] ?? AI_PROVIDER_CAPABILITIES.gemini;
    const fallbackPolicy = (ws.aiFallbackPolicy as AiFallbackPolicy) || 'MANUAL';
    const approvedFallbackModels = Array.isArray(ws.aiApprovedFallbackModels)
      ? (ws.aiApprovedFallbackModels as string[])
      : [];

    let decryptedWorkspaceKey: string | undefined;
    if (ws.aiEncryptedApiKey) {
      try {
        decryptedWorkspaceKey = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
      } catch {
        decryptedWorkspaceKey = undefined;
      }
    }

    const primaryConfig: AiProviderConfig = {
      provider,
      apiKey: decryptedWorkspaceKey,
      baseUrl: ws.aiBaseUrl ?? undefined,
      lightModel: ws.aiLightModel || providerCaps.recommendedLightModel,
      heavyModel: ws.aiHeavyModel || providerCaps.recommendedHeavyModel,
      structuredModel: ws.aiStructuredModel ?? undefined,
      translationModel: ws.aiTranslationModel ?? undefined,
      visionModel: ws.aiVisionModel ?? undefined,
      audioModel: ws.aiAudioModel ?? undefined,
      embeddingModel: ws.aiEmbeddingModel ?? providerCaps.recommendedEmbeddingModel ?? undefined,
      embeddingDims: ws.aiEmbeddingDims ?? providerCaps.recommendedEmbeddingDims ?? 768,
      fallbackPolicy,
      approvedFallbackModels,
    };

    const configs: AiProviderConfig[] = [];
    if (decryptedWorkspaceKey || provider === 'local') {
      configs.push(primaryConfig);
    }

    // Only append environment provider configs when workspace has no key OR explicitly allowed cross-provider fallback
    const allowEnvFallback = !decryptedWorkspaceKey || fallbackPolicy === 'CROSS_PROVIDER_EXPLICIT';
    if (allowEnvFallback) {
      if (process.env.GEMINI_API_KEY && !(decryptedWorkspaceKey && provider === 'gemini')) {
        configs.push({
          provider: 'gemini',
          apiKey: process.env.GEMINI_API_KEY,
          lightModel: process.env.AI_LIGHT_MODEL ?? 'gemini-3.5-flash-lite',
          heavyModel: process.env.AI_HEAVY_MODEL ?? 'gemini-3.5-flash',
          embeddingModel: process.env.AI_EMBEDDING_MODEL ?? 'gemini-embedding-001',
          embeddingDims: 768,
          fallbackPolicy,
        });
      }
      if (process.env.OPENAI_API_KEY && !(decryptedWorkspaceKey && provider === 'openai')) {
        configs.push({
          provider: 'openai',
          apiKey: process.env.OPENAI_API_KEY,
          lightModel: process.env.OPENAI_MODEL_LIGHT ?? 'gpt-4.1-mini',
          heavyModel: process.env.OPENAI_MODEL_HEAVY ?? 'gpt-4.1',
          embeddingModel: 'text-embedding-3-small',
          embeddingDims: 1536,
          fallbackPolicy,
        });
      }
      if (process.env.ANTHROPIC_API_KEY && !(decryptedWorkspaceKey && provider === 'anthropic')) {
        configs.push({
          provider: 'anthropic',
          apiKey: process.env.ANTHROPIC_API_KEY,
          lightModel: process.env.ANTHROPIC_MODEL_LIGHT ?? 'claude-3-5-haiku-latest',
          heavyModel: process.env.ANTHROPIC_MODEL_HEAVY ?? 'claude-sonnet-4-20250514',
          fallbackPolicy,
        });
      }
      if (process.env.OPENAI_COMPAT_BASE_URL && !(decryptedWorkspaceKey && provider === 'openai_compatible')) {
        configs.push({
          provider: 'openai_compatible',
          baseUrl: process.env.OPENAI_COMPAT_BASE_URL,
          apiKey: process.env.OPENAI_COMPAT_API_KEY,
          lightModel: process.env.OPENAI_COMPAT_MODEL ?? 'llama-3.3-70b-versatile',
          heavyModel: process.env.OPENAI_COMPAT_MODEL ?? 'llama-3.3-70b-versatile',
          fallbackPolicy,
        });
      }
    }

    return {
      workspace: ws,
      workspaceAiEnabled: ws.aiEnabled,
      dailyBudgetExceeded,
      monthlyBudgetExceeded,
      budgetExceeded,
      todaySpendUsd,
      monthSpendUsd,
      hasWorkspaceKey: Boolean(decryptedWorkspaceKey),
      primaryConfig,
      configs,
    };
  }

  private async logUsage(
    workspaceId: string,
    feature: string,
    res: {
      provider: string;
      model: string;
      mode: string;
      success?: boolean;
      errorCode?: string;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      latencyMs: number;
    },
  ) {
    await prisma.aiUsageLog.create({
      data: {
        workspaceId,
        feature,
        provider: res.provider,
        model: res.model,
        mode: res.mode,
        success: res.success ?? res.mode === 'live',
        errorCode: res.errorCode ?? null,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        estimatedCostUsd: res.estimatedCostUsd,
        latencyMs: res.latencyMs,
      },
    });
  }

  private async persistCapabilityResults(
    workspaceId: string,
    provider: AiProviderName,
    configVersion: number,
    credentialFingerprint: string | null,
    results: Record<string, CapabilityTestResult>,
  ) {
    const now = new Date();
    let anyPassed = false;
    for (const [cap, res] of Object.entries(results)) {
      if (res.status === 'PASSED') anyPassed = true;
      await prisma.aiCapabilityHealth.upsert({
        where: { workspaceId_capability: { workspaceId, capability: cap } },
        create: {
          workspaceId,
          provider,
          configVersion,
          credentialFingerprint,
          capability: cap,
          status: res.status,
          testedModel: res.testedModel,
          latencyMs: res.latencyMs,
          verifiedAt: now,
          lastSuccessAt: res.status === 'PASSED' ? now : null,
          lastFailureAt: res.status === 'FAILED' ? now : null,
          errorCode: res.errorCode ?? null,
          errorMessage: res.errorMessage ? sanitizeProviderError(res.errorMessage) : null,
          detail: res.detail,
          metadata: (res.metadata ?? (res.recommendations ? { recommendations: res.recommendations } : undefined)) as object | undefined,
        },
        update: {
          provider,
          configVersion,
          credentialFingerprint,
          status: res.status,
          testedModel: res.testedModel,
          latencyMs: res.latencyMs,
          verifiedAt: now,
          ...(res.status === 'PASSED' ? { lastSuccessAt: now, errorCode: null, errorMessage: null } : {}),
          ...(res.status === 'FAILED' ? { lastFailureAt: now, errorCode: res.errorCode ?? 'PROVIDER_ERROR', errorMessage: sanitizeProviderError(res.errorMessage ?? res.detail) } : {}),
          detail: res.detail,
          metadata: {
            ...(res.metadata ?? {}),
            ...(res.recommendations ? { recommendations: res.recommendations } : {}),
          } as object,
        },
      });

      if (res.status === 'PASSED' || res.status === 'FAILED') {
        await this.logUsage(workspaceId, `capability_probe_${cap}`, {
          provider,
          model: res.testedModel ?? 'unknown',
          mode: res.status === 'PASSED' ? 'live' : 'failed',
          success: res.status === 'PASSED',
          errorCode: res.errorCode,
          inputTokens: res.inputTokens ?? 0,
          outputTokens: res.outputTokens ?? 0,
          estimatedCostUsd: res.estimatedCostUsd ?? 0,
          latencyMs: res.latencyMs,
        });
      }
    }

    if (anyPassed) {
      await prisma.workspace.update({
        where: { id: workspaceId },
        data: { aiLastValidatedAt: now },
      });
    }
  }

  private async buildHealthSnapshot(workspaceId: string) {
    const ctx = await this.getProviderConfigs(workspaceId);
    const ws = ctx.workspace;
    const provider = (ws.aiProvider as AiProviderName) || 'gemini';
    const providerCaps = AI_PROVIDER_CAPABILITIES[provider] ?? AI_PROVIDER_CAPABILITIES.gemini;
    const hasCredentials = ctx.hasWorkspaceKey || ctx.configs.length > 0 || provider === 'local';

    const [rows, discoveryCache, todayCalls] = await Promise.all([
      prisma.aiCapabilityHealth.findMany({ where: { workspaceId } }),
      prisma.aiModelDiscoveryCache.findUnique({ where: { workspaceId_provider: { workspaceId, provider } } }),
      prisma.aiUsageLog.count({
        where: { workspaceId, createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } },
      }),
    ]);

    const rowMap = new Map(rows.map((r) => [r.capability, r]));
    const discoveredModels = Array.isArray(discoveryCache?.modelsJson) ? (discoveryCache!.modelsJson as unknown as DiscoveredModel[]) : [];

    const capabilities = AI_CAPABILITY_NAMES.map((cap) => {
      const supported =
        cap === 'vision'
          ? providerCaps.supportsVision
          : cap === 'audio'
            ? providerCaps.supportsAudio
            : cap === 'embeddings'
              ? providerCaps.supportsEmbeddings
              : cap === 'tts'
                ? providerCaps.supportsTts
                : cap === 'realtime'
                  ? providerCaps.supportsRealtime
                  : true;

      const configuredModel = resolveModelForTask(ctx.primaryConfig, cap);
      const row = rowMap.get(cap);

      let status: string;
      let detail: string;
      if (!supported) {
        status = 'UNSUPPORTED';
        detail = `${providerCaps.displayName} does not support ${cap}`;
      } else if (!ws.aiEnabled) {
        status = 'BLOCKED_FIREWALL';
        detail = 'Workspace AI processing is disabled by AI Firewall';
      } else if (ctx.budgetExceeded) {
        status = 'BUDGET_EXCEEDED';
        detail = 'Workspace AI budget limit reached';
      } else if (!hasCredentials) {
        status = 'NOT_CONFIGURED';
        detail = 'API key required for live verification';
      } else if (!row) {
        status = 'NOT_TESTED';
        detail = 'Not verified yet — click Test to probe live';
      } else if (row.provider !== provider || row.configVersion !== ws.aiConfigVersion) {
        status = 'STALE';
        detail = 'Configuration changed since last test — re-verify';
      } else {
        status = row.status;
        detail = row.detail ?? '';
      }

      const recommendations: ModelRecommendation[] =
        status === 'FAILED' &&
        row?.errorCode &&
        ['MODEL_NOT_FOUND', 'MODEL_DEPRECATED', 'INVALID_REQUEST'].includes(row.errorCode) &&
        configuredModel
          ? suggestModelAlternatives(cap, configuredModel, discoveredModels, provider)
          : ((row?.metadata as { recommendations?: ModelRecommendation[] } | null)?.recommendations ?? []);

      return {
        capability: cap,
        supported,
        configuredModel,
        testedModel: row?.testedModel ?? null,
        status,
        latencyMs: row?.latencyMs ?? null,
        verifiedAt: row?.verifiedAt ?? null,
        lastSuccessAt: row?.lastSuccessAt ?? null,
        lastFailureAt: row?.lastFailureAt ?? null,
        errorCode: row?.errorCode ?? null,
        errorMessage: row?.errorMessage ?? null,
        detail,
        metadata: row?.metadata ?? null,
        recommendations,
        freshness:
          row?.verifiedAt && status === 'PASSED'
            ? Date.now() - row.verifiedAt.getTime() < 24 * 60 * 60 * 1000
              ? 'FRESH'
              : 'AGING'
            : status === 'STALE'
              ? 'STALE'
              : 'UNVERIFIED',
      };
    });

    const supportedCaps = capabilities.filter((c) => c.supported);
    const passedCount = supportedCaps.filter((c) => c.status === 'PASSED').length;
    const failedCount = supportedCaps.filter((c) => c.status === 'FAILED').length;
    const totalSupported = supportedCaps.length;

    const recentRateLimited = capabilities.some(
      (c) => c.errorCode === 'RATE_LIMITED' && c.lastFailureAt && Date.now() - c.lastFailureAt.getTime() < 10 * 60 * 1000,
    );

    let overallStatus: GlobalAiStatus;
    let headline: string;
    if (!ws.aiEnabled) {
      overallStatus = 'AI_DISABLED';
      headline = 'AI Disabled — Workspace AI Firewall active';
    } else if (!hasCredentials) {
      overallStatus = 'AI_NOT_CONFIGURED';
      headline = 'AI Not Configured — Add provider API key';
    } else if (ctx.budgetExceeded) {
      overallStatus = 'AI_BUDGET_EXHAUSTED';
      headline = 'AI Budget Exhausted — Increase budget in Settings';
    } else if (recentRateLimited) {
      overallStatus = 'AI_RATE_LIMITED';
      headline = 'AI Rate Limited — Provider throttled requests';
    } else if (passedCount === totalSupported && totalSupported > 0) {
      overallStatus = 'AI_ACTIVE';
      headline = `AI Active — ${passedCount}/${totalSupported} capabilities verified`;
    } else if (passedCount > 0) {
      overallStatus = 'AI_PARTIALLY_ACTIVE';
      headline = `AI Partially Active — ${passedCount}/${totalSupported} capabilities verified`;
    } else if (failedCount > 0) {
      overallStatus = 'AI_CONNECTION_FAILED';
      headline = `AI Connection Failed — 0/${totalSupported} capabilities verified`;
    } else {
      overallStatus = 'AI_VERIFICATION_REQUIRED';
      headline = 'AI Verification Required — Run capability test';
    }

    const latestFailed = capabilities
      .filter((c) => c.status === 'FAILED' && c.errorMessage)
      .sort((a, b) => (b.lastFailureAt?.getTime() ?? 0) - (a.lastFailureAt?.getTime() ?? 0))[0];

    const latestVerifiedAt = capabilities
      .map((c) => c.verifiedAt?.getTime() ?? 0)
      .reduce((max, t) => Math.max(max, t), 0);

    const allRecommendations = capabilities.flatMap((c) => c.recommendations ?? []);

    const computedFingerprint =
      ws.aiCredentialFingerprint ??
      (ctx.primaryConfig.apiKey ? hashToken(ctx.primaryConfig.apiKey).slice(0, 12) : null);

    return {
      workspaceId: ws.id,
      workspaceName: ws.name,
      overallStatus,
      headline,
      passedCount,
      failedCount,
      totalSupported,
      aiEnabled: ws.aiEnabled,
      provider,
      providerDisplayName: providerCaps.displayName,
      configVersion: ws.aiConfigVersion,
      credentials: {
        configured: hasCredentials,
        customWorkspaceKey: ctx.hasWorkspaceKey,
        fingerprint: computedFingerprint,
        lastValidatedAt: ws.aiLastValidatedAt,
      },
      models: {
        lightModel: ctx.primaryConfig.lightModel,
        heavyModel: ctx.primaryConfig.heavyModel,
        structuredModel: resolveModelForTask(ctx.primaryConfig, 'structuredJson'),
        translationModel: resolveModelForTask(ctx.primaryConfig, 'translation'),
        visionModel: resolveModelForTask(ctx.primaryConfig, 'vision'),
        audioModel: resolveModelForTask(ctx.primaryConfig, 'audio'),
        embeddingModel: resolveModelForTask(ctx.primaryConfig, 'embeddings'),
        embeddingDims: ctx.primaryConfig.embeddingDims ?? 768,
      },
      fallbackPolicy: ctx.primaryConfig.fallbackPolicy ?? 'MANUAL',
      capabilities,
      usage: {
        todayRequests: todayCalls,
        todaySpendUsd: Number(ctx.todaySpendUsd.toFixed(6)),
        dailyBudgetUsd: Number(ws.aiDailyBudgetUsd),
        monthSpendUsd: Number(ctx.monthSpendUsd.toFixed(6)),
        monthlyBudgetUsd: Number(ws.aiMonthlyBudgetUsd),
        budgetExceeded: ctx.budgetExceeded,
      },
      lastVerificationAt: latestVerifiedAt > 0 ? new Date(latestVerifiedAt).toISOString() : null,
      lastModelRefreshAt: discoveryCache?.discoveredAt?.toISOString() ?? null,
      discoveredModelCount: discoveredModels.length,
      recentError: latestFailed
        ? {
            capability: latestFailed.capability,
            code: latestFailed.errorCode,
            message: latestFailed.errorMessage,
            at: latestFailed.lastFailureAt,
          }
        : null,
      recommendations: allRecommendations,
    };
  }

  private pgvectorChecked: boolean | null = null;

  private async hasNativePgvector(): Promise<boolean> {
    if (this.pgvectorChecked !== null) return this.pgvectorChecked;
    try {
      const rows = await prisma.$queryRaw<Array<{ ok: boolean }>>`
        SELECT (
          EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'KnowledgeChunk' AND column_name = 'embeddingVector'
          )
        ) AS ok
      `;
      this.pgvectorChecked = Boolean(rows[0]?.ok);
    } catch {
      this.pgvectorChecked = false;
    }
    return this.pgvectorChecked;
  }

  private async syncNativeVectorsForDoc(docId: string, provider: string, model: string, dims: number) {
    if (!(await this.hasNativePgvector())) return;
    const chunks = await prisma.knowledgeChunk.findMany({ where: { docId }, select: { id: true, embedding: true } });
    for (const c of chunks) {
      if (!Array.isArray(c.embedding) || c.embedding.length !== dims) continue;
      const vecLiteral = `[${(c.embedding as number[]).join(',')}]`;
      await prisma.$executeRaw`
        UPDATE "KnowledgeChunk"
        SET "embeddingVector" = ${vecLiteral}::vector,
            "embeddingProvider" = ${provider},
            "embeddingModel" = ${model},
            "embeddingDims" = ${dims}
        WHERE id = ${c.id}
      `;
    }
  }

  private async searchKnowledgeChunks(workspaceId: string, query: string, topK = 4) {
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }
    const qEmbed = await this.gateway.embedText({
      text: query,
      workspaceAiEnabled,
      providerConfigs: budgetExceeded ? [] : configs,
      allowFallback: true,
    });
    if (qEmbed.mode === 'live') {
      await this.logUsage(workspaceId, 'rag_query_embed', {
        provider: qEmbed.provider,
        model: qEmbed.model,
        mode: 'live',
        success: true,
        inputTokens: qEmbed.inputTokens,
        outputTokens: 0,
        estimatedCostUsd: qEmbed.estimatedCostUsd,
        latencyMs: qEmbed.latencyMs,
      });
    }

    const usePgvector = await this.hasNativePgvector();
    const dims = qEmbed.embedding.length;

    if (usePgvector && dims > 0) {
      const vecLiteral = `[${qEmbed.embedding.join(',')}]`;
      // Never mix embeddings from different providers, models, or dimensions!
      const rows = await prisma.$queryRaw<
        Array<{
          chunkId: string;
          docId: string;
          title: string;
          sourceType: string;
          sourceUrl: string | null;
          content: string;
          cosineSim: number;
        }>
      >`
        SELECT
          kc.id AS "chunkId",
          kd.id AS "docId",
          kd.title AS "title",
          kd."sourceType" AS "sourceType",
          kd."sourceUrl" AS "sourceUrl",
          kc.content AS "content",
          (1 - (kc."embeddingVector" <=> ${vecLiteral}::vector))::float8 AS "cosineSim"
        FROM "KnowledgeChunk" kc
        INNER JOIN "KnowledgeDoc" kd ON kd.id = kc."docId"
        WHERE kd."workspaceId" = ${workspaceId}
          AND kc."embeddingVector" IS NOT NULL
          AND kc."embeddingDims" = ${dims}
          AND (kc."embeddingModel" IS NULL OR kc."embeddingModel" = ${qEmbed.model})
          AND (kc."embeddingProvider" IS NULL OR kc."embeddingProvider" = ${qEmbed.provider})
        ORDER BY kc."embeddingVector" <=> ${vecLiteral}::vector ASC
        LIMIT ${Math.max(topK * 3, 12)}
      `;

      const qTokens = query
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 2);
      const semanticWeight = dims >= 256 ? 0.65 : 0.45;
      const kwWeight = 1 - semanticWeight;

      const hybrid = rows
        .map((r) => {
          const lower = r.content.toLowerCase();
          const kwScore = qTokens.length > 0 ? qTokens.filter((t) => lower.includes(t)).length / qTokens.length : 0;
          const score = Number((kwScore * kwWeight + Math.max(0, r.cosineSim) * semanticWeight).toFixed(4));
          return { ...r, score };
        })
        .filter((s) => s.score > 0.05)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);

      if (hybrid.length > 0) {
        return {
          embeddingMode: qEmbed.mode,
          embeddingProvider: qEmbed.provider,
          embeddingModel: qEmbed.model,
          embeddingDims: dims,
          retrievalBackend: 'pgvector_native' as const,
          results: hybrid,
        };
      }
    }

    const chunks = await prisma.knowledgeChunk.findMany({
      where: { doc: { workspaceId } },
      include: { doc: { select: { id: true, title: true, sourceType: true, sourceUrl: true, embeddingModel: true, embeddingProvider: true } } },
      take: 300,
    });

    const scored = chunks
      .map((c) => {
        const vec = Array.isArray(c.embedding) ? (c.embedding as number[]) : null;
        // Strict non-mixing guard: only compute cosine similarity when provider, model & dims match!
        const chunkModel = c.embeddingModel ?? c.doc.embeddingModel;
        const chunkProvider = c.embeddingProvider ?? c.doc.embeddingProvider;
        const modelMatches = !chunkModel || chunkModel === qEmbed.model;
        const providerMatches = !chunkProvider || chunkProvider === qEmbed.provider;
        const safeVec = vec && vec.length === dims && modelMatches && providerMatches ? vec : null;
        const score = hybridScoreChunk(query, qEmbed.embedding, c.content, safeVec);
        return {
          chunkId: c.id,
          docId: c.doc.id,
          title: c.doc.title,
          sourceType: c.doc.sourceType,
          sourceUrl: c.doc.sourceUrl,
          content: c.content,
          semanticUsed: Boolean(safeVec && qEmbed.mode === 'live'),
          score,
        };
      })
      .filter((s) => s.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return {
      embeddingMode: qEmbed.mode,
      embeddingProvider: qEmbed.provider,
      embeddingModel: qEmbed.model,
      embeddingDims: dims,
      retrievalBackend:
        qEmbed.mode === 'live'
          ? usePgvector
            ? ('pgvector_native' as const)
            : ('json_semantic_hybrid' as const)
          : ('deterministic_keyword_fallback' as const),
      results: scored,
    };
  }

  // ============================================================================
  // Multi-Provider Saved Profiles (Preserves Gemini alongside Azure OpenAI, OpenAI, Anthropic, Local)
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('profiles')
  async listProviderProfiles(@Param('workspaceId') workspaceId: string) {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });

    // Seamlessly backfill existing workspace primary key into AiProviderProfile if not yet present
    if (ws.aiEncryptedApiKey) {
      const existing = await prisma.aiProviderProfile.findUnique({
        where: { workspaceId_provider: { workspaceId, provider: ws.aiProvider } },
      });
      if (!existing) {
        let key = '';
        try {
          key = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
        } catch {
          key = '';
        }
        if (key) {
          const caps = AI_PROVIDER_CAPABILITIES[ws.aiProvider as AiProviderName] ?? AI_PROVIDER_CAPABILITIES.gemini;
          await prisma.aiProviderProfile.create({
            data: {
              workspaceId,
              provider: ws.aiProvider,
              displayName: caps.displayName,
              enabled: true,
              isPrimary: true,
              endpoint: ws.aiBaseUrl,
              region: ws.aiRegion,
              apiVersion: ws.aiApiVersion ?? caps.defaultApiVersion,
              authMethod: ws.aiAuthMethod ?? 'API_KEY',
              encryptedCredentials: encryptSecret(JSON.stringify({ apiKey: key }), ENC_KEY()),
              credentialFingerprint: ws.aiCredentialFingerprint ?? hashToken(key).slice(0, 12),
              lightModel: ws.aiLightModel,
              heavyModel: ws.aiHeavyModel,
              structuredModel: ws.aiStructuredModel,
              translationModel: ws.aiTranslationModel,
              visionModel: ws.aiVisionModel,
              audioModel: ws.aiAudioModel,
              embeddingModel: ws.aiEmbeddingModel ?? caps.recommendedEmbeddingModel,
              embeddingDims: ws.aiEmbeddingDims,
              ttsModel: ws.aiTtsModel ?? caps.recommendedTtsModel,
              ttsVoice: ws.aiTtsVoice ?? 'alloy',
              realtimeModel: ws.aiRealtimeModel ?? caps.recommendedRealtimeModel,
              dailyBudgetUsd: ws.aiDailyBudgetUsd,
              monthlyBudgetUsd: ws.aiMonthlyBudgetUsd,
              lastValidatedAt: ws.aiLastValidatedAt,
            },
          });
        }
      }
    }

    const profiles = await prisma.aiProviderProfile.findMany({
      where: { workspaceId },
      orderBy: [{ isPrimary: 'desc' }, { provider: 'asc' }],
    });

    return {
      primaryProvider: ws.aiProvider,
      profiles: profiles.map(({ encryptedCredentials, ...p }) => ({
        ...p,
        hasCredentials: Boolean(encryptedCredentials),
        dailyBudgetUsd: p.dailyBudgetUsd.toString(),
        monthlyBudgetUsd: p.monthlyBudgetUsd.toString(),
      })),
    };
  }

  @RequirePermission('ai:configure')
  @Put('profiles/:provider')
  async upsertProviderProfile(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') providerRaw: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const provider = z.enum(['gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible', 'local']).parse(providerRaw);
    const data = z
      .object({
        displayName: z.string().min(2).max(120).optional(),
        enabled: z.boolean().optional(),
        setAsPrimary: z.boolean().optional(),
        isApprovedFallback: z.boolean().optional(),
        endpoint: z.string().max(300).nullable().optional(),
        region: z.string().max(80).nullable().optional(),
        apiVersion: z.string().max(60).nullable().optional(),
        authMethod: z.enum(['API_KEY', 'ENTRA_ID']).optional(),
        apiKey: z.string().min(4).max(300).optional(),
        bearerToken: z.string().min(10).max(4000).optional(),
        entraTenantId: z.string().max(120).optional(),
        entraClientId: z.string().max(120).optional(),
        entraClientSecret: z.string().max(400).optional(),
        removeCredentials: z.boolean().optional(),
        lightModel: z.string().max(120).nullable().optional(),
        heavyModel: z.string().max(120).nullable().optional(),
        structuredModel: z.string().max(120).nullable().optional(),
        translationModel: z.string().max(120).nullable().optional(),
        visionModel: z.string().max(120).nullable().optional(),
        audioModel: z.string().max(120).nullable().optional(),
        embeddingModel: z.string().max(120).nullable().optional(),
        embeddingDims: z.number().int().min(64).max(3072).optional(),
        ttsModel: z.string().max(120).nullable().optional(),
        ttsVoice: z.string().max(40).nullable().optional(),
        realtimeModel: z.string().max(120).nullable().optional(),
        dailyBudgetUsd: z.number().min(0).max(10000).optional(),
        monthlyBudgetUsd: z.number().min(0).max(100000).optional(),
      })
      .parse(body ?? {});

    const caps = AI_PROVIDER_CAPABILITIES[provider];
    const existing = await prisma.aiProviderProfile.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });

    const nextEndpoint = data.endpoint !== undefined ? (data.endpoint?.trim() || null) : (existing?.endpoint ?? null);
    const urlCheck = validateAiEndpointUrl(provider, nextEndpoint);
    if (!urlCheck.ok) {
      throw new BadRequestException(urlCheck.error ?? 'Invalid endpoint URL');
    }

    let nextEncryptedCreds = existing?.encryptedCredentials ?? null;
    let nextFingerprint = existing?.credentialFingerprint ?? null;
    let rawKeyForPrimary: string | undefined;

    if (data.removeCredentials) {
      nextEncryptedCreds = null;
      nextFingerprint = null;
    } else if (data.apiKey || data.bearerToken || data.entraClientSecret) {
      const payload: Record<string, string> = {};
      if (data.apiKey) payload.apiKey = data.apiKey.trim();
      if (data.bearerToken) payload.bearerToken = data.bearerToken.trim();
      if (data.entraTenantId) payload.entraTenantId = data.entraTenantId.trim();
      if (data.entraClientId) payload.entraClientId = data.entraClientId.trim();
      if (data.entraClientSecret) payload.entraClientSecret = data.entraClientSecret.trim();
      nextEncryptedCreds = encryptSecret(JSON.stringify(payload), ENC_KEY());
      const fpSource = data.apiKey ?? data.bearerToken ?? data.entraClientSecret ?? 'configured';
      nextFingerprint = hashToken(fpSource).slice(0, 12);
      rawKeyForPrimary = data.apiKey?.trim() ?? data.bearerToken?.trim();
    } else if (nextEncryptedCreds) {
      try {
        const parsed = JSON.parse(decryptSecret(nextEncryptedCreds, ENC_KEY())) as Record<string, string>;
        rawKeyForPrimary = parsed.apiKey ?? parsed.bearerToken;
      } catch {
        rawKeyForPrimary = undefined;
      }
    }

    const saved = await prisma.aiProviderProfile.upsert({
      where: { workspaceId_provider: { workspaceId, provider } },
      create: {
        workspaceId,
        provider,
        displayName: data.displayName ?? caps.displayName,
        enabled: data.enabled ?? true,
        isPrimary: Boolean(data.setAsPrimary),
        isApprovedFallback: Boolean(data.isApprovedFallback),
        endpoint: nextEndpoint,
        region: data.region ?? null,
        apiVersion: data.apiVersion ?? caps.defaultApiVersion ?? null,
        authMethod: data.authMethod ?? 'API_KEY',
        encryptedCredentials: nextEncryptedCreds,
        credentialFingerprint: nextFingerprint,
        lightModel: data.lightModel ?? caps.recommendedLightModel,
        heavyModel: data.heavyModel ?? caps.recommendedHeavyModel,
        structuredModel: data.structuredModel ?? null,
        translationModel: data.translationModel ?? null,
        visionModel: data.visionModel ?? null,
        audioModel: data.audioModel ?? null,
        embeddingModel: data.embeddingModel ?? caps.recommendedEmbeddingModel,
        embeddingDims: data.embeddingDims ?? caps.recommendedEmbeddingDims ?? 768,
        ttsModel: data.ttsModel ?? caps.recommendedTtsModel,
        ttsVoice: data.ttsVoice ?? 'alloy',
        realtimeModel: data.realtimeModel ?? caps.recommendedRealtimeModel,
        dailyBudgetUsd: data.dailyBudgetUsd ?? 2,
        monthlyBudgetUsd: data.monthlyBudgetUsd ?? 50,
      },
      update: {
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
        ...(data.setAsPrimary !== undefined ? { isPrimary: data.setAsPrimary } : {}),
        ...(data.isApprovedFallback !== undefined ? { isApprovedFallback: data.isApprovedFallback } : {}),
        endpoint: nextEndpoint,
        ...(data.region !== undefined ? { region: data.region } : {}),
        ...(data.apiVersion !== undefined ? { apiVersion: data.apiVersion } : {}),
        ...(data.authMethod !== undefined ? { authMethod: data.authMethod } : {}),
        encryptedCredentials: nextEncryptedCreds,
        credentialFingerprint: nextFingerprint,
        ...(data.lightModel !== undefined ? { lightModel: data.lightModel } : {}),
        ...(data.heavyModel !== undefined ? { heavyModel: data.heavyModel } : {}),
        ...(data.structuredModel !== undefined ? { structuredModel: data.structuredModel } : {}),
        ...(data.translationModel !== undefined ? { translationModel: data.translationModel } : {}),
        ...(data.visionModel !== undefined ? { visionModel: data.visionModel } : {}),
        ...(data.audioModel !== undefined ? { audioModel: data.audioModel } : {}),
        ...(data.embeddingModel !== undefined ? { embeddingModel: data.embeddingModel } : {}),
        ...(data.embeddingDims !== undefined ? { embeddingDims: data.embeddingDims } : {}),
        ...(data.ttsModel !== undefined ? { ttsModel: data.ttsModel } : {}),
        ...(data.ttsVoice !== undefined ? { ttsVoice: data.ttsVoice } : {}),
        ...(data.realtimeModel !== undefined ? { realtimeModel: data.realtimeModel } : {}),
        ...(data.dailyBudgetUsd !== undefined ? { dailyBudgetUsd: data.dailyBudgetUsd } : {}),
        ...(data.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: data.monthlyBudgetUsd } : {}),
        configVersion: { increment: 1 },
      },
    });

    // If explicitly set as primary provider, sync Workspace active routing fields WITHOUT deleting other saved profiles!
    if (data.setAsPrimary) {
      await prisma.$transaction([
        prisma.aiProviderProfile.updateMany({
          where: { workspaceId, provider: { not: provider } },
          data: { isPrimary: false },
        }),
        prisma.workspace.update({
          where: { id: workspaceId },
          data: {
            aiProvider: provider,
            aiBaseUrl: saved.endpoint,
            aiRegion: saved.region,
            aiApiVersion: saved.apiVersion,
            aiAuthMethod: saved.authMethod,
            aiLightModel: saved.lightModel ?? caps.recommendedLightModel,
            aiHeavyModel: saved.heavyModel ?? caps.recommendedHeavyModel,
            aiStructuredModel: saved.structuredModel,
            aiTranslationModel: saved.translationModel,
            aiVisionModel: saved.visionModel,
            aiAudioModel: saved.audioModel,
            aiEmbeddingModel: saved.embeddingModel,
            aiEmbeddingDims: saved.embeddingDims,
            aiTtsModel: saved.ttsModel,
            aiTtsVoice: saved.ttsVoice,
            aiRealtimeModel: saved.realtimeModel,
            ...(rawKeyForPrimary ? { aiEncryptedApiKey: encryptSecret(rawKeyForPrimary, ENC_KEY()) } : {}),
            aiCredentialFingerprint: saved.credentialFingerprint,
            aiConfigVersion: { increment: 1 },
          },
        }),
        prisma.aiCapabilityHealth.updateMany({
          where: { workspaceId },
          data: { status: 'STALE', detail: `Switched primary provider to ${caps.displayName} — re-verify` },
        }),
      ]);
    }

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'ai_profile.saved',
        resource: 'AiProviderProfile',
        resourceId: saved.id,
        details: { provider, setAsPrimary: Boolean(data.setAsPrimary), isApprovedFallback: Boolean(saved.isApprovedFallback) },
      },
    });

    const { encryptedCredentials: _ec, ...safeProfile } = saved;
    return {
      profile: {
        ...safeProfile,
        hasCredentials: Boolean(_ec),
        dailyBudgetUsd: safeProfile.dailyBudgetUsd.toString(),
        monthlyBudgetUsd: safeProfile.monthlyBudgetUsd.toString(),
      },
    };
  }

  @RequirePermission('ai:configure')
  @Delete('profiles/:provider')
  async disconnectProviderProfile(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') provider: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const existing = await prisma.aiProviderProfile.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
    if (!existing) return { ok: true };
    if (existing.isPrimary) {
      throw new BadRequestException('Cannot delete the active primary provider profile; switch primary provider first or remove credentials.');
    }
    await prisma.aiProviderProfile.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: { workspaceId, userId: req.auth!.userId, action: 'ai_profile.disconnected', resource: 'AiProviderProfile', details: { provider } },
    });
    return { ok: true };
  }

  @RequirePermission('ai:configure')
  @Post('profiles/:provider/test-capabilities')
  async testProfileCapabilities(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') providerRaw: string,
    @Body() body: unknown,
  ) {
    const provider = z.enum(['gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible', 'local']).parse(providerRaw);
    const parsed = z
      .object({
        capability: z.enum(['text', 'structuredJson', 'translation', 'vision', 'audio', 'embeddings', 'tts', 'realtime']).optional(),
      })
      .parse(body ?? {});

    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (!ws.aiEnabled) throw new ForbiddenException('Workspace AI Firewall is active');

    const profile = await prisma.aiProviderProfile.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
    const caps = AI_PROVIDER_CAPABILITIES[provider];
    let creds: Record<string, string> = {};
    if (profile?.encryptedCredentials) {
      try {
        creds = JSON.parse(decryptSecret(profile.encryptedCredentials, ENC_KEY())) as Record<string, string>;
      } catch {
        creds = {};
      }
    } else if (ws.aiProvider === provider && ws.aiEncryptedApiKey) {
      creds = { apiKey: decryptSecret(ws.aiEncryptedApiKey, ENC_KEY()) };
    }

    const cfg: AiProviderConfig = {
      provider,
      apiKey: creds.apiKey || creds.bearerToken,
      baseUrl: profile?.endpoint ?? (ws.aiProvider === provider ? ws.aiBaseUrl ?? undefined : undefined),
      region: profile?.region,
      apiVersion: profile?.apiVersion ?? caps.defaultApiVersion,
      authMethod: (profile?.authMethod as 'API_KEY' | 'ENTRA_ID') || 'API_KEY',
      entraTenantId: creds.entraTenantId,
      entraClientId: creds.entraClientId,
      entraClientSecret: creds.entraClientSecret,
      lightModel: profile?.lightModel ?? (ws.aiProvider === provider ? ws.aiLightModel : caps.recommendedLightModel),
      heavyModel: profile?.heavyModel ?? (ws.aiProvider === provider ? ws.aiHeavyModel : caps.recommendedHeavyModel),
      structuredModel: profile?.structuredModel,
      translationModel: profile?.translationModel,
      visionModel: profile?.visionModel,
      audioModel: profile?.audioModel,
      embeddingModel: profile?.embeddingModel ?? caps.recommendedEmbeddingModel,
      embeddingDims: profile?.embeddingDims ?? caps.recommendedEmbeddingDims ?? 768,
      ttsModel: profile?.ttsModel ?? caps.recommendedTtsModel,
      ttsVoice: profile?.ttsVoice ?? 'alloy',
      realtimeModel: profile?.realtimeModel ?? caps.recommendedRealtimeModel,
    };

    const suite = await this.gateway.runCapabilitySuite(cfg, {
      capabilities: parsed.capability ? [parsed.capability] : undefined,
    });

    const anyPassed = Object.values(suite.results).some((r) => r.status === 'PASSED');
    if (profile && anyPassed) {
      await prisma.aiProviderProfile.update({ where: { id: profile.id }, data: { lastValidatedAt: new Date() } });
    }
    if (ws.aiProvider === provider) {
      await this.persistCapabilityResults(workspaceId, provider, ws.aiConfigVersion, profile?.credentialFingerprint ?? ws.aiCredentialFingerprint, suite.results);
    }

    return { ...suite, health: await this.buildHealthSnapshot(workspaceId) };
  }

  // ============================================================================
  // Persistent AI Health, Dynamic Model Discovery & Model Lifecycle APIs
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('health')
  async getAiHealth(@Param('workspaceId') workspaceId: string) {
    return this.buildHealthSnapshot(workspaceId);
  }

  @RequirePermission('ai:use')
  @Get('models')
  async getAvailableModels(
    @Param('workspaceId') workspaceId: string,
    @Query('provider') providerQuery?: string,
  ) {
    const ctx = await this.getProviderConfigs(workspaceId);
    const provider = (providerQuery && providerQuery in AI_PROVIDER_CAPABILITIES
      ? providerQuery
      : ctx.workspace.aiProvider) as AiProviderName;

    const cached = await prisma.aiModelDiscoveryCache.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });

    if (cached && cached.expiresAt.getTime() > Date.now() && Array.isArray(cached.modelsJson) && (cached.modelsJson as unknown[]).length > 0) {
      return {
        provider,
        models: cached.modelsJson as unknown as DiscoveredModel[],
        source: 'cache' as const,
        discoveredAt: cached.discoveredAt.toISOString(),
        expiresAt: cached.expiresAt.toISOString(),
        lastError: cached.lastError,
      };
    }

    const keyForProvider =
      provider === ctx.primaryConfig.provider
        ? ctx.primaryConfig.apiKey
        : ctx.configs.find((c) => c.provider === provider)?.apiKey;

    const disc = await this.gateway.discoverModels({
      provider,
      apiKey: keyForProvider,
      baseUrl: provider === ctx.primaryConfig.provider ? ctx.primaryConfig.baseUrl : undefined,
    });

    if (disc.ok) {
      const expiresAt = new Date(Date.now() + MODEL_CACHE_TTL_MS);
      await prisma.aiModelDiscoveryCache.upsert({
        where: { workspaceId_provider: { workspaceId, provider } },
        create: {
          workspaceId,
          provider,
          modelsJson: disc.models as unknown as object,
          discoveredAt: new Date(disc.discoveredAt),
          expiresAt,
          lastError: null,
        },
        update: {
          modelsJson: disc.models as unknown as object,
          discoveredAt: new Date(disc.discoveredAt),
          expiresAt,
          lastError: null,
        },
      });
    }

    return {
      provider,
      models: disc.models,
      source: disc.source,
      discoveredAt: disc.discoveredAt,
      error: disc.error,
    };
  }

  @RequirePermission('ai:configure')
  @Post('models/refresh')
  async refreshAvailableModels(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const parsed = z
      .object({
        provider: z.enum(['gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible', 'local']).optional(),
        apiKey: z.string().optional(),
        baseUrl: z.string().optional(),
      })
      .parse(body ?? {});

    const ctx = await this.getProviderConfigs(workspaceId);
    const provider = (parsed.provider ?? ctx.workspace.aiProvider) as AiProviderName;
    const keyToUse =
      parsed.apiKey ||
      (provider === ctx.primaryConfig.provider
        ? ctx.primaryConfig.apiKey
        : ctx.configs.find((c) => c.provider === provider)?.apiKey);

    const disc = await this.gateway.discoverModels({
      provider,
      apiKey: keyToUse,
      baseUrl: parsed.baseUrl ?? (provider === ctx.primaryConfig.provider ? ctx.primaryConfig.baseUrl : undefined),
    });

    const expiresAt = new Date(Date.now() + MODEL_CACHE_TTL_MS);
    await prisma.aiModelDiscoveryCache.upsert({
      where: { workspaceId_provider: { workspaceId, provider } },
      create: {
        workspaceId,
        provider,
        modelsJson: disc.models as unknown as object,
        discoveredAt: new Date(disc.discoveredAt),
        expiresAt,
        lastError: disc.error ?? null,
      },
      update: {
        modelsJson: disc.models as unknown as object,
        discoveredAt: new Date(disc.discoveredAt),
        expiresAt,
        lastError: disc.error ?? null,
      },
    });

    return {
      ok: disc.ok,
      provider,
      models: disc.models,
      source: disc.source,
      discoveredAt: disc.discoveredAt,
      error: disc.error,
    };
  }

  @RequirePermission('ai:configure')
  @Post('apply-model-recommendation')
  async applyModelRecommendation(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        capability: z.enum(['text', 'structuredJson', 'translation', 'vision', 'audio', 'embeddings']),
        suggestedModel: z.string().min(2).max(120),
        reason: z.string().max(400).optional(),
      })
      .parse(body);

    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const nextModel = normalizeModelId(data.suggestedModel);
    const fieldByCap: Record<AiCapabilityName, string> = {
      text: 'aiLightModel',
      structuredJson: 'aiStructuredModel',
      translation: 'aiTranslationModel',
      vision: 'aiVisionModel',
      audio: 'aiAudioModel',
      embeddings: 'aiEmbeddingModel',
      tts: 'aiTtsModel',
      realtime: 'aiRealtimeModel',
    };
    const field = fieldByCap[data.capability];
    const previousModel = (ws as Record<string, unknown>)[field] as string | null;

    await prisma.$transaction([
      prisma.workspace.update({
        where: { id: workspaceId },
        data: { [field]: nextModel, aiConfigVersion: { increment: 1 } },
      }),
      prisma.aiCapabilityHealth.updateMany({
        where: { workspaceId, capability: data.capability },
        data: { status: 'STALE', detail: `Switched to ${nextModel} — re-run verification` },
      }),
      prisma.aiModelChangeLog.create({
        data: {
          workspaceId,
          provider: ws.aiProvider,
          capability: data.capability,
          previousModel,
          nextModel,
          reason: data.reason ?? 'Applied recommended compatible model',
          policyApplied: ws.aiFallbackPolicy,
          appliedByUserId: req.auth!.userId,
        },
      }),
      ...(data.capability === 'embeddings'
        ? [
            prisma.knowledgeDoc.updateMany({
              where: { workspaceId },
              data: { indexingStatus: 'REINDEX_REQUIRED' },
            }),
          ]
        : []),
    ]);

    const health = await this.buildHealthSnapshot(workspaceId);
    return { ok: true, appliedModel: nextModel, capability: data.capability, health };
  }

  // ============================================================================
  // Provider Capabilities & Live Verification Suite (Persisted to DB)
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('capabilities')
  async getCapabilities(@Param('workspaceId') workspaceId: string) {
    const { configs, dailyBudgetExceeded, monthlyBudgetExceeded } = await this.getProviderConfigs(workspaceId);
    const activeProviders = configs.map((c) => c.provider);
    return {
      providers: Object.values(AI_PROVIDER_CAPABILITIES),
      activeProviders,
      hasLiveProvider: activeProviders.length > 0,
      dailyBudgetExceeded,
      monthlyBudgetExceeded,
    };
  }

  @RequirePermission('ai:configure')
  @Post('test-connection')
  async testConnection(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const parsed = z
      .object({
        provider: z.enum(['gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible', 'local']),
        apiKey: z.string().optional(),
        baseUrl: z.string().optional(),
        lightModel: z.string().min(2),
        heavyModel: z.string().min(2).optional(),
        embeddingModel: z.string().optional(),
      })
      .parse(body);

    const ctx = await this.getProviderConfigs(workspaceId);
    const keyToUse = parsed.apiKey || (ctx.workspace.aiProvider === parsed.provider ? ctx.primaryConfig.apiKey : undefined);

    const result = await this.gateway.testConnection({
      provider: parsed.provider,
      apiKey: keyToUse,
      baseUrl: parsed.baseUrl ?? ctx.primaryConfig.baseUrl,
      lightModel: parsed.lightModel,
      heavyModel: parsed.heavyModel ?? parsed.lightModel,
      embeddingModel: parsed.embeddingModel ?? ctx.primaryConfig.embeddingModel,
    });
    return { test: result, capabilities: AI_PROVIDER_CAPABILITIES[parsed.provider] };
  }

  @RequirePermission('ai:configure')
  @Post('test-capabilities')
  async testCapabilities(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const parsed = z
      .object({
        provider: z.enum(['gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible', 'local']).optional(),
        apiKey: z.string().optional(),
        baseUrl: z.string().nullable().optional(),
        lightModel: z.string().min(2).optional(),
        heavyModel: z.string().min(2).optional(),
        structuredModel: z.string().nullable().optional(),
        translationModel: z.string().nullable().optional(),
        visionModel: z.string().nullable().optional(),
        audioModel: z.string().nullable().optional(),
        embeddingModel: z.string().nullable().optional(),
        embeddingDims: z.number().int().min(64).max(3072).optional(),
        ttsModel: z.string().nullable().optional(),
        realtimeModel: z.string().nullable().optional(),
        capability: z.enum(['text', 'structuredJson', 'translation', 'vision', 'audio', 'embeddings', 'tts', 'realtime']).optional(),
        retryFailedOnly: z.boolean().optional(),
      })
      .parse(body ?? {});

    const ctx = await this.getProviderConfigs(workspaceId);
    const ws = ctx.workspace;
    if (!ws.aiEnabled) {
      throw new ForbiddenException('Workspace AI Firewall is active — enable AI processing to run live verification.');
    }
    if (ctx.budgetExceeded) {
      throw new ForbiddenException('Workspace AI budget limit reached — increase budget before running live verification.');
    }

    const provider = (parsed.provider ?? ws.aiProvider) as AiProviderName;
    const providerCaps = AI_PROVIDER_CAPABILITIES[provider];
    const keyToUse = parsed.apiKey || (ws.aiProvider === provider ? ctx.primaryConfig.apiKey : undefined);

    const cfg: AiProviderConfig = {
      provider,
      apiKey: keyToUse,
      baseUrl: parsed.baseUrl !== undefined ? (parsed.baseUrl ?? undefined) : ctx.primaryConfig.baseUrl,
      lightModel: parsed.lightModel ?? ctx.primaryConfig.lightModel,
      heavyModel: parsed.heavyModel ?? ctx.primaryConfig.heavyModel,
      structuredModel: parsed.structuredModel !== undefined ? parsed.structuredModel : ctx.primaryConfig.structuredModel,
      translationModel: parsed.translationModel !== undefined ? parsed.translationModel : ctx.primaryConfig.translationModel,
      visionModel: parsed.visionModel !== undefined ? parsed.visionModel : ctx.primaryConfig.visionModel,
      audioModel: parsed.audioModel !== undefined ? parsed.audioModel : ctx.primaryConfig.audioModel,
      embeddingModel: parsed.embeddingModel !== undefined ? parsed.embeddingModel : (ctx.primaryConfig.embeddingModel ?? providerCaps.recommendedEmbeddingModel),
      embeddingDims: parsed.embeddingDims ?? ctx.primaryConfig.embeddingDims ?? providerCaps.recommendedEmbeddingDims ?? 768,
      ttsModel: parsed.ttsModel !== undefined ? parsed.ttsModel : (ws.aiTtsModel ?? providerCaps.recommendedTtsModel),
      ttsVoice: ws.aiTtsVoice ?? 'alloy',
      realtimeModel: parsed.realtimeModel !== undefined ? parsed.realtimeModel : (ws.aiRealtimeModel ?? providerCaps.recommendedRealtimeModel),
    };

    // Determine which capabilities to run
    let targetCaps: AiCapabilityName[] | undefined;
    if (parsed.capability) {
      targetCaps = [parsed.capability];
    } else if (parsed.retryFailedOnly) {
      const existingRows = await prisma.aiCapabilityHealth.findMany({ where: { workspaceId } });
      const failedOrStale = existingRows
        .filter((r) => ['FAILED', 'STALE', 'NOT_TESTED'].includes(r.status))
        .map((r) => r.capability as AiCapabilityName);
      targetCaps = failedOrStale.length > 0 ? failedOrStale : AI_CAPABILITY_NAMES;
    }

    const cached = await prisma.aiModelDiscoveryCache.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
    const discoveredModels = Array.isArray(cached?.modelsJson) ? (cached!.modelsJson as unknown as DiscoveredModel[]) : [];

    const suite = await this.gateway.runCapabilitySuite(cfg, { capabilities: targetCaps, discoveredModels });

    // Persist results when testing the workspace's active provider
    const fingerprint = keyToUse ? hashToken(keyToUse).slice(0, 12) : ws.aiCredentialFingerprint;
    if (provider === ws.aiProvider) {
      await this.persistCapabilityResults(workspaceId, provider, ws.aiConfigVersion, fingerprint, suite.results);
    }

    const health = await this.buildHealthSnapshot(workspaceId);
    return {
      ...suite,
      health,
    };
  }

  // ============================================================================
  // Today Dashboard Briefing (Real Live AI Narrative + Grounded DB Evidence)
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('briefing')
  async getMorningBriefing(
    @Param('workspaceId') workspaceId: string,
    @Query('lang') langCode = 'ur',
    @Query('range') range = 'all',
    @Query('from') fromStr?: string,
    @Query('to') toStr?: string,
    @Query('channel') channel?: string,
    @Query('agentId') agentId?: string,
    @Query('refreshAi') refreshAi?: string,
  ) {
    const lang = getLanguageByCode(langCode);
    const ctx = await this.getProviderConfigs(workspaceId);
    const ws = ctx.workspace;

    if (!ws.aiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }

    const dateBounds = resolveDateRange(range, fromStr, toStr);
    const dateFilter =
      dateBounds.from || dateBounds.to
        ? {
            ...(dateBounds.from ? { gte: dateBounds.from } : {}),
            ...(dateBounds.to ? { lte: dateBounds.to } : {}),
          }
        : undefined;

    const lockedConvs = await prisma.conversation.findMany({
      where: { workspaceId, aiFirewallLocked: true },
      select: { id: true },
    });
    const lockedIds = lockedConvs.map((c) => c.id);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [conversations, commitments, pendingOrders, khataCustomers, pendingDrafts, recentExecutions] = await Promise.all([
      prisma.conversation.findMany({
        where: {
          workspaceId,
          aiFirewallLocked: false,
          status: { in: ['OPEN', 'PENDING'] },
          ...(channel && channel !== 'ALL' ? { primaryChannel: channel as 'WHATSAPP' } : {}),
          ...(agentId && agentId !== 'ALL' ? { assignedAgentId: agentId } : {}),
          ...(dateFilter ? { lastMessageAt: dateFilter } : {}),
        },
        include: {
          customer: true,
          assignedAgent: { select: { id: true, name: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 12 },
        },
        orderBy: [{ unreadCount: 'desc' }, { lastMessageAt: 'desc' }],
        take: 25,
      }),
      prisma.commitment.findMany({
        where: {
          workspaceId,
          status: { in: ['UPCOMING', 'OVERDUE', 'PENDING_CONFIRMATION'] },
          ...(lockedIds.length > 0 ? { OR: [{ conversationId: null }, { conversationId: { notIn: lockedIds } }] } : {}),
        },
        include: { customer: true },
        orderBy: { dueAt: 'asc' },
        take: 15,
      }),
      prisma.order.findMany({
        where: {
          workspaceId,
          status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] },
          ...(lockedIds.length > 0 ? { OR: [{ sourceConversationId: null }, { sourceConversationId: { notIn: lockedIds } }] } : {}),
        },
        include: { customer: true },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.customer.findMany({
        where: { workspaceId, khataBalance: { gt: 0 } },
        orderBy: { khataBalance: 'desc' },
        take: 15,
      }),
      prisma.communicationActionItem.findMany({
        where: {
          workspaceId,
          status: { in: ['PENDING_REVIEW', 'APPROVED'] },
          ...(lockedIds.length > 0 ? { OR: [{ sourceConversationId: null }, { sourceConversationId: { notIn: lockedIds } }] } : {}),
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
      prisma.communicationActionItem.findMany({
        where: {
          workspaceId,
          status: { in: ['SANDBOX_SIMULATED', 'SENT', 'FAILED'] },
          ...(lockedIds.length > 0 ? { OR: [{ sourceConversationId: null }, { sourceConversationId: { notIn: lockedIds } }] } : {}),
        },
        orderBy: { executedAt: 'desc' },
        take: 40,
      }),
    ]);

    // CANONICAL DIRECTIONAL SEPARATION:
    // Incoming customer messages are NEVER confused with outgoing replies, sandbox runs, internal notes, or drafts.
    const items = conversations.map((c) => {
      const latestInbound = c.messages.find((m) => m.direction === 'INBOUND') ?? null;
      const latestOutbound = c.messages.find((m) => m.direction === 'OUTBOUND') ?? null;
      const latestExec = recentExecutions.find((ex) => ex.sourceConversationId === c.id) ?? null;
      const pendingDraft = pendingDrafts.find((d) => d.sourceConversationId === c.id) ?? null;
      const latestOrder = pendingOrders.find((o) => o.customerId === c.customerId);

      const inboundAt = latestInbound?.createdAt?.getTime() ?? 0;
      const liveOutAt =
        latestOutbound && latestOutbound.deliveryStatus !== 'FAILED' && latestOutbound.deliveryStatus !== 'BLOCKED_WINDOW'
          ? latestOutbound.createdAt.getTime()
          : 0;
      const isSandboxExec = Boolean(
        latestExec && (latestExec.status === 'SANDBOX_SIMULATED' || latestExec.deliveryStatus === 'SANDBOX_SIMULATED'),
      );
      const sandboxExecAt = isSandboxExec ? (latestExec?.executedAt ?? latestExec?.updatedAt)?.getTime() ?? 0 : 0;
      const liveExecAt =
        latestExec && !isSandboxExec && latestExec.status === 'SENT'
          ? (latestExec.executedAt ?? latestExec.updatedAt)?.getTime() ?? 0
          : 0;
      const latestLiveReplyAt = Math.max(liveOutAt, liveExecAt);

      let replyStatus: 'AWAITING_REPLY' | 'REPLIED_LIVE' | 'REPLIED_SANDBOX_ONLY' | 'DRAFT_READY' | 'NO_INBOUND_YET';
      if (!latestInbound) {
        replyStatus = pendingDraft ? 'DRAFT_READY' : 'NO_INBOUND_YET';
      } else if (latestLiveReplyAt > inboundAt) {
        replyStatus = 'REPLIED_LIVE';
      } else if (sandboxExecAt > inboundAt) {
        replyStatus = 'REPLIED_SANDBOX_ONLY';
      } else if (pendingDraft) {
        replyStatus = 'DRAFT_READY';
      } else {
        replyStatus = 'AWAITING_REPLY';
      }

      const inboundText = latestInbound ? (latestInbound.transcript ?? latestInbound.body) : null;
      const outgoingMode: 'LIVE_SENT' | 'SANDBOX_SIMULATED' | 'FAILED' | 'NONE' = latestExec
        ? isSandboxExec
          ? 'SANDBOX_SIMULATED'
          : latestExec.status === 'FAILED'
            ? 'FAILED'
            : 'LIVE_SENT'
        : latestOutbound
          ? latestOutbound.deliveryStatus === 'FAILED'
            ? 'FAILED'
            : 'LIVE_SENT'
          : 'NONE';

      const outgoingText = latestExec?.bodyPlain ?? latestOutbound?.body ?? null;
      const outgoingAt = latestExec?.executedAt ?? latestExec?.updatedAt ?? latestOutbound?.createdAt ?? null;
      const isFromToday = Boolean(latestInbound && latestInbound.createdAt >= startOfToday);

      const statusBadge =
        c.priority === 'URGENT'
          ? 'URGENT'
          : latestOrder
            ? 'ORDER_PENDING'
            : replyStatus === 'AWAITING_REPLY' && c.unreadCount > 0
              ? 'NEEDS_REPLY'
              : Number(c.customer.khataBalance) > 0
                ? 'PAYMENT_DUE'
                : replyStatus === 'REPLIED_SANDBOX_ONLY'
                  ? 'TEST_REPLIED'
                  : 'ACTIVE';

      // Summary ALWAYS prioritizes the customer's actual incoming message, never silently masquerading an outgoing reply!
      const summary = inboundText
        ? inboundText
        : outgoingText
          ? `[${outgoingMode === 'SANDBOX_SIMULATED' ? 'Test Mode Outgoing' : 'Outgoing Reply'}] ${outgoingText}`
          : 'No customer message yet';

      const messageDirection: 'INBOUND' | 'OUTBOUND' | 'SANDBOX_OUTBOUND' = inboundText
        ? 'INBOUND'
        : outgoingMode === 'SANDBOX_SIMULATED'
          ? 'SANDBOX_OUTBOUND'
          : 'OUTBOUND';

      return {
        conversationId: c.id,
        sourceMessageId: latestInbound?.id ?? latestOutbound?.id ?? null,
        customerId: c.customerId,
        customerName: c.customer.name,
        channel: c.primaryChannel,
        assignedAgentName: c.assignedAgent?.name ?? 'Unassigned',
        statusBadge,
        messageDirection,
        replyStatus,
        isFromToday,
        summary,
        latestInboundMessage: latestInbound
          ? {
              id: latestInbound.id,
              body: inboundText ?? '',
              createdAt: latestInbound.createdAt.toISOString(),
              isToday: isFromToday,
            }
          : null,
        latestOutgoing: outgoingText
          ? {
              body: outgoingText,
              createdAt: outgoingAt?.toISOString() ?? null,
              mode: outgoingMode,
            }
          : null,
        pendingDraft: pendingDraft
          ? {
              id: pendingDraft.id,
              body: pendingDraft.bodyPlain,
              version: pendingDraft.version,
              updatedAt: pendingDraft.updatedAt.toISOString(),
            }
          : null,
        khataBalance: c.customer.khataBalance.toString(),
        pendingOrderTotal: latestOrder?.grandTotal.toString() ?? null,
        unreadCount: c.unreadCount,
        lastMessageAt: c.lastMessageAt,
      };
    });

    // Real DB channel breakdown for Business Pro Executive Dashboard
    const channelMap = new Map<string, { channel: string; conversations: number; unread: number; awaitingReply: number }>();
    for (const it of items) {
      const cur = channelMap.get(it.channel) ?? { channel: it.channel, conversations: 0, unread: 0, awaitingReply: 0 };
      cur.conversations += 1;
      cur.unread += it.unreadCount;
      if (it.replyStatus === 'AWAITING_REPLY' || it.replyStatus === 'DRAFT_READY') cur.awaitingReply += 1;
      channelMap.set(it.channel, cur);
    }
    const channelBreakdown = Array.from(channelMap.values()).sort((a, b) => b.conversations - a.conversations);
    const unreadIncomingCount = items.reduce((sum, i) => sum + i.unreadCount, 0);
    const requiresAttentionCount = items.filter(
      (i) => i.statusBadge === 'URGENT' || i.replyStatus === 'AWAITING_REPLY' || i.statusBadge === 'ORDER_PENDING',
    ).length;

    const totalOutstandingKhata = khataCustomers.reduce((sum, c) => sum + Number(c.khataBalance), 0);

    // Run live AI briefing synthesis when requested or when live key is configured & within budget
    let aiMeta: {
      mode: 'live' | 'deterministic_fallback';
      provider: string;
      model: string;
      narrative: string | null;
      warning?: string;
    } = {
      mode: 'deterministic_fallback',
      provider: 'db_grounded',
      model: 'briefing-aggregator',
      narrative: null,
      warning: ctx.budgetExceeded
        ? 'Workspace AI budget reached — showing database-grounded deterministic briefing.'
        : ctx.configs.length === 0
          ? 'No live AI API key configured — showing database-grounded deterministic briefing.'
          : undefined,
    };

    const shouldInvokeLiveAi = ctx.configs.length > 0 && !ctx.budgetExceeded && (refreshAi === '1' || refreshAi === 'true');
    if (shouldInvokeLiveAi) {
      const factsBlock = [
        `Workspace: ${ws.name} (${ws.mode} Mode, Currency: ${ws.currency})`,
        `Prioritized Conversations (${items.length}):`,
        ...items.slice(0, 8).map((i) => `- ${i.customerName} [${i.channel}/${i.statusBadge}]: ${i.summary.slice(0, 120)} (Khata: ${i.khataBalance})`),
        `Open/Overdue Commitments (${commitments.length}):`,
        ...commitments.slice(0, 6).map((c) => `- [${c.status}/${c.owner}] ${c.customer.name}: ${c.summary}`),
        `Pending Orders (${pendingOrders.length}):`,
        ...pendingOrders.slice(0, 6).map((o) => `- ${o.orderNumber} (${o.customer.name}): ${ws.currency} ${o.grandTotal} [${o.status}]`),
        `Total Outstanding Khata: ${ws.currency} ${totalOutstandingKhata.toFixed(2)}`,
      ].join('\n');

      const aiRes = await this.gateway.completeText({
        workspaceId,
        feature: 'morning_briefing',
        complexity: 'light',
        taskKind: 'summary',
        workspaceAiEnabled: ws.aiEnabled,
        providerConfigs: ctx.configs,
        maxTokens: 320,
        systemPrompt: `You are TAZKO AI Communication Chief of Staff. Write a concise 3-bullet executive briefing in ${lang.label} (${lang.native}) strictly grounded ONLY in the provided facts. Never invent customer names, deal values, or deadlines.`,
        userPrompt: factsBlock,
      });

      await this.logUsage(workspaceId, 'morning_briefing', aiRes);
      aiMeta = {
        mode: aiRes.mode === 'live' ? 'live' : 'deterministic_fallback',
        provider: aiRes.provider,
        model: aiRes.model,
        narrative: aiRes.mode === 'live' && aiRes.data ? aiRes.data.trim() : null,
        warning: aiRes.warning,
      };
    } else {
      await this.logUsage(workspaceId, 'morning_briefing', {
        provider: 'db_grounded',
        model: 'briefing-aggregator',
        mode: 'deterministic_fallback',
        success: true,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        latencyMs: 5,
      });
    }

    return {
      language: lang,
      range,
      generatedAt: new Date().toISOString(),
      ai: {
        ...aiMeta,
        liveAvailable: ctx.configs.length > 0 && !ctx.budgetExceeded,
        configuredProvider: ctx.primaryConfig.provider,
        configuredModel: resolveModelForTask(ctx.primaryConfig, 'summary'),
      },
      stats: {
        prioritizedConversations: items.length,
        unreadIncomingCount,
        requiresAttentionCount,
        pendingDraftsCount: pendingDrafts.length,
        openCommitments: commitments.length,
        overdueCommitments: commitments.filter((c) => c.status === 'OVERDUE').length,
        pendingOrdersCount: pendingOrders.length,
        totalOutstandingKhata: totalOutstandingKhata.toFixed(2),
      },
      channelBreakdown,
      pendingDrafts: pendingDrafts.slice(0, 8).map((d) => ({
        id: d.id,
        channel: d.channel,
        recipientName: d.recipientName,
        subject: d.subject,
        bodyPlain: d.bodyPlain,
        status: d.status,
        version: d.version,
        sourceConversationId: d.sourceConversationId,
        updatedAt: d.updatedAt.toISOString(),
      })),
      items,
      commitments,
      pendingOrders,
    };
  }

  // ============================================================================
  // Actionable Follow-Up Deck
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('followup-deck')
  async getFollowUpDeck(@Param('workspaceId') workspaceId: string, @Query('lang') langCode = 'ur') {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (!ws.aiEnabled) throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');

    const convs = await prisma.conversation.findMany({
      where: {
        workspaceId,
        aiFirewallLocked: false,
        status: { in: ['OPEN', 'PENDING'] },
      },
      include: {
        customer: { include: { orders: { where: { status: { notIn: ['CANCELLED'] } }, take: 1, orderBy: { createdAt: 'desc' } } } },
        messages: { where: { direction: 'INBOUND' }, orderBy: { createdAt: 'desc' }, take: 2 },
      },
      orderBy: [{ priority: 'desc' }, { lastMessageAt: 'asc' }],
      take: 10,
    });

    const cards = convs.map((c) => {
      const lastMsg = c.messages[0];
      const latestOrder = c.customer.orders[0];
      const confirmedValue = latestOrder ? latestOrder.grandTotal.toString() : Number(c.customer.khataBalance) > 0 ? c.customer.khataBalance.toString() : null;
      const reason =
        c.priority === 'URGENT'
          ? 'Urgent customer waiting for response'
          : c.unreadCount > 0
            ? `${c.unreadCount} unanswered message(s)`
            : Number(c.customer.khataBalance) > 0
              ? `Confirmed Khata balance pending (${ws.currency} ${c.customer.khataBalance})`
              : 'Open follow-up thread';

      const suggestedReply =
        langCode === 'en'
          ? `Hi ${c.customer.name}, following up on your recent message — please let us know how we can assist!`
          : `Salam ${c.customer.name}! Aapke pichle message par follow-up kar rahe hain — batayein kya update ya order confirm karna hai?`;

      return {
        conversationId: c.id,
        customerId: c.customerId,
        customerName: c.customer.name,
        channel: c.primaryChannel,
        lastInteractionAt: c.lastMessageAt,
        lastMessagePreview: lastMsg?.body ?? c.lastMessagePreview ?? '',
        reason,
        confirmedValue,
        currency: ws.currency,
        suggestedReply,
      };
    });

    return { cards };
  }

  @RequirePermission('inbox:reply')
  @Post('followup-deck/:conversationId/action')
  async actOnFollowUpCard(
    @Param('workspaceId') workspaceId: string,
    @Param('conversationId') conversationId: string,
    @Body() body: unknown,
  ) {
    const data = z.object({ action: z.enum(['SNOOZE', 'DISMISS']) }).parse(body);
    const conv = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conv) throw new NotFoundException('Conversation not found');

    const nextStatus = data.action === 'SNOOZE' ? 'SNOOZED' : 'RESOLVED';
    const updated = await prisma.conversation.update({
      where: { id: conversationId },
      data: { status: nextStatus, unreadCount: 0 },
    });
    return { ok: true, conversation: updated };
  }

  // ============================================================================
  // Global Ask TAZKO (Tenant-scoped DB + Hybrid RAG with Citations & Model Metadata)
  // ============================================================================

  @RequirePermission('ai:use')
  @Post('ask')
  async askChiefOfStaff(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { question, lang = 'ur' } = z.object({ question: z.string().min(2).max(1000), lang: z.string().default('ur') }).parse(body);
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }

    const lockedConvs = await prisma.conversation.findMany({ where: { workspaceId, aiFirewallLocked: true }, select: { id: true } });
    const lockedIds = lockedConvs.map((c) => c.id);

    const [conversations, commitments, orders, khataCustomers, rag] = await Promise.all([
      prisma.conversation.findMany({
        where: { workspaceId, aiFirewallLocked: false },
        include: { customer: true, messages: { orderBy: { createdAt: 'desc' }, take: 2 } },
        orderBy: { lastMessageAt: 'desc' },
        take: 10,
      }),
      prisma.commitment.findMany({
        where: {
          workspaceId,
          status: { in: ['UPCOMING', 'OVERDUE'] },
          ...(lockedIds.length > 0 ? { OR: [{ conversationId: null }, { conversationId: { notIn: lockedIds } }] } : {}),
        },
        include: { customer: true },
        take: 10,
      }),
      prisma.order.findMany({
        where: {
          workspaceId,
          status: { notIn: ['DELIVERED', 'CANCELLED'] },
          ...(lockedIds.length > 0 ? { OR: [{ sourceConversationId: null }, { sourceConversationId: { notIn: lockedIds } }] } : {}),
        },
        include: { customer: true },
        take: 10,
      }),
      prisma.customer.findMany({
        where: { workspaceId, khataBalance: { gt: 0 } },
        orderBy: { khataBalance: 'desc' },
        take: 10,
      }),
      this.searchKnowledgeChunks(workspaceId, question, 3),
    ]);

    const sources: Array<{ type: string; id: string; label: string; excerpt: string }> = [
      ...rag.results.map((r) => ({
        type: 'knowledge',
        id: r.docId,
        label: `KB: ${r.title}`,
        excerpt: r.content.slice(0, 180),
      })),
      ...conversations.slice(0, 4).map((c) => ({
        type: 'conversation',
        id: c.id,
        label: `${c.customer.name} (${c.primaryChannel})`,
        excerpt: c.messages[0]?.body ?? c.lastMessagePreview ?? '',
      })),
    ];

    const contextLines = [
      ...(rag.results.length > 0 ? [`Relevant Knowledge Base Chunks:`, ...rag.results.map((r) => `- [${r.title}]: ${r.content}`)] : []),
      `Open Conversations (${conversations.length}):`,
      ...conversations.map((c) => `- [${c.customer.name} via ${c.primaryChannel}, unread=${c.unreadCount}, priority=${c.priority}]: ${c.messages[0]?.body ?? ''}`),
      `Pending Orders (${orders.length}):`,
      ...orders.map((o) => `- ${o.orderNumber} for ${o.customer.name}: ${o.grandTotal} ${o.currency} (${o.status})`),
      `Outstanding Khata (${khataCustomers.length} customers):`,
      ...khataCustomers.map((k) => `- ${k.name}: Rs. ${k.khataBalance}`),
      `Open Commitments (${commitments.length}):`,
      ...commitments.map((cm) => `- [${cm.owner}/${cm.status}] ${cm.customer.name}: ${cm.summary}`),
    ].join('\n');

    const res = await this.gateway.completeText({
      workspaceId,
      feature: 'chief_of_staff_ask',
      complexity: 'heavy',
      taskKind: 'ask',
      workspaceAiEnabled,
      providerConfigs: budgetExceeded ? [] : configs,
      systemPrompt: `You are TAZKO AI Chief of Staff. Answer ONLY using authorized workspace records and knowledge chunks. Cite matching Knowledge Base document titles or customer names when answering. Never invent customer names, amounts, or deadlines. Separate recommendations from actions. Respond in ${getLanguageByCode(lang).label}.`,
      userPrompt: `Question: ${question}\n\nAuthorized Workspace Context:\n${contextLines}`,
    });

    await this.logUsage(workspaceId, 'chief_of_staff_ask', res);

    const kbLine = rag.results[0] ? `\n• Knowledge Match (${rag.results[0].title}): ${rag.results[0].content.slice(0, 180)}` : '';
    const deterministicSummary = [
      `Workspace Summary (grounded in live PostgreSQL records):`,
      `• AI-Accessible Conversations: ${conversations.length} (${conversations.filter((c) => c.unreadCount > 0).length} awaiting reply)`,
      `• Pending Orders: ${orders.length}`,
      `• Open/Overdue Commitments: ${commitments.length} (${commitments.filter((c) => c.status === 'OVERDUE').length} overdue)`,
      `• Total Outstanding Khata: Rs. ${khataCustomers.reduce((s, k) => s + Number(k.khataBalance), 0).toFixed(2)} across ${khataCustomers.length} customers${kbLine}`,
    ].join('\n');

    return {
      answer: res.mode === 'live' && res.data ? res.data : deterministicSummary,
      mode: res.mode,
      provider: res.provider,
      model: res.model,
      latencyMs: res.latencyMs,
      warning: budgetExceeded ? 'Workspace AI budget reached; returned deterministic summary.' : res.warning,
      ragInfo: {
        embeddingMode: rag.embeddingMode,
        embeddingProvider: rag.embeddingProvider,
        embeddingModel: rag.embeddingModel,
        embeddingDims: rag.embeddingDims,
        retrievalBackend: rag.retrievalBackend,
        matchedChunks: rag.results.length,
      },
      sources,
    };
  }

  // ============================================================================
  // Multimodal Audio Transcription & Image OCR
  // ============================================================================

  @RequirePermission('ai:use')
  @Post('transcribe')
  async transcribeUploadedAudio(
    @Param('workspaceId') workspaceId: string,
    @Query('conversationId') conversationId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks audio transcription');

    if (conversationId) {
      const conv = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
      if (conv?.aiFirewallLocked) throw new ForbiddenException('Conversation AI Firewall blocks audio transcription');
    }

    const file = await (req as unknown as { file: () => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }).file();
    if (!file) throw new BadRequestException('Multipart audio file is required');
    if (!file.mimetype.startsWith('audio/')) {
      throw new BadRequestException(`Expected audio/* file, received ${file.mimetype}`);
    }

    const buffer = await file.toBuffer();
    const saved = await this.storage.saveUpload({
      workspaceId,
      category: 'media',
      mimeType: file.mimetype,
      fileName: file.filename,
      buffer,
    });

    const res = await this.gateway.transcribeAudio({
      workspaceId,
      audioBuffer: buffer,
      mimeType: file.mimetype,
      fileName: file.filename,
      workspaceAiEnabled,
      providerConfigs: budgetExceeded ? [] : configs,
    });
    await this.logUsage(workspaceId, 'audio_transcribe', res);

    let orderSuggestion = null;
    if (res.data?.transcript) {
      const rateList = await prisma.rateListItem.findMany({ where: { workspaceId, active: true } });
      orderSuggestion = matchOrderTextToRateList(
        res.data.transcript,
        rateList.map((r) => ({ id: r.id, name: r.name, unit: r.unit, unitPrice: r.unitPrice.toString(), aliases: r.aliases, active: r.active })),
      );
    }

    return {
      upload: saved,
      transcription: res.data,
      orderSuggestion,
      mode: res.mode,
      provider: res.provider,
      model: res.model,
      latencyMs: res.latencyMs,
      warning: res.warning,
    };
  }

  @RequirePermission('ai:use')
  @Post('analyze-image')
  async analyzeUploadedImage(
    @Param('workspaceId') workspaceId: string,
    @Query('purpose') purposeRaw = 'receipt',
    @Query('conversationId') conversationId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const purpose = (['receipt', 'rate_list', 'paper_khata', 'general'].includes(purposeRaw) ? purposeRaw : 'receipt') as
      | 'receipt'
      | 'rate_list'
      | 'paper_khata'
      | 'general';
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks image OCR');

    if (conversationId) {
      const conv = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
      if (conv?.aiFirewallLocked) throw new ForbiddenException('Conversation AI Firewall blocks image OCR');
    }

    const file = await (req as unknown as { file: () => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }).file();
    if (!file) throw new BadRequestException('Multipart image file is required');
    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException(`Expected image/* file, received ${file.mimetype}`);
    }

    const buffer = await file.toBuffer();
    const saved = await this.storage.saveUpload({
      workspaceId,
      category: purpose === 'receipt' ? 'receipts' : 'media',
      mimeType: file.mimetype,
      fileName: file.filename,
      buffer,
    });

    const res = await this.gateway.analyzeImage({
      workspaceId,
      imageBuffer: buffer,
      mimeType: file.mimetype,
      purpose,
      workspaceAiEnabled,
      providerConfigs: budgetExceeded ? [] : configs,
    });
    await this.logUsage(workspaceId, `image_ocr_${purpose}`, res);

    return {
      upload: saved,
      analysis: res.data,
      paymentVerificationNote:
        purpose === 'receipt'
          ? 'EXTRACTED_UNVERIFIED: A screenshot is NEVER independent proof of settled payment; confirm against bank/Easypaisa statement.'
          : undefined,
      mode: res.mode,
      provider: res.provider,
      model: res.model,
      latencyMs: res.latencyMs,
      warning: res.warning,
    };
  }

  // ============================================================================
  // Draft Reply (RAG-augmented!), Tone Guard & Inline Translation
  // ============================================================================

  @RequirePermission('ai:use')
  @Post('conversations/:conversationId/draft')
  async draftReply(
    @Param('workspaceId') workspaceId: string,
    @Param('conversationId') conversationId: string,
    @Body() body: unknown,
  ) {
    const { lang = 'ur', tone = 'professional' } = z
      .object({
        lang: z.string().default('ur'),
        tone: z.enum(['professional', 'friendly', 'short', 'polite_wasooli']).default('professional'),
      })
      .parse(body ?? {});

    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, workspaceId },
      include: { customer: true, messages: { orderBy: { createdAt: 'desc' }, take: 8 } },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');

    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled || conversation.aiFirewallLocked) {
      throw new ForbiddenException('AI processing is blocked by AI Firewall for this conversation');
    }

    const latestInbound = conversation.messages.find((m) => m.direction === 'INBOUND');
    const rag = latestInbound
      ? await this.searchKnowledgeChunks(workspaceId, latestInbound.transcript ?? latestInbound.body, 2)
      : { results: [], retrievalBackend: 'none' as const, embeddingMode: 'deterministic_fallback' as const };

    try {
      const res = await this.gateway.draftReply({
        workspaceId,
        customerName: conversation.customer.name,
        recentMessages: conversation.messages
          .filter((m) => m.direction !== 'NOTE')
          .reverse()
          .map((m) => ({ direction: m.direction, body: m.transcript ?? m.body })),
        knowledgeContext: rag.results.map((r) => `[${r.title}] ${r.content}`),
        targetLang: lang,
        tone,
        aiFirewallLocked: conversation.aiFirewallLocked,
        providerConfigs: budgetExceeded ? [] : configs,
      });

      await this.logUsage(workspaceId, 'draft_reply', res);
      return {
        draft: res.data?.draft ?? '',
        language: res.data?.language ?? lang,
        rtl: res.data?.rtl ?? false,
        mode: res.mode,
        provider: res.provider,
        model: res.model,
        latencyMs: res.latencyMs,
        ragCitations: rag.results.map((r) => ({ docId: r.docId, title: r.title, score: r.score })),
        warning: res.warning,
      };
    } catch (err) {
      if (err instanceof AiFirewallBlockedError) throw new ForbiddenException(err.message);
      throw err;
    }
  }

  @RequirePermission('ai:use')
  @Post('tone-guard')
  async checkTone(@Body() body: unknown) {
    const { draft } = z.object({ draft: z.string().max(4000) }).parse(body);
    return evaluateToneGuard(draft);
  }

  @RequirePermission('ai:use')
  @Post('messages/:messageId/translate')
  async translateMessage(
    @Param('workspaceId') workspaceId: string,
    @Param('messageId') messageId: string,
    @Body() body: unknown,
  ) {
    const { targetLang = 'en' } = z.object({ targetLang: z.string().default('en') }).parse(body ?? {});
    const message = await prisma.message.findFirst({
      where: { id: messageId, workspaceId },
      include: { conversation: true },
    });
    if (!message) throw new NotFoundException('Message not found');
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled || message.conversation.aiFirewallLocked) {
      throw new ForbiddenException('AI Firewall blocks translation on this conversation');
    }

    const res = await this.gateway.translateMessage({
      workspaceId,
      messageId,
      text: message.transcript ?? message.body,
      targetLang,
      aiFirewallLocked: message.conversation.aiFirewallLocked,
      providerConfigs: budgetExceeded ? [] : configs,
    });
    await this.logUsage(workspaceId, 'translate', res);
    return { ...res.data, mode: res.mode, provider: res.provider, model: res.model, latencyMs: res.latencyMs, warning: res.warning };
  }

  @RequirePermission('orders:write')
  @Post('extract-order')
  async extractOrder(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { text, conversationId } = z
      .object({ text: z.string().min(2).max(2000), conversationId: z.string().optional() })
      .parse(body);

    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (!ws.aiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks extraction');

    if (conversationId) {
      const conv = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
      if (conv?.aiFirewallLocked) {
        throw new ForbiddenException('AI Firewall blocks automated extraction on this conversation');
      }
    }

    const rateList = await prisma.rateListItem.findMany({ where: { workspaceId, active: true } });
    const result = matchOrderTextToRateList(
      text,
      rateList.map((r) => ({
        id: r.id,
        name: r.name,
        unit: r.unit,
        unitPrice: r.unitPrice.toString(),
        aliases: r.aliases,
        active: r.active,
      })),
    );

    return {
      extracted: result,
      deterministicPricing: true,
      requiresShopkeeperConfirmation: result.unmatchedSegments.length > 0 || result.matchedItems.length > 0,
    };
  }

  // ============================================================================
  // Commitments Radar CRUD
  // ============================================================================

  @RequirePermission('inbox:read')
  @Get('commitments')
  async listCommitments(@Param('workspaceId') workspaceId: string) {
    const commitments = await prisma.commitment.findMany({
      where: { workspaceId },
      include: { customer: { select: { id: true, name: true, phone: true } } },
      orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
    });
    return { commitments };
  }

  @RequirePermission('inbox:reply')
  @Post('commitments')
  async createCommitment(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z
      .object({
        customerId: z.string(),
        conversationId: z.string().optional(),
        sourceMessageId: z.string().optional(),
        owner: z.enum(['MINE', 'THEIRS']).default('MINE'),
        summary: z.string().min(3).max(500),
        evidenceQuote: z.string().max(500).optional(),
        dueAt: z.string().datetime().optional(),
      })
      .parse(body);

    const customer = await prisma.customer.findFirst({ where: { id: data.customerId, workspaceId } });
    if (!customer) throw new NotFoundException('Customer not found in workspace');

    const commitment = await prisma.commitment.create({
      data: {
        workspaceId,
        customerId: data.customerId,
        conversationId: data.conversationId,
        sourceMessageId: data.sourceMessageId,
        owner: data.owner,
        summary: data.summary,
        evidenceQuote: data.evidenceQuote,
        dueAt: data.dueAt ? new Date(data.dueAt) : undefined,
        status: 'UPCOMING',
      },
    });
    return { commitment };
  }

  @RequirePermission('inbox:reply')
  @Patch('commitments/:commitmentId')
  async updateCommitment(
    @Param('workspaceId') workspaceId: string,
    @Param('commitmentId') commitmentId: string,
    @Body() body: unknown,
  ) {
    const data = z
      .object({ status: z.enum(['PENDING_CONFIRMATION', 'UPCOMING', 'OVERDUE', 'COMPLETED', 'DISMISSED']) })
      .parse(body);
    const existing = await prisma.commitment.findFirst({ where: { id: commitmentId, workspaceId } });
    if (!existing) throw new NotFoundException('Commitment not found');
    const commitment = await prisma.commitment.update({ where: { id: commitmentId }, data });
    return { commitment };
  }

  // ============================================================================
  // AI Brain: Rules, Versioning, Dry-Run Tester, Emergency Pause
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('rules')
  async listRules(@Param('workspaceId') workspaceId: string) {
    const rules = await prisma.aiRule.findMany({
      where: { workspaceId },
      include: { executions: { orderBy: { createdAt: 'desc' }, take: 5 } },
      orderBy: { createdAt: 'desc' },
    });
    return { rules };
  }

  @RequirePermission('ai:configure')
  @Post('rules')
  async createRule(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const data = z
      .object({
        name: z.string().min(2).max(120),
        plainTextRule: z.string().min(5).max(1000),
        requiresApproval: z.boolean().default(true),
      })
      .parse(body);

    const [ws, ruleCount] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.aiRule.count({ where: { workspaceId } }),
    ]);
    const limits = getPlanEntitlements(ws.subscriptionTier);
    if (ruleCount >= limits.maxAiRules) {
      throw new ForbiddenException(`Plan limit reached (${limits.displayName}: max ${limits.maxAiRules} AI rules).`);
    }

    const rule = await prisma.aiRule.create({
      data: {
        workspaceId,
        name: data.name,
        plainTextRule: data.plainTextRule,
        requiresApproval: data.requiresApproval,
        structuredJson: {
          version: 1,
          compiledFrom: 'plain_language',
          policyText: data.plainTextRule,
          requiresHumanApproval: data.requiresApproval,
          allowArbitraryCode: false,
        },
      },
    });

    await prisma.auditLog.create({
      data: { workspaceId, userId: req.auth!.userId, action: 'ai_rule.created', resource: 'AiRule', resourceId: rule.id },
    });
    return { rule };
  }

  @RequirePermission('ai:configure')
  @Patch('rules/:ruleId')
  async updateRule(
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        name: z.string().min(2).max(120).optional(),
        plainTextRule: z.string().min(5).max(1000).optional(),
        enabled: z.boolean().optional(),
        requiresApproval: z.boolean().optional(),
      })
      .parse(body);
    const existing = await prisma.aiRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!existing) throw new NotFoundException('AI rule not found');
    const rule = await prisma.aiRule.update({
      where: { id: ruleId },
      data: { ...data, version: { increment: 1 } },
    });
    return { rule };
  }

  @RequirePermission('ai:configure')
  @Delete('rules/:ruleId')
  async deleteRule(@Param('workspaceId') workspaceId: string, @Param('ruleId') ruleId: string) {
    await prisma.aiRule.deleteMany({ where: { id: ruleId, workspaceId } });
    return { ok: true };
  }

  @RequirePermission('ai:configure')
  @Post('rules/emergency-pause')
  async emergencyPauseAutomation(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    await prisma.$transaction([
      prisma.workspace.update({ where: { id: workspaceId }, data: { aiTrustMode: 'COPILOT' } }),
      prisma.aiRule.updateMany({ where: { workspaceId }, data: { enabled: false } }),
      prisma.auditLog.create({
        data: { workspaceId, userId: req.auth!.userId, action: 'ai_automation.emergency_paused', resource: 'Workspace', resourceId: workspaceId },
      }),
    ]);
    return { ok: true, aiTrustMode: 'COPILOT', allRulesDisabled: true };
  }

  @RequirePermission('ai:use')
  @Post('rules/:ruleId/test')
  async testRule(
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() body: unknown,
  ) {
    const { sampleMessage } = z.object({ sampleMessage: z.string().min(1).max(1000) }).parse(body);
    const { workspace, workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks rule testing');

    const rule = await prisma.aiRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!rule) throw new NotFoundException('AI rule not found');

    const rag = await this.searchKnowledgeChunks(workspaceId, sampleMessage, 2);
    const lower = sampleMessage.toLowerCase();
    const urgent = /urgent|complaint|angry|refund|overdue|cancel|fraud/i.test(lower);

    let outputText: string;
    let status = 'DRY_RUN';
    let aiMode: string = 'deterministic_fallback';
    let aiModel = 'policy-evaluator';

    if (urgent) {
      outputText = `[ESCALATED TO HUMAN] Urgent/sensitive phrase detected. Rule "${rule.name}" paused auto-reply and flagged for owner approval.`;
    } else if (configs.length > 0 && !budgetExceeded) {
      const kbContext = rag.results.map((r) => `[${r.title}]: ${r.content}`).join('\n');
      const res = await this.gateway.completeText({
        workspaceId,
        feature: 'ai_rule_dry_run',
        complexity: 'light',
        taskKind: 'draft',
        workspaceAiEnabled,
        providerConfigs: configs,
        maxTokens: 200,
        systemPrompt: `You are evaluating a workspace automation rule in DRY-RUN mode. Rule: "${rule.plainTextRule}". Use ONLY the provided business knowledge. Draft the exact response that would be proposed for human approval.`,
        userPrompt: `Customer message: ${sampleMessage}\n\nBusiness Knowledge:\n${kbContext || 'None'}`,
      });
      await this.logUsage(workspaceId, 'ai_rule_dry_run', res);
      if (res.mode === 'live' && res.data) {
        aiMode = 'live';
        aiModel = res.model;
        outputText = `[LIVE DRY-RUN (${res.provider}/${res.model}) — "${rule.name}" v${rule.version}]: ${res.data.trim()}`;
      } else {
        status = 'FAILED';
        outputText = `[AI FAILED — NOT EXECUTED] ${res.warning ?? 'Live AI provider unavailable'}`;
      }
    } else {
      const kbHint = rag.results[0] ? ` | Cited KB [${rag.results[0].title}]: ${rag.results[0].content.slice(0, 120)}` : '';
      outputText = `[DETERMINISTIC DRY-RUN — "${rule.name}" v${rule.version}] Prepared policy-compliant draft (${rule.requiresApproval ? 'awaiting human approval' : `eligible in ${workspace.aiTrustMode}`}): Following "${rule.plainTextRule}"${kbHint}`;
    }

    const execution = await prisma.aiRuleExecution.create({
      data: { ruleId: rule.id, status, inputText: sampleMessage, outputText },
    });

    return {
      execution,
      aiMode,
      aiModel,
      ragInfo: {
        retrievalBackend: rag.retrievalBackend,
        embeddingModel: rag.embeddingModel,
        embeddingMode: rag.embeddingMode,
      },
      ragCitations: rag.results,
    };
  }

  // ============================================================================
  // Full Knowledge Base, Controlled Embedding Migration & Hybrid RAG
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('knowledge')
  async listKnowledge(@Param('workspaceId') workspaceId: string) {
    const [ctx, docs, usePgvector] = await Promise.all([
      this.getProviderConfigs(workspaceId),
      prisma.knowledgeDoc.findMany({
        where: { workspaceId },
        include: { _count: { select: { chunks: true } } },
        orderBy: { updatedAt: 'desc' },
      }),
      this.hasNativePgvector(),
    ]);

    const activeEmbeddingModel = resolveModelForTask(ctx.primaryConfig, 'embeddings');
    const activeEmbeddingDims = ctx.primaryConfig.embeddingDims ?? 768;
    const activeEmbeddingProvider = ctx.hasWorkspaceKey || ctx.configs.length > 0 ? ctx.primaryConfig.provider : 'local_hash_vector';

    const indexedCount = docs.filter((d) => d.indexingStatus === 'INDEXED').length;
    const awaitingReindexCount = docs.filter(
      (d) =>
        d.indexingStatus === 'REINDEX_REQUIRED' ||
        d.indexingStatus === 'PENDING' ||
        (activeEmbeddingModel && d.embeddingModel && d.embeddingModel !== activeEmbeddingModel),
    ).length;
    const failedCount = docs.filter((d) => d.indexingStatus === 'FAILED').length;

    return {
      docs,
      summary: {
        activeEmbeddingProvider,
        activeEmbeddingModel: activeEmbeddingModel ?? 'deterministic-64d',
        activeEmbeddingDims,
        retrievalBackend: usePgvector ? 'pgvector_native' : ctx.configs.length > 0 ? 'json_semantic_hybrid' : 'deterministic_keyword_fallback',
        totalDocs: docs.length,
        indexedCount,
        awaitingReindexCount,
        failedCount,
      },
    };
  }

  @RequirePermission('ai:use')
  @Post('knowledge/search')
  async searchKnowledge(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { query, topK = 5 } = z.object({ query: z.string().min(1).max(500), topK: z.number().min(1).max(20).default(5) }).parse(body);
    return this.searchKnowledgeChunks(workspaceId, query, topK);
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/reindex-all')
  async reindexAllKnowledge(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { dryRun = true, confirm = false } = z
      .object({ dryRun: z.boolean().default(true), confirm: z.boolean().default(false) })
      .parse(body ?? {});

    const ctx = await this.getProviderConfigs(workspaceId);
    if (!ctx.workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks Knowledge Base reindexing');
    if (ctx.budgetExceeded) throw new ForbiddenException('Workspace AI budget exceeded — cannot run reindexing');

    const docs = await prisma.knowledgeDoc.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' } });
    const targetModel = resolveModelForTask(ctx.primaryConfig, 'embeddings') ?? 'deterministic-64d';
    const targetDims = ctx.primaryConfig.embeddingDims ?? 768;
    const estimatedChunks = docs.reduce((s, d) => s + Math.min(60, Math.max(1, Math.ceil(d.content.length / 600))), 0);
    const estimatedTokens = docs.reduce((s, d) => s + Math.ceil(d.content.length / 4), 0);
    const estimatedCostUsd = estimateCostUsd(targetModel, estimatedTokens, 0);

    if (dryRun || !confirm) {
      return {
        dryRun: true,
        requiresConfirmation: true,
        docCount: docs.length,
        estimatedChunks,
        estimatedTokens,
        estimatedCostUsd,
        targetProvider: ctx.primaryConfig.provider,
        targetModel,
        targetDims,
      };
    }

    let succeeded = 0;
    let failed = 0;
    const errors: Array<{ docId: string; title: string; error: string }> = [];

    for (const doc of docs) {
      try {
        await prisma.knowledgeDoc.update({ where: { id: doc.id }, data: { indexingStatus: 'INDEXING', indexingError: null } });
        const built = await this.buildEmbeddedChunks(workspaceId, doc.content, ctx.workspaceAiEnabled, ctx.configs);
        const nextVersion = doc.indexVersion + 1;

        await prisma.$transaction(async (tx) => {
          await tx.knowledgeChunk.deleteMany({ where: { docId: doc.id } });
          await tx.knowledgeDoc.update({
            where: { id: doc.id },
            data: {
              indexVersion: nextVersion,
              embeddingProvider: built.provider,
              embeddingModel: built.model,
              embeddingDims: built.dims,
              indexingStatus: 'INDEXED',
              indexingError: null,
              indexedAt: new Date(),
              chunks: {
                create: built.chunks.map((c) => ({
                  ...c,
                  embeddingProvider: built.provider,
                  embeddingModel: built.model,
                  embeddingDims: built.dims,
                  indexVersion: nextVersion,
                })),
              },
            },
          });
        });

        await this.syncNativeVectorsForDoc(doc.id, built.provider, built.model, built.dims);
        succeeded++;
      } catch (err) {
        failed++;
        const msg = sanitizeProviderError(err);
        errors.push({ docId: doc.id, title: doc.title, error: msg });
        await prisma.knowledgeDoc.update({
          where: { id: doc.id },
          data: { indexingStatus: 'FAILED', indexingError: msg },
        });
      }
    }

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'knowledge.reindexed_all',
        resource: 'KnowledgeDoc',
        details: { succeeded, failed, targetProvider: ctx.primaryConfig.provider, targetModel, targetDims },
      },
    });

    return {
      dryRun: false,
      succeeded,
      failed,
      targetProvider: ctx.primaryConfig.provider,
      targetModel,
      targetDims,
      errors,
    };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge')
  async createKnowledge(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z
      .object({
        title: z.string().min(2).max(160),
        sourceType: z.enum(['TEXT', 'URL', 'PDF', 'DOCX', 'CSV', 'FAQ', 'POLICY']).default('TEXT'),
        sourceUrl: z.string().url().optional(),
        content: z.string().min(5).max(80000),
      })
      .parse(body);

    const { workspaceAiEnabled, budgetExceeded, configs, workspace: ws } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks Knowledge Base indexing');

    const docCount = await prisma.knowledgeDoc.count({ where: { workspaceId } });
    const limits = getPlanEntitlements(ws.subscriptionTier);
    if (docCount >= limits.maxKnowledgeDocs) {
      throw new ForbiddenException(`Plan limit reached (${limits.displayName}: max ${limits.maxKnowledgeDocs} KB documents).`);
    }

    if (data.sourceUrl) {
      const ssrf = await validateSafeExternalUrlWithDns(data.sourceUrl);
      if (!ssrf.safe) {
        throw new BadRequestException(`URL rejected by DNS-SSRF guard: ${ssrf.reason}`);
      }
    }

    const built = await this.buildEmbeddedChunks(workspaceId, data.content, workspaceAiEnabled, budgetExceeded ? [] : configs);
    const doc = await prisma.knowledgeDoc.create({
      data: {
        workspaceId,
        title: data.title,
        sourceType: data.sourceType,
        sourceUrl: data.sourceUrl,
        content: data.content,
        embeddingProvider: built.provider,
        embeddingModel: built.model,
        embeddingDims: built.dims,
        indexVersion: 1,
        indexingStatus: 'INDEXED',
        indexedAt: new Date(),
        chunks: {
          create: built.chunks.map((c) => ({
            ...c,
            embeddingProvider: built.provider,
            embeddingModel: built.model,
            embeddingDims: built.dims,
            indexVersion: 1,
          })),
        },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await this.syncNativeVectorsForDoc(doc.id, built.provider, built.model, built.dims);
    return {
      doc,
      embeddingMode: built.mode,
      embeddingProvider: built.provider,
      embeddingModel: built.model,
      embeddingDims: built.dims,
    };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/upload')
  async uploadKnowledgeDocument(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks Knowledge Base upload');

    const file = await (req as unknown as { file: () => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }).file();
    if (!file) throw new BadRequestException('Multipart document file is required');

    const buffer = await file.toBuffer();
    const saved = await this.storage.saveUpload({
      workspaceId,
      category: 'knowledge',
      mimeType: file.mimetype,
      fileName: file.filename,
      buffer,
    });

    const parsed = await extractDocumentText({ buffer, mimeType: file.mimetype, fileName: file.filename });
    if (!parsed.text || parsed.text.length < 3) {
      throw new BadRequestException('Could not extract readable text from uploaded document');
    }

    const built = await this.buildEmbeddedChunks(workspaceId, parsed.text, workspaceAiEnabled, budgetExceeded ? [] : configs);
    const doc = await prisma.knowledgeDoc.create({
      data: {
        workspaceId,
        title: file.filename,
        sourceType: parsed.sourceType,
        content: parsed.text.slice(0, 80000),
        embeddingProvider: built.provider,
        embeddingModel: built.model,
        embeddingDims: built.dims,
        indexVersion: 1,
        indexingStatus: 'INDEXED',
        indexedAt: new Date(),
        chunks: {
          create: built.chunks.map((c) => ({
            ...c,
            embeddingProvider: built.provider,
            embeddingModel: built.model,
            embeddingDims: built.dims,
            indexVersion: 1,
          })),
        },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await this.syncNativeVectorsForDoc(doc.id, built.provider, built.model, built.dims);

    return {
      doc,
      upload: saved,
      embeddingMode: built.mode,
      embeddingProvider: built.provider,
      embeddingModel: built.model,
      embeddingDims: built.dims,
    };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/ingest-url')
  async ingestWebsiteUrl(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { url, title } = z.object({ url: z.string().url(), title: z.string().min(2).max(160).optional() }).parse(body);
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks URL ingestion');

    const fetched = await safeFetchExternalText(url);
    if (!fetched.ok || !fetched.text) {
      throw new BadRequestException(`Website ingestion blocked/failed: ${fetched.error ?? 'empty content'}`);
    }

    const built = await this.buildEmbeddedChunks(workspaceId, fetched.text.slice(0, 40000), workspaceAiEnabled, budgetExceeded ? [] : configs);
    const doc = await prisma.knowledgeDoc.create({
      data: {
        workspaceId,
        title: title ?? new URL(url).hostname,
        sourceType: 'URL',
        sourceUrl: fetched.finalUrl ?? url,
        content: fetched.text.slice(0, 40000),
        embeddingProvider: built.provider,
        embeddingModel: built.model,
        embeddingDims: built.dims,
        indexVersion: 1,
        indexingStatus: 'INDEXED',
        indexedAt: new Date(),
        chunks: {
          create: built.chunks.map((c) => ({
            ...c,
            embeddingProvider: built.provider,
            embeddingModel: built.model,
            embeddingDims: built.dims,
            indexVersion: 1,
          })),
        },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await this.syncNativeVectorsForDoc(doc.id, built.provider, built.model, built.dims);
    return {
      doc,
      embeddingMode: built.mode,
      embeddingProvider: built.provider,
      embeddingModel: built.model,
      embeddingDims: built.dims,
    };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/:docId/reindex')
  async reindexKnowledge(@Param('workspaceId') workspaceId: string, @Param('docId') docId: string) {
    const { workspaceAiEnabled, budgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks reindexing');

    const doc = await prisma.knowledgeDoc.findFirst({ where: { id: docId, workspaceId } });
    if (!doc) throw new NotFoundException('Knowledge document not found');

    const built = await this.buildEmbeddedChunks(workspaceId, doc.content, workspaceAiEnabled, budgetExceeded ? [] : configs);
    const nextVersion = doc.indexVersion + 1;
    const updated = await prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({ where: { docId: doc.id } });
      return tx.knowledgeDoc.update({
        where: { id: doc.id },
        data: {
          version: { increment: 1 },
          indexVersion: nextVersion,
          embeddingProvider: built.provider,
          embeddingModel: built.model,
          embeddingDims: built.dims,
          indexingStatus: 'INDEXED',
          indexingError: null,
          indexedAt: new Date(),
          chunks: {
            create: built.chunks.map((c) => ({
              ...c,
              embeddingProvider: built.provider,
              embeddingModel: built.model,
              embeddingDims: built.dims,
              indexVersion: nextVersion,
            })),
          },
        },
        include: { _count: { select: { chunks: true } } },
      });
    });
    await this.syncNativeVectorsForDoc(updated.id, built.provider, built.model, built.dims);
    return {
      doc: updated,
      embeddingMode: built.mode,
      embeddingProvider: built.provider,
      embeddingModel: built.model,
      embeddingDims: built.dims,
    };
  }

  @RequirePermission('ai:configure')
  @Delete('knowledge/:docId')
  async deleteKnowledge(@Param('workspaceId') workspaceId: string, @Param('docId') docId: string) {
    await prisma.knowledgeDoc.deleteMany({ where: { id: docId, workspaceId } });
    return { ok: true };
  }

  // ============================================================================
  // Complete AI Usage & Cost Dashboard
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('usage')
  async getAiUsage(@Param('workspaceId') workspaceId: string) {
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const [ws, logs, allTotals, todayLogs, monthAgg] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { aiDailyBudgetUsd: true, aiMonthlyBudgetUsd: true },
      }),
      prisma.aiUsageLog.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.aiUsageLog.aggregate({
        where: { workspaceId },
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _avg: { latencyMs: true },
        _count: true,
      }),
      prisma.aiUsageLog.findMany({
        where: { workspaceId, createdAt: { gte: startOfDay } },
      }),
      prisma.aiUsageLog.aggregate({
        where: { workspaceId, createdAt: { gte: startOfMonth } },
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _count: true,
      }),
    ]);

    const todaySuccess = todayLogs.filter((l) => l.success).length;
    const todayFailed = todayLogs.length - todaySuccess;
    const todayIn = todayLogs.reduce((s, l) => s + l.inputTokens, 0);
    const todayOut = todayLogs.reduce((s, l) => s + l.outputTokens, 0);
    const todayCost = todayLogs.reduce((s, l) => s + Number(l.estimatedCostUsd), 0);
    const todayAvgLatency =
      todayLogs.length > 0 ? Math.round(todayLogs.reduce((s, l) => s + l.latencyMs, 0) / todayLogs.length) : 0;

    const aggregateBy = (keyFn: (l: (typeof logs)[number]) => string) => {
      const map = new Map<string, { key: string; requests: number; success: number; failed: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number; totalLatency: number }>();
      for (const l of logs) {
        const k = keyFn(l);
        const cur = map.get(k) ?? { key: k, requests: 0, success: 0, failed: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, totalLatency: 0 };
        cur.requests++;
        if (l.success) cur.success++;
        else cur.failed++;
        cur.inputTokens += l.inputTokens;
        cur.outputTokens += l.outputTokens;
        cur.estimatedCostUsd += Number(l.estimatedCostUsd);
        cur.totalLatency += l.latencyMs;
        map.set(k, cur);
      }
      return Array.from(map.values())
        .map((v) => ({
          key: v.key,
          requests: v.requests,
          success: v.success,
          failed: v.failed,
          inputTokens: v.inputTokens,
          outputTokens: v.outputTokens,
          estimatedCostUsd: v.estimatedCostUsd.toFixed(6),
          avgLatencyMs: v.requests > 0 ? Math.round(v.totalLatency / v.requests) : 0,
        }))
        .sort((a, b) => b.requests - a.requests);
    };

    return {
      totals: {
        calls: allTotals._count,
        inputTokens: allTotals._sum.inputTokens ?? 0,
        outputTokens: allTotals._sum.outputTokens ?? 0,
        estimatedCostUsd: allTotals._sum.estimatedCostUsd?.toString() ?? '0.000000',
        avgLatencyMs: Math.round(allTotals._avg.latencyMs ?? 0),
      },
      today: {
        requests: todayLogs.length,
        successful: todaySuccess,
        failed: todayFailed,
        inputTokens: todayIn,
        outputTokens: todayOut,
        estimatedCostUsd: todayCost.toFixed(6),
        dailyBudgetUsd: Number(ws.aiDailyBudgetUsd).toFixed(2),
        avgLatencyMs: todayAvgLatency,
      },
      month: {
        requests: monthAgg._count,
        inputTokens: monthAgg._sum.inputTokens ?? 0,
        outputTokens: monthAgg._sum.outputTokens ?? 0,
        estimatedCostUsd: monthAgg._sum.estimatedCostUsd?.toString() ?? '0.000000',
        monthlyBudgetUsd: Number(ws.aiMonthlyBudgetUsd).toFixed(2),
      },
      byFeature: aggregateBy((l) => l.feature),
      byModel: aggregateBy((l) => l.model),
      byProvider: aggregateBy((l) => l.provider),
      costDisclaimer: 'Estimated costs are calculated from provider token metadata and documented rate tables. Verify actual invoiced charges in your provider billing console.',
      logs,
    };
  }

  private async buildEmbeddedChunks(
    workspaceId: string,
    content: string,
    workspaceAiEnabled: boolean,
    configs: AiProviderConfig[],
  ) {
    const chunks: Array<{ chunkIndex: number; content: string; embedding: number[] }> = [];
    let provider = 'local_hash_vector';
    let model = 'deterministic-64d';
    let mode: 'live' | 'deterministic_fallback' = 'deterministic_fallback';
    let dims = 64;
    let totalInTok = 0;
    let totalCost = 0;
    let totalLatency = 0;

    for (let i = 0; i < content.length; i += 600) {
      const slice = content.slice(i, i + 600).trim();
      if (!slice) continue;
      const emb = await this.gateway.embedText({ text: slice, workspaceAiEnabled, providerConfigs: configs, allowFallback: true });
      provider = emb.provider;
      model = emb.model;
      mode = emb.mode;
      dims = emb.embedding.length;
      totalInTok += emb.inputTokens;
      totalCost += emb.estimatedCostUsd;
      totalLatency += emb.latencyMs;
      chunks.push({ chunkIndex: chunks.length, content: slice, embedding: emb.embedding });
      if (chunks.length >= 60) break;
    }

    if (mode === 'live') {
      await this.logUsage(workspaceId, 'rag_doc_embed', {
        provider,
        model,
        mode: 'live',
        success: true,
        inputTokens: totalInTok,
        outputTokens: 0,
        estimatedCostUsd: totalCost,
        latencyMs: totalLatency,
      });
    }

    return { chunks, provider, model, mode, dims };
  }
}
