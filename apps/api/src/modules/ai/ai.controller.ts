import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AI_PROVIDER_CAPABILITIES,
  AiFirewallBlockedError,
  AiGateway,
  evaluateToneGuard,
  hybridScoreChunk,
  type AiProviderConfig,
  type AiProviderName,
} from '@tazko/ai';
import { matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import { decryptSecret, safeFetchExternalText, validateSafeExternalUrlWithDns } from '@tazko/security';
import { getLanguageByCode, getPlanEntitlements } from '@tazko/shared';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { extractDocumentText } from '../../common/document-parser.js';
import { StorageService } from '../../common/storage.service.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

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

@ApiTags('AI Intelligence Engine, Multimodal & RAG')
@Controller('api/v1/workspaces/:workspaceId/ai')
export class AiController {
  private readonly gateway = new AiGateway();

  constructor(@Inject(StorageService) private readonly storage: StorageService) {}

  private async getProviderConfigs(workspaceId: string): Promise<{
    workspaceAiEnabled: boolean;
    dailyBudgetExceeded: boolean;
    configs: AiProviderConfig[];
  }> {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todaySpend = await prisma.aiUsageLog.aggregate({
      where: { workspaceId, createdAt: { gte: startOfDay } },
      _sum: { estimatedCostUsd: true },
    });
    const spentUsd = Number(todaySpend._sum.estimatedCostUsd ?? 0);
    const budgetUsd = Number(ws.aiDailyBudgetUsd ?? 2);
    const dailyBudgetExceeded = budgetUsd > 0 && spentUsd >= budgetUsd;

    const configs: AiProviderConfig[] = [];
    if (ws.aiEncryptedApiKey) {
      try {
        const key = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
        configs.push({
          provider: ws.aiProvider as AiProviderName,
          apiKey: key,
          lightModel: ws.aiLightModel,
          heavyModel: ws.aiHeavyModel,
        });
      } catch {
        // Ignore corrupted workspace key
      }
    }

    if (process.env.GEMINI_API_KEY) {
      configs.push({
        provider: 'gemini',
        apiKey: process.env.GEMINI_API_KEY,
        lightModel: process.env.AI_LIGHT_MODEL ?? 'gemini-2.5-flash-lite',
        heavyModel: process.env.AI_HEAVY_MODEL ?? 'gemini-2.5-flash',
      });
    }
    if (process.env.OPENAI_API_KEY) {
      configs.push({
        provider: 'openai',
        apiKey: process.env.OPENAI_API_KEY,
        lightModel: process.env.OPENAI_MODEL_LIGHT ?? 'gpt-4.1-mini',
        heavyModel: process.env.OPENAI_MODEL_HEAVY ?? 'gpt-4.1',
      });
    }
    if (process.env.ANTHROPIC_API_KEY) {
      configs.push({
        provider: 'anthropic',
        apiKey: process.env.ANTHROPIC_API_KEY,
        lightModel: process.env.ANTHROPIC_MODEL_LIGHT ?? 'claude-3-5-haiku-latest',
        heavyModel: process.env.ANTHROPIC_MODEL_HEAVY ?? 'claude-sonnet-4-20250514',
      });
    }
    if (process.env.OPENAI_COMPAT_BASE_URL) {
      configs.push({
        provider: 'openai_compatible',
        baseUrl: process.env.OPENAI_COMPAT_BASE_URL,
        apiKey: process.env.OPENAI_COMPAT_API_KEY,
        lightModel: process.env.OPENAI_COMPAT_MODEL ?? 'llama-3.3-70b-versatile',
        heavyModel: process.env.OPENAI_COMPAT_MODEL ?? 'llama-3.3-70b-versatile',
      });
    }

    return { workspaceAiEnabled: ws.aiEnabled, dailyBudgetExceeded, configs };
  }

  private async logUsage(
    workspaceId: string,
    feature: string,
    res: { provider: string; model: string; mode: string; inputTokens: number; outputTokens: number; estimatedCostUsd: number; latencyMs: number },
  ) {
    await prisma.aiUsageLog.create({
      data: {
        workspaceId,
        feature,
        provider: res.provider,
        model: res.model,
        mode: res.mode,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        estimatedCostUsd: res.estimatedCostUsd,
        latencyMs: res.latencyMs,
      },
    });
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

  private async syncNativeVectorsForDoc(docId: string, model: string, dims: number) {
    if (!(await this.hasNativePgvector())) return;
    const chunks = await prisma.knowledgeChunk.findMany({ where: { docId }, select: { id: true, embedding: true } });
    for (const c of chunks) {
      if (!Array.isArray(c.embedding) || c.embedding.length !== dims) continue;
      const vecLiteral = `[${(c.embedding as number[]).join(',')}]`;
      await prisma.$executeRaw`
        UPDATE "KnowledgeChunk"
        SET "embeddingVector" = ${vecLiteral}::vector,
            "embeddingModel" = ${model},
            "embeddingDims" = ${dims}
        WHERE id = ${c.id}
      `;
    }
  }

  private async searchKnowledgeChunks(workspaceId: string, query: string, topK = 4) {
    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }
    const qEmbed = await this.gateway.embedText({ text: query, workspaceAiEnabled, providerConfigs: configs });
    const usePgvector = await this.hasNativePgvector();

    if (usePgvector && qEmbed.embedding.length > 0) {
      const vecLiteral = `[${qEmbed.embedding.join(',')}]`;
      const dims = qEmbed.embedding.length;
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
        ORDER BY kc."embeddingVector" <=> ${vecLiteral}::vector ASC
        LIMIT ${Math.max(topK * 3, 12)}
      `;

      const qTokens = query
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 2);
      const hybrid = rows
        .map((r) => {
          const lower = r.content.toLowerCase();
          const kwScore = qTokens.length > 0 ? qTokens.filter((t) => lower.includes(t)).length / qTokens.length : 0;
          const score = Number((kwScore * 0.55 + Math.max(0, r.cosineSim) * 0.45).toFixed(4));
          return { ...r, score };
        })
        .filter((s) => s.score > 0.05)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);

      if (hybrid.length > 0) {
        return {
          embeddingMode: qEmbed.mode,
          embeddingModel: qEmbed.model,
          embeddingDims: dims,
          retrievalBackend: 'pgvector_native' as const,
          results: hybrid,
        };
      }
    }

    const chunks = await prisma.knowledgeChunk.findMany({
      where: { doc: { workspaceId } },
      include: { doc: { select: { id: true, title: true, sourceType: true, sourceUrl: true } } },
      take: 250,
    });

    const scored = chunks
      .map((c) => {
        const vec = Array.isArray(c.embedding) ? (c.embedding as number[]) : null;
        // Guard: never compute cosine similarity across mismatched dimensions!
        const safeVec = vec && vec.length === qEmbed.embedding.length ? vec : null;
        const score = hybridScoreChunk(query, qEmbed.embedding, c.content, safeVec);
        return {
          chunkId: c.id,
          docId: c.doc.id,
          title: c.doc.title,
          sourceType: c.doc.sourceType,
          sourceUrl: c.doc.sourceUrl,
          content: c.content,
          score,
        };
      })
      .filter((s) => s.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return {
      embeddingMode: qEmbed.mode,
      embeddingModel: qEmbed.model,
      embeddingDims: qEmbed.embedding.length,
      retrievalBackend: usePgvector ? ('pgvector_native' as const) : ('json_cosine_fallback' as const),
      results: scored,
    };
  }

  // ============================================================================
  // Provider Capabilities & Live Connection Test
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('capabilities')
  async getCapabilities(@Param('workspaceId') workspaceId: string) {
    const { configs, dailyBudgetExceeded } = await this.getProviderConfigs(workspaceId);
    const activeProviders = configs.map((c) => c.provider);
    return {
      providers: Object.values(AI_PROVIDER_CAPABILITIES),
      activeProviders,
      hasLiveProvider: activeProviders.length > 0,
      dailyBudgetExceeded,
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

    let keyToUse = parsed.apiKey;
    if (!keyToUse) {
      const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
      if (ws.aiEncryptedApiKey && ws.aiProvider === parsed.provider) {
        keyToUse = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
      }
    }

    const result = await this.gateway.testConnection({
      provider: parsed.provider,
      apiKey: keyToUse,
      baseUrl: parsed.baseUrl,
      lightModel: parsed.lightModel,
      heavyModel: parsed.heavyModel ?? parsed.lightModel,
      embeddingModel: parsed.embeddingModel,
    });
    return { test: result, capabilities: AI_PROVIDER_CAPABILITIES[parsed.provider] };
  }

  @RequirePermission('ai:configure')
  @Post('test-capabilities')
  async testCapabilities(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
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

    let keyToUse = parsed.apiKey;
    if (!keyToUse) {
      const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
      if (ws.aiEncryptedApiKey && ws.aiProvider === parsed.provider) {
        keyToUse = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
      }
    }

    return this.gateway.runCapabilitySuite({
      provider: parsed.provider,
      apiKey: keyToUse,
      baseUrl: parsed.baseUrl,
      lightModel: parsed.lightModel,
      heavyModel: parsed.heavyModel ?? parsed.lightModel,
      embeddingModel: parsed.embeddingModel,
    });
  }

  // ============================================================================
  // Today Dashboard Briefing (Date Range, Channel & Agent Filtering + Firewall Safe)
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
  ) {
    const lang = getLanguageByCode(langCode);
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });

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

    // Locked conversation IDs excluded from commitments & orders too!
    const lockedConvs = await prisma.conversation.findMany({
      where: { workspaceId, aiFirewallLocked: true },
      select: { id: true },
    });
    const lockedIds = lockedConvs.map((c) => c.id);

    const [conversations, commitments, pendingOrders, khataCustomers] = await Promise.all([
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
          messages: { orderBy: { createdAt: 'desc' }, take: 3 },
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
    ]);

    const items = conversations.map((c) => {
      const latestMsg = c.messages[0];
      const latestOrder = pendingOrders.find((o) => o.customerId === c.customerId);
      const statusBadge =
        c.priority === 'URGENT'
          ? 'URGENT'
          : latestOrder
            ? 'ORDER_PENDING'
            : Number(c.customer.khataBalance) > 0
              ? 'PAYMENT_DUE'
              : c.unreadCount > 0
                ? 'NEEDS_REPLY'
                : 'ACTIVE';

      return {
        conversationId: c.id,
        sourceMessageId: latestMsg?.id ?? null,
        customerId: c.customerId,
        customerName: c.customer.name,
        channel: c.primaryChannel,
        assignedAgentName: c.assignedAgent?.name ?? 'Unassigned',
        statusBadge,
        summary: c.aiSummary ?? latestMsg?.transcript ?? latestMsg?.body ?? c.lastMessagePreview ?? 'Open conversation',
        khataBalance: c.customer.khataBalance.toString(),
        pendingOrderTotal: latestOrder?.grandTotal.toString() ?? null,
        unreadCount: c.unreadCount,
        lastMessageAt: c.lastMessageAt,
      };
    });

    const totalOutstandingKhata = khataCustomers.reduce((sum, c) => sum + Number(c.khataBalance), 0);

    await this.logUsage(workspaceId, 'morning_briefing', {
      provider: 'db_grounded',
      model: 'briefing-aggregator',
      mode: 'deterministic_fallback',
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: 5,
    });

    return {
      language: lang,
      range,
      generatedAt: new Date().toISOString(),
      stats: {
        prioritizedConversations: items.length,
        openCommitments: commitments.length,
        overdueCommitments: commitments.filter((c) => c.status === 'OVERDUE').length,
        pendingOrdersCount: pendingOrders.length,
        totalOutstandingKhata: totalOutstandingKhata.toFixed(2),
      },
      items,
      commitments,
      pendingOrders,
    };
  }

  // ============================================================================
  // Actionable Follow-Up Deck (Real DB records — Approve & Send, Snooze, Dismiss)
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
        messages: { orderBy: { createdAt: 'desc' }, take: 2 },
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
    const data = z
      .object({
        action: z.enum(['SNOOZE', 'DISMISS']),
      })
      .parse(body);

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
  // Global Ask TAZKO (Tenant-scoped DB + Hybrid RAG with source citations)
  // ============================================================================

  @RequirePermission('ai:use')
  @Post('ask')
  async askChiefOfStaff(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { question, lang = 'ur' } = z.object({ question: z.string().min(2).max(1000), lang: z.string().default('ur') }).parse(body);
    const { workspaceAiEnabled, dailyBudgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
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
      ...conversations.slice(0, 4).map((c) => ({
        type: 'conversation',
        id: c.id,
        label: `${c.customer.name} (${c.primaryChannel})`,
        excerpt: c.messages[0]?.body ?? c.lastMessagePreview ?? '',
      })),
      ...rag.results.map((r) => ({
        type: 'knowledge',
        id: r.docId,
        label: `KB: ${r.title}`,
        excerpt: r.content.slice(0, 160),
      })),
    ];

    const contextLines = [
      `Open Conversations (${conversations.length}):`,
      ...conversations.map((c) => `- [${c.customer.name} via ${c.primaryChannel}, unread=${c.unreadCount}, priority=${c.priority}]: ${c.messages[0]?.body ?? ''}`),
      `Pending Orders (${orders.length}):`,
      ...orders.map((o) => `- ${o.orderNumber} for ${o.customer.name}: ${o.grandTotal} ${o.currency} (${o.status})`),
      `Outstanding Khata (${khataCustomers.length} customers):`,
      ...khataCustomers.map((k) => `- ${k.name}: Rs. ${k.khataBalance}`),
      `Open Commitments (${commitments.length}):`,
      ...commitments.map((cm) => `- [${cm.owner}/${cm.status}] ${cm.customer.name}: ${cm.summary}`),
      ...(rag.results.length > 0 ? [`Relevant Knowledge Base Chunks:`, ...rag.results.map((r) => `- [${r.title}]: ${r.content}`)] : []),
    ].join('\n');

    const res = await this.gateway.completeText({
      workspaceId,
      feature: 'chief_of_staff_ask',
      complexity: 'heavy',
      workspaceAiEnabled,
      providerConfigs: dailyBudgetExceeded ? [] : configs,
      systemPrompt: `You are TAZKO AI Chief of Staff. Answer ONLY using authorized workspace records and knowledge chunks. Never invent customer names, amounts, or deadlines. Separate recommendations from actions. Respond in ${getLanguageByCode(lang).label}.`,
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
      warning: dailyBudgetExceeded ? 'Daily AI budget reached; returned deterministic summary.' : res.warning,
      sources,
    };
  }

  // ============================================================================
  // Multimodal Audio Transcription & Image OCR (Multipart Endpoints)
  // ============================================================================

  @RequirePermission('ai:use')
  @Post('transcribe')
  async transcribeUploadedAudio(
    @Param('workspaceId') workspaceId: string,
    @Query('conversationId') conversationId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspaceAiEnabled, dailyBudgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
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
      providerConfigs: dailyBudgetExceeded ? [] : configs,
    });
    await this.logUsage(workspaceId, 'audio_transcribe', res);

    // If live transcript returned, also run deterministic rate-list matching!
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
    const { workspaceAiEnabled, dailyBudgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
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
      providerConfigs: dailyBudgetExceeded ? [] : configs,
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

    const { workspaceAiEnabled, dailyBudgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled || conversation.aiFirewallLocked) {
      throw new ForbiddenException('AI processing is blocked by AI Firewall for this conversation');
    }

    const latestInbound = conversation.messages.find((m) => m.direction === 'INBOUND');
    const rag = latestInbound
      ? await this.searchKnowledgeChunks(workspaceId, latestInbound.transcript ?? latestInbound.body, 2)
      : { results: [] };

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
        providerConfigs: dailyBudgetExceeded ? [] : configs,
      });

      await this.logUsage(workspaceId, 'draft_reply', res);
      return {
        draft: res.data?.draft ?? '',
        language: res.data?.language ?? lang,
        rtl: res.data?.rtl ?? false,
        mode: res.mode,
        provider: res.provider,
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
    const { workspaceAiEnabled, dailyBudgetExceeded, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled || message.conversation.aiFirewallLocked) {
      throw new ForbiddenException('AI Firewall blocks translation on this conversation');
    }

    const res = await this.gateway.translateMessage({
      workspaceId,
      messageId,
      text: message.transcript ?? message.body,
      targetLang,
      aiFirewallLocked: message.conversation.aiFirewallLocked,
      providerConfigs: dailyBudgetExceeded ? [] : configs,
    });
    await this.logUsage(workspaceId, 'translate', res);
    return { ...res.data, mode: res.mode, provider: res.provider, warning: res.warning };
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
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    if (!ws.aiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks rule testing');

    const rule = await prisma.aiRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!rule) throw new NotFoundException('AI rule not found');

    const rag = await this.searchKnowledgeChunks(workspaceId, sampleMessage, 2);
    const lower = sampleMessage.toLowerCase();
    const urgent = /urgent|complaint|angry|refund|overdue|cancel|fraud/i.test(lower);
    const kbHint = rag.results[0] ? ` | Cited KB [${rag.results[0].title}]: ${rag.results[0].content.slice(0, 120)}` : '';
    const outputText = urgent
      ? `[ESCALATED TO HUMAN] Urgent/sensitive phrase detected. Rule "${rule.name}" paused auto-reply and flagged for owner approval.`
      : `[DRY-RUN MATCH: "${rule.name}" v${rule.version}] Prepared policy-compliant draft (${rule.requiresApproval ? 'awaiting human approval' : 'eligible in allowed trust mode'}): Following "${rule.plainTextRule}"${kbHint}`;

    const execution = await prisma.aiRuleExecution.create({
      data: { ruleId: rule.id, status: 'DRY_RUN', inputText: sampleMessage, outputText },
    });

    return { execution, ragCitations: rag.results };
  }

  // ============================================================================
  // Full Knowledge Base & Hybrid RAG (Text, Multipart PDF/DOCX/XLSX/CSV, SSRF-Safe URL)
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('knowledge')
  async listKnowledge(@Param('workspaceId') workspaceId: string) {
    const docs = await prisma.knowledgeDoc.findMany({
      where: { workspaceId },
      include: { _count: { select: { chunks: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    return { docs };
  }

  @RequirePermission('ai:use')
  @Post('knowledge/search')
  async searchKnowledge(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { query, topK = 5 } = z.object({ query: z.string().min(1).max(500), topK: z.number().min(1).max(20).default(5) }).parse(body);
    return this.searchKnowledgeChunks(workspaceId, query, topK);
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

    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks Knowledge Base indexing');

    const [ws, docCount] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.knowledgeDoc.count({ where: { workspaceId } }),
    ]);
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

    const { chunks, model, dims } = await this.buildEmbeddedChunks(data.content, workspaceAiEnabled, configs);
    const doc = await prisma.knowledgeDoc.create({
      data: {
        workspaceId,
        title: data.title,
        sourceType: data.sourceType,
        sourceUrl: data.sourceUrl,
        content: data.content,
        indexedAt: new Date(),
        chunks: { create: chunks },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await this.syncNativeVectorsForDoc(doc.id, model, dims);
    return { doc, embeddingModel: model, embeddingDims: dims };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/upload')
  async uploadKnowledgeDocument(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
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

    const { chunks, model, dims } = await this.buildEmbeddedChunks(parsed.text, workspaceAiEnabled, configs);
    const doc = await prisma.knowledgeDoc.create({
      data: {
        workspaceId,
        title: file.filename,
        sourceType: parsed.sourceType,
        content: parsed.text.slice(0, 80000),
        indexedAt: new Date(),
        chunks: { create: chunks },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await this.syncNativeVectorsForDoc(doc.id, model, dims);

    return { doc, upload: saved, embeddingModel: model, embeddingDims: dims };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/ingest-url')
  async ingestWebsiteUrl(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { url, title } = z.object({ url: z.string().url(), title: z.string().min(2).max(160).optional() }).parse(body);
    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks URL ingestion');

    const fetched = await safeFetchExternalText(url);
    if (!fetched.ok || !fetched.text) {
      throw new BadRequestException(`Website ingestion blocked/failed: ${fetched.error ?? 'empty content'}`);
    }

    const { chunks, model, dims } = await this.buildEmbeddedChunks(fetched.text.slice(0, 40000), workspaceAiEnabled, configs);
    const doc = await prisma.knowledgeDoc.create({
      data: {
        workspaceId,
        title: title ?? new URL(url).hostname,
        sourceType: 'URL',
        sourceUrl: fetched.finalUrl ?? url,
        content: fetched.text.slice(0, 40000),
        indexedAt: new Date(),
        chunks: { create: chunks },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await this.syncNativeVectorsForDoc(doc.id, model, dims);
    return { doc, embeddingModel: model, embeddingDims: dims };
  }

  @RequirePermission('ai:configure')
  @Post('knowledge/:docId/reindex')
  async reindexKnowledge(@Param('workspaceId') workspaceId: string, @Param('docId') docId: string) {
    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) throw new ForbiddenException('Workspace AI Firewall blocks reindexing');

    const doc = await prisma.knowledgeDoc.findFirst({ where: { id: docId, workspaceId } });
    if (!doc) throw new NotFoundException('Knowledge document not found');

    const { chunks, model, dims } = await this.buildEmbeddedChunks(doc.content, workspaceAiEnabled, configs);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({ where: { docId: doc.id } });
      return tx.knowledgeDoc.update({
        where: { id: doc.id },
        data: { version: { increment: 1 }, indexedAt: new Date(), chunks: { create: chunks } },
        include: { _count: { select: { chunks: true } } },
      });
    });
    await this.syncNativeVectorsForDoc(updated.id, model, dims);
    return { doc: updated, embeddingModel: model, embeddingDims: dims };
  }

  @RequirePermission('ai:configure')
  @Delete('knowledge/:docId')
  async deleteKnowledge(@Param('workspaceId') workspaceId: string, @Param('docId') docId: string) {
    await prisma.knowledgeDoc.deleteMany({ where: { id: docId, workspaceId } });
    return { ok: true };
  }

  @RequirePermission('ai:use')
  @Get('usage')
  async getAiUsage(@Param('workspaceId') workspaceId: string) {
    const [logs, totals] = await Promise.all([
      prisma.aiUsageLog.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.aiUsageLog.aggregate({
        where: { workspaceId },
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _count: true,
      }),
    ]);
    return {
      totals: {
        calls: totals._count,
        inputTokens: totals._sum.inputTokens ?? 0,
        outputTokens: totals._sum.outputTokens ?? 0,
        estimatedCostUsd: totals._sum.estimatedCostUsd?.toString() ?? '0.000000',
      },
      logs,
    };
  }

  private async buildEmbeddedChunks(content: string, workspaceAiEnabled: boolean, configs: AiProviderConfig[]) {
    const chunks: Array<{ chunkIndex: number; content: string; embedding: number[] }> = [];
    let model = 'deterministic-64d';
    let dims = 64;
    for (let i = 0; i < content.length; i += 600) {
      const slice = content.slice(i, i + 600).trim();
      if (!slice) continue;
      const emb = await this.gateway.embedText({ text: slice, workspaceAiEnabled, providerConfigs: configs });
      model = emb.model;
      dims = emb.embedding.length;
      chunks.push({ chunkIndex: chunks.length, content: slice, embedding: emb.embedding });
      if (chunks.length >= 60) break;
    }
    return { chunks, model, dims };
  }
}
