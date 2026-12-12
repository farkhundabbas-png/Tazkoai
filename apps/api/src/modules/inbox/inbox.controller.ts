import { BadRequestException, Body, Controller, Delete, Get, Inject, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getConnector, type ConnectorCredentials } from '@tazko/connectors';
import { prisma } from '@tazko/database';
import { decryptSecret } from '@tazko/security';
import { parseSlashCommand, type ChannelProvider } from '@tazko/shared';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { RealtimeService } from '../../common/realtime.gateway.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const SendMessageSchema = z.object({
  body: z.string().min(1).max(4000),
  direction: z.enum(['OUTBOUND', 'NOTE']).default('OUTBOUND'),
  contentType: z.enum(['TEXT', 'VOICE', 'IMAGE', 'DOCUMENT', 'RECEIPT']).default('TEXT'),
  mediaUrl: z.string().max(500).optional(),
  mediaMimeType: z.string().max(120).optional(),
  provider: z
    .enum(['WHATSAPP', 'TELEGRAM', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'GMAIL', 'OUTLOOK', 'SMS', 'LINKEDIN', 'X_DM'])
    .optional(),
  templateName: z.string().optional(),
});

const SlashExecuteSchema = z.object({
  input: z.string().min(1).max(4000),
  currentConversationId: z.string().optional(),
  dryRun: z.boolean().default(false),
});

const MultiSendSchema = z.object({
  approved: z.boolean(),
  items: z
    .array(
      z.object({
        conversationId: z.string(),
        provider: z.enum(['WHATSAPP', 'TELEGRAM', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'GMAIL', 'OUTLOOK', 'SMS', 'LINKEDIN', 'X_DM']),
        body: z.string().min(1).max(4000),
      }),
    )
    .min(1)
    .max(10),
});

@ApiTags('Unified Inbox & Contacts')
@Controller('api/v1/workspaces/:workspaceId')
export class InboxController {
  constructor(@Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  @RequirePermission('inbox:read')
  @Get('conversations')
  async listConversations(
    @Param('workspaceId') workspaceId: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('channel') channel?: string,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('agentId') agentId?: string,
  ) {
    const conversations = await prisma.conversation.findMany({
      where: {
        workspaceId,
        ...(status && status !== 'ALL' ? { status: status as 'OPEN' | 'PENDING' | 'RESOLVED' | 'SNOOZED' } : {}),
        ...(priority && priority !== 'ALL' ? { priority } : {}),
        ...(channel && channel !== 'ALL' ? { primaryChannel: channel as ChannelProvider } : {}),
        ...(unreadOnly === 'true' ? { unreadCount: { gt: 0 } } : {}),
        ...(agentId && agentId !== 'ALL' ? { assignedAgentId: agentId === 'UNASSIGNED' ? null : agentId } : {}),
        ...(search
          ? {
              OR: [
                { customer: { name: { contains: search, mode: 'insensitive' } } },
                { customer: { phone: { contains: search, mode: 'insensitive' } } },
                { lastMessagePreview: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        customer: { include: { identities: true } },
        assignedAgent: { select: { id: true, name: true, avatarInitials: true } },
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
    });

    return { conversations };
  }

  @RequirePermission('inbox:read')
  @Get('conversations/:conversationId')
  async getConversation(@Param('workspaceId') workspaceId: string, @Param('conversationId') conversationId: string) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, workspaceId },
      include: {
        customer: {
          include: {
            identities: true,
            orders: { orderBy: { createdAt: 'desc' }, take: 5, include: { items: true } },
            commitments: { orderBy: { createdAt: 'desc' }, take: 5 },
          },
        },
        assignedAgent: { select: { id: true, name: true, avatarInitials: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            senderUser: { select: { id: true, name: true, avatarInitials: true } },
          },
        },
      },
    });

    if (!conversation) throw new NotFoundException('Conversation not found in this workspace');

    if (conversation.unreadCount > 0) {
      await prisma.conversation.update({ where: { id: conversation.id }, data: { unreadCount: 0 } });
    }

    // Project durable canonical execution history (including SANDBOX_SIMULATED & FAILED actions)
    // alongside live messages so Unified Inbox always matches Voice & Action Queue!
    const rawExecutions = await prisma.communicationActionItem.findMany({
      where: {
        workspaceId,
        status: { in: ['SANDBOX_SIMULATED', 'SENT', 'FAILED', 'PENDING_REVIEW', 'APPROVED'] },
        OR: [
          { sourceConversationId: conversation.id },
          ...(conversation.customer?.phone ? [{ recipientAddress: conversation.customer.phone }] : []),
        ],
      },
      orderBy: [{ executedAt: 'desc' }, { updatedAt: 'desc' }],
      take: 20,
      select: {
        id: true,
        channel: true,
        recipientName: true,
        bodyPlain: true,
        status: true,
        deliveryStatus: true,
        version: true,
        errorMessage: true,
        executedAt: true,
        updatedAt: true,
      },
    });

    const executionHistory = rawExecutions.map((ex) => ({
      actionId: ex.id,
      channel: ex.channel,
      recipientName: ex.recipientName,
      status: ex.status,
      deliveryStatus: ex.deliveryStatus,
      executionMode:
        ex.status === 'SANDBOX_SIMULATED'
          ? 'SANDBOX_SIMULATED'
          : ex.status === 'SENT'
            ? 'LIVE'
            : ex.status === 'FAILED'
              ? 'FAILED'
              : 'DRAFT',
      externallyDelivered: ex.status === 'SENT',
      body: ex.bodyPlain,
      version: ex.version,
      errorMessage: ex.errorMessage,
      executedAt: (ex.executedAt ?? ex.updatedAt).toISOString(),
    }));

    return { conversation, executionHistory };
  }

  @RequirePermission('inbox:reply')
  @Post('conversations/:conversationId/messages')
  async sendMessage(
    @Param('workspaceId') workspaceId: string,
    @Param('conversationId') conversationId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = SendMessageSchema.parse(body);

    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, workspaceId },
      include: { customer: { include: { identities: true } } },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');

    // STRICT SECURITY INVARIANT: Internal notes NEVER leave the workspace!
    if (data.direction === 'NOTE') {
      const note = await prisma.message.create({
        data: {
          workspaceId,
          conversationId,
          provider: conversation.primaryChannel,
          direction: 'NOTE',
          contentType: data.contentType,
          body: data.body,
          mediaUrl: data.mediaUrl,
          mediaMimeType: data.mediaMimeType,
          deliveryStatus: 'DELIVERED',
          senderUserId: req.auth!.userId,
        },
      });
      this.realtime.emitToWorkspace(workspaceId, 'message:new', { conversationId, message: note });
      return { message: note, dispatchedExternally: false };
    }

    const provider = (data.provider ?? conversation.primaryChannel) as ChannelProvider;
    const connector = getConnector(provider);

    if (
      connector.capabilities.requiresTemplateAfterWindow &&
      conversation.metaWindowExpiresAt &&
      conversation.metaWindowExpiresAt < new Date() &&
      !data.templateName
    ) {
      throw new BadRequestException(
        `${connector.displayName} 24-hour free reply window has expired. Provide an approved templateName to send.`,
      );
    }

    const connection = await prisma.channelConnection.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });

    if (!connection || connection.status === 'NOT_CONFIGURED' || connection.status === 'DISCONNECTED') {
      throw new BadRequestException(`Channel ${provider} is not configured or connected for this workspace`);
    }

    const creds = this.readCreds(connection.encryptedCredentials);
    const identity = conversation.customer.identities.find((i) => i.provider === provider);
    const recipientExternalId = identity?.externalUserId ?? conversation.customer.phone ?? conversation.customer.id;

    const sendRes = await connector.sendMessage(
      {
        recipientExternalId,
        body: data.body,
        mediaUrl: data.mediaUrl,
        templateName: data.templateName,
      },
      creds,
    );

    const saved = await prisma.message.create({
      data: {
        workspaceId,
        conversationId,
        provider,
        direction: 'OUTBOUND',
        contentType: data.contentType,
        body: data.body,
        mediaUrl: data.mediaUrl,
        mediaMimeType: data.mediaMimeType,
        providerMessageId: sendRes.providerMessageId,
        deliveryStatus: sendRes.success ? 'SENT' : 'FAILED',
        senderUserId: req.auth!.userId,
        metadata: { dispatchMode: sendRes.mode, error: sendRes.error },
      },
    });

    await prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date(), lastMessagePreview: data.body.slice(0, 140) },
    });

    this.realtime.emitToWorkspace(workspaceId, 'message:new', { conversationId, message: saved });

    return {
      message: saved,
      dispatchedExternally: sendRes.success,
      dispatchMode: sendRes.mode,
      providerError: sendRes.error,
    };
  }

  @RequirePermission('inbox:reply')
  @Post('conversations/:conversationId/messages/:messageId/retry')
  async retryFailedMessage(
    @Param('workspaceId') workspaceId: string,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
  ) {
    const msg = await prisma.message.findFirst({
      where: { id: messageId, conversationId, workspaceId, direction: 'OUTBOUND' },
      include: { conversation: { include: { customer: { include: { identities: true } } } } },
    });
    if (!msg) throw new NotFoundException('Outbound message not found');
    if (msg.deliveryStatus !== 'FAILED') {
      throw new BadRequestException('Only FAILED outbound messages can be retried');
    }

    const provider = msg.provider as ChannelProvider;
    const connection = await prisma.channelConnection.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
    if (!connection) throw new BadRequestException(`Channel ${provider} is not configured`);

    const connector = getConnector(provider);
    const creds = this.readCreds(connection.encryptedCredentials);
    const identity = msg.conversation.customer.identities.find((i) => i.provider === provider);
    const sendRes = await connector.sendMessage(
      { recipientExternalId: identity?.externalUserId ?? msg.conversation.customer.phone ?? msg.conversation.customer.id, body: msg.body },
      creds,
    );

    const updated = await prisma.message.update({
      where: { id: msg.id },
      data: {
        deliveryStatus: sendRes.success ? 'SENT' : 'FAILED',
        providerMessageId: sendRes.providerMessageId ?? msg.providerMessageId,
        metadata: { dispatchMode: sendRes.mode, error: sendRes.error, retriedAt: new Date().toISOString() },
      },
    });
    return { message: updated, success: sendRes.success, error: sendRes.error };
  }

  @RequirePermission('inbox:reply')
  @Post('multi-send')
  async multiSend(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = MultiSendSchema.parse(body);
    if (!data.approved) {
      throw new BadRequestException('Human approval (approved: true) is required before multi-channel send');
    }

    const results = [];
    for (const item of data.items) {
      const res = await this.sendMessage(workspaceId, item.conversationId, req, {
        body: item.body,
        direction: 'OUTBOUND',
        provider: item.provider,
      });
      results.push({ conversationId: item.conversationId, provider: item.provider, ...res });
    }
    return { ok: true, sentCount: results.length, results };
  }

  @RequirePermission('inbox:reply')
  @Post('slash-command')
  async executeSlashCommand(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { input, currentConversationId, dryRun } = SlashExecuteSchema.parse(body);

    const customers = await prisma.customer.findMany({
      where: { workspaceId },
      include: { identities: true, conversations: { take: 1, orderBy: { lastMessageAt: 'desc' } } },
    });

    const parsed = parseSlashCommand(
      input,
      customers.map((c) => c.name),
    );

    if (parsed.kind === 'note') {
      if (!currentConversationId) {
        throw new BadRequestException('Select a conversation before posting an internal /note');
      }
      if (dryRun) {
        return { parsed, preview: { target: 'Internal Team Note (never sent externally)', body: parsed.body } };
      }
      return this.sendMessage(workspaceId, currentConversationId, req, { body: parsed.body, direction: 'NOTE' });
    }

    if (parsed.kind === 'multi') {
      return {
        parsed,
        requiresHumanApproval: true,
        preview: {
          mode: 'multi_channel_draft',
          instruction: parsed.body,
          suggestedTargets: customers
            .filter((c) => c.conversations[0])
            .slice(0, 2)
            .map((c) => ({
              conversationId: c.conversations[0]!.id,
              customerName: c.name,
              provider: c.conversations[0]!.primaryChannel,
              body: parsed.body,
            })),
        },
      };
    }

    if (parsed.kind === 'channel' && parsed.channel) {
      let targetCustomer;
      if (parsed.targetQuery) {
        const q = parsed.targetQuery.toLowerCase();
        const exact = customers.find((c) => c.name.toLowerCase() === q);
        if (exact) {
          targetCustomer = exact;
        } else {
          const matches = customers.filter((c) => c.name.toLowerCase().includes(q));
          if (matches.length > 1) {
            throw new BadRequestException(
              `Ambiguous recipient "${parsed.targetQuery}" matched ${matches.length} contacts (${matches.map((m) => m.name).join(', ')}). Specify the full name to prevent sending to the wrong customer.`,
            );
          }
          targetCustomer = matches[0];
        }
      }

      let targetConversationId = targetCustomer?.conversations[0]?.id ?? currentConversationId;
      if (!targetCustomer && targetConversationId) {
        const conv = await prisma.conversation.findFirst({
          where: { id: targetConversationId, workspaceId },
          include: { customer: true },
        });
        if (conv) {
          targetCustomer = customers.find((c) => c.id === conv.customerId);
        }
      }

      if (!targetCustomer || !targetConversationId) {
        throw new BadRequestException(`Could not resolve target customer for "${parsed.targetQuery ?? ''}"`);
      }

      const preview = {
        channel: parsed.channel,
        customerId: targetCustomer.id,
        customerName: targetCustomer.name,
        conversationId: targetConversationId,
        body: parsed.body,
      };

      if (dryRun) {
        return { parsed, preview };
      }

      const result = await this.sendMessage(workspaceId, targetConversationId, req, {
        body: parsed.body,
        direction: 'OUTBOUND',
        provider: parsed.channel,
      });

      return { parsed, preview, result };
    }

    return { parsed, preview: null };
  }

  // Hardened RBAC: requires inbox:reply (VIEWERs cannot mutate conversations!)
  @RequirePermission('inbox:reply')
  @Patch('conversations/:conversationId')
  async updateConversation(
    @Param('workspaceId') workspaceId: string,
    @Param('conversationId') conversationId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        status: z.enum(['OPEN', 'PENDING', 'RESOLVED', 'SNOOZED']).optional(),
        priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
        assignedAgentId: z.string().nullable().optional(),
        aiFirewallLocked: z.boolean().optional(),
        labels: z.array(z.string().max(40)).max(20).optional(),
      })
      .parse(body);

    const existing = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!existing) throw new NotFoundException('Conversation not found');

    const updated = await prisma.conversation.update({ where: { id: conversationId }, data });

    if (data.assignedAgentId && data.assignedAgentId !== existing.assignedAgentId) {
      await prisma.notification.create({
        data: {
          workspaceId,
          userId: data.assignedAgentId,
          title: 'Conversation assigned to you',
          body: existing.lastMessagePreview ?? 'New conversation assignment',
          severity: 'INFO',
          linkUrl: `/inbox?conversationId=${conversationId}`,
        },
      });
    }

    if (data.aiFirewallLocked !== undefined) {
      await prisma.auditLog.create({
        data: {
          workspaceId,
          userId: req.auth!.userId,
          action: data.aiFirewallLocked ? 'ai_firewall.locked' : 'ai_firewall.unlocked',
          resource: 'Conversation',
          resourceId: conversationId,
        },
      });
    }

    return { conversation: updated };
  }

  @RequirePermission('inbox:read')
  @Get('customers')
  async listCustomers(@Param('workspaceId') workspaceId: string, @Query('search') search?: string) {
    const customers = await prisma.customer.findMany({
      where: {
        workspaceId,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { phone: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { identities: true, _count: { select: { orders: true, conversations: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    return { customers };
  }

  @RequirePermission('inbox:reply')
  @Post('customers')
  async createCustomer(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z
      .object({
        name: z.string().min(1).max(120),
        phone: z.string().max(32).optional(),
        email: z.string().email().optional(),
        savedAddress: z.string().max(400).optional(),
        creditLimit: z.number().min(0).default(0),
        preferredLang: z.string().default('ur'),
      })
      .parse(body);

    const customer = await prisma.customer.create({
      data: {
        workspaceId,
        name: data.name,
        phone: data.phone,
        email: data.email,
        savedAddress: data.savedAddress,
        creditLimit: data.creditLimit,
        preferredLang: data.preferredLang,
        isProvisional: false,
      },
    });
    return { customer };
  }

  @RequirePermission('inbox:reply')
  @Patch('customers/:customerId')
  async updateCustomer(
    @Param('workspaceId') workspaceId: string,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        name: z.string().min(1).max(120).optional(),
        phone: z.string().max(32).optional(),
        email: z.string().email().optional(),
        savedAddress: z.string().max(400).optional(),
        isProvisional: z.boolean().optional(),
        creditLimit: z.number().min(0).optional(),
        preferredLang: z.string().optional(),
        wasooliOptOut: z.boolean().optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(body);

    const existing = await prisma.customer.findFirst({ where: { id: customerId, workspaceId } });
    if (!existing) throw new NotFoundException('Customer not found');

    const updated = await prisma.customer.update({ where: { id: customerId }, data });
    return { customer: updated };
  }

  @RequirePermission('inbox:assign')
  @Post('customers/merge')
  async mergeCustomers(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { sourceCustomerId, targetCustomerId } = z
      .object({ sourceCustomerId: z.string(), targetCustomerId: z.string() })
      .parse(body);
    if (sourceCustomerId === targetCustomerId) {
      throw new BadRequestException('Cannot merge a customer into itself');
    }

    const [source, target] = await Promise.all([
      prisma.customer.findFirst({ where: { id: sourceCustomerId, workspaceId }, include: { identities: true } }),
      prisma.customer.findFirst({ where: { id: targetCustomerId, workspaceId } }),
    ]);
    if (!source || !target) throw new NotFoundException('Source or target customer not found in workspace');

    const audit = await prisma.$transaction(async (tx) => {
      const rec = await tx.mergeAudit.create({
        data: {
          workspaceId,
          sourceCustomerId,
          targetCustomerId,
          actorUserId: req.auth!.userId,
          action: 'MERGE',
          snapshotJson: { sourceName: source.name, sourcePhone: source.phone, identities: source.identities },
        },
      });
      await tx.customerIdentity.updateMany({ where: { customerId: sourceCustomerId }, data: { customerId: targetCustomerId } });
      await tx.conversation.updateMany({ where: { customerId: sourceCustomerId }, data: { customerId: targetCustomerId } });
      await tx.order.updateMany({ where: { customerId: sourceCustomerId }, data: { customerId: targetCustomerId } });
      await tx.khataTransaction.updateMany({ where: { customerId: sourceCustomerId }, data: { customerId: targetCustomerId } });
      await tx.commitment.updateMany({ where: { customerId: sourceCustomerId }, data: { customerId: targetCustomerId } });
      await tx.customer.delete({ where: { id: sourceCustomerId } });
      return rec;
    });

    return { ok: true, mergedInto: targetCustomerId, mergeAuditId: audit.id };
  }

  @RequirePermission('inbox:read')
  @Get('saved-replies')
  async listSavedReplies(@Param('workspaceId') workspaceId: string) {
    const replies = await prisma.savedReply.findMany({ where: { workspaceId }, orderBy: { shortcut: 'asc' } });
    return { savedReplies: replies };
  }

  @RequirePermission('inbox:reply')
  @Post('saved-replies')
  async createSavedReply(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z
      .object({ shortcut: z.string().min(1).max(40), title: z.string().min(1).max(120), body: z.string().min(1).max(2000), language: z.string().default('ur') })
      .parse(body);
    const savedReply = await prisma.savedReply.create({ data: { workspaceId, ...data } });
    return { savedReply };
  }

  @RequirePermission('inbox:reply')
  @Delete('saved-replies/:replyId')
  async deleteSavedReply(@Param('workspaceId') workspaceId: string, @Param('replyId') replyId: string) {
    await prisma.savedReply.deleteMany({ where: { id: replyId, workspaceId } });
    return { ok: true };
  }

  private readCreds(encrypted: string | null | undefined): ConnectorCredentials {
    if (!encrypted) return {};
    try {
      return JSON.parse(decryptSecret(encrypted, ENC_KEY())) as ConnectorCredentials;
    } catch {
      return {};
    }
  }
}
