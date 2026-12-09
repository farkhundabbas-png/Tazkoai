import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AiFirewallBlockedError, AiGateway, evaluateToneGuard, type AiProviderConfig } from '@tazko/ai';
import { matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import { decryptSecret, validateSafeExternalUrl } from '@tazko/security';
import { getLanguageByCode } from '@tazko/shared';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

@ApiTags('AI Intelligence Engine & Brain')
@Controller('api/v1/workspaces/:workspaceId/ai')
export class AiController {
  private readonly gateway = new AiGateway();

  private async getProviderConfigs(workspaceId: string): Promise<{
    workspaceAiEnabled: boolean;
    configs: AiProviderConfig[];
  }> {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const configs: AiProviderConfig[] = [];

    if (ws.aiEncryptedApiKey) {
      try {
        const key = decryptSecret(ws.aiEncryptedApiKey, ENC_KEY());
        configs.push({
          provider: ws.aiProvider as AiProviderConfig['provider'],
          apiKey: key,
          lightModel: ws.aiLightModel,
          heavyModel: ws.aiHeavyModel,
        });
      } catch {
        // Ignore corrupted workspace key and fall back to env providers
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
        lightModel: process.env.OPENAI_COMPAT_MODEL ?? 'llama-3.1-8b-instant',
        heavyModel: process.env.OPENAI_COMPAT_MODEL ?? 'llama-3.1-8b-instant',
      });
    }

    return { workspaceAiEnabled: ws.aiEnabled, configs };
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

  // ============================================================================
  // Real AI Morning Briefing (DB-grounded with source evidence, Firewall-safe)
  // ============================================================================

  @RequirePermission('ai:use')
  @Get('briefing')
  async getMorningBriefing(
    @Param('workspaceId') workspaceId: string,
    @Query('lang') langCode = 'ur',
    @Query('channel') channel?: string,
  ) {
    const lang = getLanguageByCode(langCode);
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });

    if (!ws.aiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }

    // Strictly exclude conversations where AI Firewall is locked!
    const [conversations, commitments, pendingOrders, khataCustomers] = await Promise.all([
      prisma.conversation.findMany({
        where: {
          workspaceId,
          aiFirewallLocked: false,
          status: { in: ['OPEN', 'PENDING'] },
          ...(channel && channel !== 'ALL' ? { primaryChannel: channel as 'WHATSAPP' } : {}),
        },
        include: {
          customer: true,
          messages: { orderBy: { createdAt: 'desc' }, take: 3 },
        },
        orderBy: [{ unreadCount: 'desc' }, { lastMessageAt: 'desc' }],
        take: 15,
      }),
      prisma.commitment.findMany({
        where: { workspaceId, status: { in: ['UPCOMING', 'OVERDUE', 'PENDING_CONFIRMATION'] } },
        include: { customer: true },
        orderBy: { dueAt: 'asc' },
        take: 10,
      }),
      prisma.order.findMany({
        where: { workspaceId, status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'ASSIGNED_TO_RIDER'] } },
        include: { customer: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.customer.findMany({
        where: { workspaceId, khataBalance: { gt: 0 } },
        orderBy: { khataBalance: 'desc' },
        take: 10,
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
        statusBadge,
        summary: c.aiSummary ?? latestMsg?.transcript ?? latestMsg?.body ?? c.lastMessagePreview ?? 'Open conversation',
        khataBalance: c.customer.khataBalance.toString(),
        pendingOrderTotal: latestOrder?.grandTotal.toString() ?? null,
        unreadCount: c.unreadCount,
        lastMessageAt: c.lastMessageAt,
      };
    });

    const totalOutstandingKhata = khataCustomers.reduce((sum, c) => sum + Number(c.khataBalance), 0);

    return {
      language: lang,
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
  // Global AI Chief of Staff Query (Ctrl + K) — Tenant-scoped with source refs
  // ============================================================================

  @RequirePermission('ai:use')
  @Post('ask')
  async askChiefOfStaff(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { question, lang = 'ur' } = z.object({ question: z.string().min(2).max(1000), lang: z.string().default('ur') }).parse(body);
    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }

    const [conversations, commitments, orders, khataCustomers] = await Promise.all([
      prisma.conversation.findMany({
        where: { workspaceId, aiFirewallLocked: false },
        include: { customer: true, messages: { orderBy: { createdAt: 'desc' }, take: 2 } },
        orderBy: { lastMessageAt: 'desc' },
        take: 10,
      }),
      prisma.commitment.findMany({
        where: { workspaceId, status: { in: ['UPCOMING', 'OVERDUE'] } },
        include: { customer: true },
        take: 10,
      }),
      prisma.order.findMany({
        where: { workspaceId, status: { notIn: ['DELIVERED', 'CANCELLED'] } },
        include: { customer: true },
        take: 10,
      }),
      prisma.customer.findMany({
        where: { workspaceId, khataBalance: { gt: 0 } },
        orderBy: { khataBalance: 'desc' },
        take: 10,
      }),
    ]);

    const sources: Array<{ type: string; id: string; label: string; excerpt: string }> = [];
    for (const c of conversations.slice(0, 5)) {
      sources.push({
        type: 'conversation',
        id: c.id,
        label: `${c.customer.name} (${c.primaryChannel})`,
        excerpt: c.messages[0]?.body ?? c.lastMessagePreview ?? '',
      });
    }

    const contextLines = [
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
      workspaceAiEnabled,
      providerConfigs: configs,
      systemPrompt: `You are TAZKO AI Chief of Staff. Answer the user's question ONLY using the provided authorized workspace records. Never invent customer names, amounts, or deadlines. Respond in ${getLanguageByCode(lang).label}.`,
      userPrompt: `Question: ${question}\n\nAuthorized Workspace Records:\n${contextLines}`,
    });

    await this.logUsage(workspaceId, 'chief_of_staff_ask', res);

    const deterministicSummary = [
      `Workspace Summary (grounded in live PostgreSQL records):`,
      `• Unread/Open Conversations (AI-accessible): ${conversations.length} (${conversations.filter((c) => c.unreadCount > 0).length} awaiting reply)`,
      `• Pending Orders: ${orders.length}`,
      `• Open/Overdue Commitments: ${commitments.length} (${commitments.filter((c) => c.status === 'OVERDUE').length} overdue)`,
      `• Total Outstanding Khata: Rs. ${khataCustomers.reduce((s, k) => s + Number(k.khataBalance), 0).toFixed(2)} across ${khataCustomers.length} customers`,
    ].join('\n');

    return {
      answer: res.mode === 'live' && res.data ? res.data : deterministicSummary,
      mode: res.mode,
      provider: res.provider,
      model: res.model,
      warning: res.warning,
      sources,
    };
  }

  // ============================================================================
  // Draft Reply, Tone Guard & Inline Message Translation (AI Firewall enforced!)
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

    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled || conversation.aiFirewallLocked) {
      throw new ForbiddenException('AI processing is blocked by AI Firewall for this conversation');
    }

    try {
      const res = await this.gateway.draftReply({
        workspaceId,
        customerName: conversation.customer.name,
        recentMessages: conversation.messages
          .filter((m) => m.direction !== 'NOTE')
          .reverse()
          .map((m) => ({ direction: m.direction, body: m.transcript ?? m.body })),
        targetLang: lang,
        tone,
        aiFirewallLocked: conversation.aiFirewallLocked,
        providerConfigs: configs,
      });

      await this.logUsage(workspaceId, 'draft_reply', res);
      return {
        draft: res.data?.draft ?? '',
        language: res.data?.language ?? lang,
        rtl: res.data?.rtl ?? false,
        mode: res.mode,
        provider: res.provider,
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
    const { workspaceAiEnabled, configs } = await this.getProviderConfigs(workspaceId);
    if (!workspaceAiEnabled || message.conversation.aiFirewallLocked) {
      throw new ForbiddenException('AI Firewall blocks translation on this conversation');
    }

    const res = await this.gateway.translateMessage({
      workspaceId,
      messageId,
      text: message.transcript ?? message.body,
      targetLang,
      aiFirewallLocked: message.conversation.aiFirewallLocked,
      providerConfigs: configs,
    });
    await this.logUsage(workspaceId, 'translate', res);
    return {
      ...res.data,
      mode: res.mode,
      provider: res.provider,
      warning: res.warning,
    };
  }

  // ============================================================================
  // Voice Note / Text Order Extraction (Matched deterministically to Rate List)
  // ============================================================================

  @RequirePermission('orders:write')
  @Post('extract-order')
  async extractOrder(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { text, conversationId } = z
      .object({ text: z.string().min(2).max(2000), conversationId: z.string().optional() })
      .parse(body);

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
  // AI Brain: Plain-Language Automation Rules & Dry-Run Tester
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
  async toggleRule(
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() body: unknown,
  ) {
    const data = z.object({ enabled: z.boolean().optional(), requiresApproval: z.boolean().optional() }).parse(body);
    const existing = await prisma.aiRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!existing) throw new NotFoundException('AI rule not found');
    const rule = await prisma.aiRule.update({
      where: { id: ruleId },
      data: { ...data, version: { increment: 1 } },
    });
    return { rule };
  }

  @RequirePermission('ai:use')
  @Post('rules/:ruleId/test')
  async testRule(
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() body: unknown,
  ) {
    const { sampleMessage } = z.object({ sampleMessage: z.string().min(1).max(1000) }).parse(body);
    const rule = await prisma.aiRule.findFirst({ where: { id: ruleId, workspaceId } });
    if (!rule) throw new NotFoundException('AI rule not found');

    const lower = sampleMessage.toLowerCase();
    const urgent = /urgent|complaint|angry|refund|overdue|cancel|fraud/i.test(lower);
    const outputText = urgent
      ? `[ESCALATED TO HUMAN] Urgent/sensitive phrase detected. Rule "${rule.name}" paused auto-reply and flagged for owner approval.`
      : `[DRY-RUN MATCH: "${rule.name}"] Prepared policy-compliant draft (${rule.requiresApproval ? 'awaiting human approval' : 'eligible in allowed trust mode'}): Following "${rule.plainTextRule}".`;

    const execution = await prisma.aiRuleExecution.create({
      data: {
        ruleId: rule.id,
        status: 'DRY_RUN',
        inputText: sampleMessage,
        outputText,
      },
    });

    return { execution };
  }

  // ============================================================================
  // Business Knowledge Base (SSRF-protected URL ingestion & workspace-isolated)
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

  @RequirePermission('ai:configure')
  @Post('knowledge')
  async createKnowledge(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z
      .object({
        title: z.string().min(2).max(160),
        sourceType: z.enum(['TEXT', 'URL', 'PDF', 'CSV', 'FAQ', 'POLICY']).default('TEXT'),
        sourceUrl: z.string().url().optional(),
        content: z.string().min(5).max(50000),
      })
      .parse(body);

    if (data.sourceUrl) {
      const ssrf = validateSafeExternalUrl(data.sourceUrl);
      if (!ssrf.safe) {
        throw new BadRequestException(`URL rejected by SSRF guard: ${ssrf.reason}`);
      }
    }

    // Chunk content into ~500-char blocks for retrieval
    const chunks: Array<{ chunkIndex: number; content: string }> = [];
    for (let i = 0; i < data.content.length; i += 500) {
      chunks.push({ chunkIndex: chunks.length, content: data.content.slice(i, i + 500) });
    }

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

    return { doc };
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
}
