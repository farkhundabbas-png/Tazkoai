import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { prisma } from '@tazko/database';
import { encryptSecret, generateSecureToken, hashToken } from '@tazko/security';
import { z } from 'zod';
import { AuthOnlyNoWorkspace, RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const CreateWorkspaceSchema = z.object({
  name: z.string().min(2).max(120),
  businessCategory: z.enum(['RETAIL_SHOP', 'WHOLESALER', 'ONLINE_BRAND', 'AGENCY_SERVICES']),
  defaultLanguage: z.string().default('ur'),
  currency: z.string().default('PKR'),
  paymentAccountDetails: z.string().max(300).optional(),
});

const UpdateWorkspaceSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  mode: z.enum(['PRO', 'DUKAN']).optional(),
  businessCategory: z.enum(['RETAIL_SHOP', 'WHOLESALER', 'ONLINE_BRAND', 'AGENCY_SERVICES']).optional(),
  defaultLanguage: z.string().min(2).max(20).optional(),
  currency: z.string().min(2).max(8).optional(),
  aiTrustMode: z.enum(['COPILOT', 'AFTER_HOURS', 'SMART_AUTOPILOT']).optional(),
  aiEnabled: z.boolean().optional(),
  aiProvider: z.enum(['gemini', 'openai', 'anthropic', 'openai_compatible', 'local']).optional(),
  aiLightModel: z.string().min(2).max(100).optional(),
  aiHeavyModel: z.string().min(2).max(100).optional(),
  aiApiKey: z.string().min(4).max(300).optional(),
  aiDailyBudgetUsd: z.number().min(0).max(10000).optional(),
  aiMonthlyBudgetUsd: z.number().min(0).max(100000).optional(),
  paymentAccountDetails: z.string().max(300).optional(),
  onboardingCompleted: z.boolean().optional(),
});

function modulesForCategory(category: 'RETAIL_SHOP' | 'WHOLESALER' | 'ONLINE_BRAND' | 'AGENCY_SERVICES') {
  if (category === 'RETAIL_SHOP' || category === 'WHOLESALER') {
    return {
      mode: 'DUKAN' as const,
      modules: ['today', 'inbox', 'orders', 'khata', 'ratelist', 'riders', 'channels', 'reports'],
    };
  }
  return {
    mode: 'PRO' as const,
    modules: ['today', 'inbox', 'orders', 'khata', 'brain', 'channels', 'contacts', 'commitments', 'team', 'reports'],
  };
}

@ApiTags('Workspaces')
@Controller('api/v1/workspaces')
export class WorkspacesController {
  @AuthOnlyNoWorkspace()
  @Get()
  async listMyWorkspaces(@Req() req: AuthenticatedRequest) {
    const memberships = await prisma.workspaceMembership.findMany({
      where: { userId: req.auth!.userId },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            mode: true,
            businessCategory: true,
            defaultLanguage: true,
            currency: true,
            aiTrustMode: true,
            aiEnabled: true,
            subscriptionTier: true,
            isDemoSeeded: true,
            onboardingCompleted: true,
            enabledModules: true,
            paymentAccountDetails: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return { workspaces: memberships.map((m) => ({ ...m.workspace, role: m.role })) };
  }

  @AuthOnlyNoWorkspace()
  @Post()
  async createWorkspace(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const data = CreateWorkspaceSchema.parse(body);
    const preset = modulesForCategory(data.businessCategory);
    const slugBase = data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tazko';
    const slug = `${slugBase}-${Math.random().toString(36).slice(2, 7)}`;

    const workspace = await prisma.$transaction(async (tx) => {
      const ws = await tx.workspace.create({
        data: {
          name: data.name,
          slug,
          mode: preset.mode,
          businessCategory: data.businessCategory,
          defaultLanguage: data.defaultLanguage,
          currency: data.currency,
          paymentAccountDetails: data.paymentAccountDetails,
          enabledModules: preset.modules,
          onboardingCompleted: true,
          memberships: { create: { userId: req.auth!.userId, role: 'OWNER' } },
        },
      });

      // Provision first-party Website Live Chat widget automatically
      const widgetKey = `wk_${generateSecureToken(16)}`;
      await tx.channelConnection.create({
        data: {
          workspaceId: ws.id,
          provider: 'WEBCHAT',
          displayName: 'Website Live Chat Widget',
          accountLabel: `widget://${ws.slug}`,
          status: 'CONNECTED',
          encryptedCredentials: encryptSecret(JSON.stringify({ widgetKey }), ENC_KEY()),
        },
      });

      await tx.auditLog.create({
        data: {
          workspaceId: ws.id,
          userId: req.auth!.userId,
          action: 'workspace.created',
          resource: 'Workspace',
          resourceId: ws.id,
          details: { mode: ws.mode, businessCategory: ws.businessCategory },
        },
      });

      return ws;
    });

    return { workspace: { ...workspace, role: 'OWNER' } };
  }

  @RequirePermission('inbox:read')
  @Get(':workspaceId')
  async getWorkspace(@Param('workspaceId') workspaceId: string) {
    const workspace = await prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: {
        id: true,
        name: true,
        slug: true,
        mode: true,
        businessCategory: true,
        defaultLanguage: true,
        currency: true,
        aiTrustMode: true,
        aiEnabled: true,
        aiProvider: true,
        aiLightModel: true,
        aiHeavyModel: true,
        aiDailyBudgetUsd: true,
        aiMonthlyBudgetUsd: true,
        paymentAccountDetails: true,
        subscriptionTier: true,
        isDemoSeeded: true,
        onboardingCompleted: true,
        enabledModules: true,
        aiEncryptedApiKey: true,
      },
    });

    const { aiEncryptedApiKey, ...safeWorkspace } = workspace;
    return {
      workspace: {
        ...safeWorkspace,
        hasCustomAiApiKey: Boolean(aiEncryptedApiKey),
      },
    };
  }

  @RequirePermission('workspace:manage')
  @Patch(':workspaceId')
  async updateWorkspace(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = UpdateWorkspaceSchema.parse(body);

    const updated = await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.mode !== undefined ? { mode: data.mode } : {}),
        ...(data.businessCategory !== undefined ? { businessCategory: data.businessCategory } : {}),
        ...(data.defaultLanguage !== undefined ? { defaultLanguage: data.defaultLanguage } : {}),
        ...(data.currency !== undefined ? { currency: data.currency } : {}),
        ...(data.aiTrustMode !== undefined ? { aiTrustMode: data.aiTrustMode } : {}),
        ...(data.aiEnabled !== undefined ? { aiEnabled: data.aiEnabled } : {}),
        ...(data.aiProvider !== undefined ? { aiProvider: data.aiProvider } : {}),
        ...(data.aiLightModel !== undefined ? { aiLightModel: data.aiLightModel } : {}),
        ...(data.aiHeavyModel !== undefined ? { aiHeavyModel: data.aiHeavyModel } : {}),
        ...(data.aiApiKey ? { aiEncryptedApiKey: encryptSecret(data.aiApiKey, ENC_KEY()) } : {}),
        ...(data.aiDailyBudgetUsd !== undefined ? { aiDailyBudgetUsd: data.aiDailyBudgetUsd } : {}),
        ...(data.aiMonthlyBudgetUsd !== undefined ? { aiMonthlyBudgetUsd: data.aiMonthlyBudgetUsd } : {}),
        ...(data.paymentAccountDetails !== undefined ? { paymentAccountDetails: data.paymentAccountDetails } : {}),
        ...(data.onboardingCompleted !== undefined ? { onboardingCompleted: data.onboardingCompleted } : {}),
      },
      select: {
        id: true,
        name: true,
        slug: true,
        mode: true,
        businessCategory: true,
        defaultLanguage: true,
        currency: true,
        aiTrustMode: true,
        aiEnabled: true,
        aiProvider: true,
        aiLightModel: true,
        aiHeavyModel: true,
        aiDailyBudgetUsd: true,
        aiMonthlyBudgetUsd: true,
        paymentAccountDetails: true,
        subscriptionTier: true,
        enabledModules: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'workspace.updated',
        resource: 'Workspace',
        resourceId: workspaceId,
        details: { changedFields: Object.keys(data).filter((k) => k !== 'aiApiKey') },
      },
    });

    return { workspace: updated };
  }

  @RequirePermission('inbox:read')
  @Get(':workspaceId/team')
  async getTeam(@Param('workspaceId') workspaceId: string) {
    const members = await prisma.workspaceMembership.findMany({
      where: { workspaceId },
      include: {
        user: { select: { id: true, name: true, email: true, avatarInitials: true, phone: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const invitations = await prisma.workspaceInvitation.findMany({
      where: { workspaceId, acceptedAt: null },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    });
    return {
      members: members.map((m) => ({
        membershipId: m.id,
        role: m.role,
        ...m.user,
      })),
      invitations,
    };
  }

  @RequirePermission('team:manage')
  @Post(':workspaceId/invitations')
  async inviteMember(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        email: z.string().email().transform((s) => s.toLowerCase().trim()),
        role: z.enum(['ADMIN', 'MANAGER', 'AGENT', 'SHOPKEEPER', 'RIDER', 'VIEWER']),
      })
      .parse(body);

    const rawToken = generateSecureToken(24);
    const invitation = await prisma.workspaceInvitation.create({
      data: {
        workspaceId,
        email: data.email,
        role: data.role,
        tokenHash: hashToken(rawToken),
        invitedById: req.auth!.userId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'team.invited',
        resource: 'WorkspaceInvitation',
        resourceId: invitation.id,
        details: { email: data.email, role: data.role },
      },
    });

    return {
      invitation: { id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt },
      ...(process.env.NODE_ENV !== 'production' ? { devInviteToken: rawToken } : {}),
    };
  }

  @RequirePermission('inbox:read')
  @Get(':workspaceId/notifications')
  async listNotifications(@Param('workspaceId') workspaceId: string) {
    const notifications = await prisma.notification.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { notifications };
  }

  @RequirePermission('reports:read')
  @Get(':workspaceId/reports/summary')
  async getReportsSummary(@Param('workspaceId') workspaceId: string) {
    const [
      conversationsTotal,
      openConversations,
      messagesTotal,
      ordersCount,
      deliveredOrders,
      khataAgg,
      aiUsageAgg,
      commitmentsOverdue,
    ] = await Promise.all([
      prisma.conversation.count({ where: { workspaceId } }),
      prisma.conversation.count({ where: { workspaceId, status: 'OPEN' } }),
      prisma.message.count({ where: { workspaceId } }),
      prisma.order.count({ where: { workspaceId } }),
      prisma.order.aggregate({
        where: { workspaceId, status: 'DELIVERED' },
        _sum: { grandTotal: true, cashCollected: true, udhaarAdded: true },
        _count: true,
      }),
      prisma.customer.aggregate({
        where: { workspaceId },
        _sum: { khataBalance: true },
      }),
      prisma.aiUsageLog.aggregate({
        where: { workspaceId },
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _count: true,
      }),
      prisma.commitment.count({ where: { workspaceId, status: 'OVERDUE' } }),
    ]);

    return {
      summary: {
        conversationsTotal,
        openConversations,
        messagesTotal,
        ordersTotal: ordersCount,
        deliveredOrdersCount: deliveredOrders._count,
        deliveredRevenue: deliveredOrders._sum.grandTotal?.toString() ?? '0.00',
        cashCollectedTotal: deliveredOrders._sum.cashCollected?.toString() ?? '0.00',
        totalKhataReceivable: khataAgg._sum.khataBalance?.toString() ?? '0.00',
        commitmentsOverdue,
        aiCalls: aiUsageAgg._count,
        aiInputTokens: aiUsageAgg._sum.inputTokens ?? 0,
        aiOutputTokens: aiUsageAgg._sum.outputTokens ?? 0,
        aiEstimatedCostUsd: aiUsageAgg._sum.estimatedCostUsd?.toString() ?? '0.000000',
      },
    };
  }
}
