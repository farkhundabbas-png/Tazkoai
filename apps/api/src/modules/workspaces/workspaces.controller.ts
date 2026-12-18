import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AI_CAPABILITY_NAMES, validateAiEndpointUrl, type AiProviderName } from '@tazko/ai';
import { prisma } from '@tazko/database';
import { decryptSecret, encryptSecret, generateSecureToken, hashToken } from '@tazko/security';
import { getPlanEntitlements, ManualPilotBillingAdapter } from '@tazko/shared';
import { z } from 'zod';
import { AuthOnlyNoWorkspace, RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const CreateWorkspaceSchema = z.object({
  name: z.string().min(2).max(120),
  mode: z.enum(['PRO', 'DUKAN', 'PERSONAL_MAIL']).optional(),
  businessCategory: z.enum(['RETAIL_SHOP', 'WHOLESALER', 'ONLINE_BRAND', 'AGENCY_SERVICES', 'PERSONAL', 'PERSONAL_EXECUTIVE']),
  defaultLanguage: z.string().default('ur'),
  timezone: z.string().min(2).max(64).optional(),
  currency: z.string().default('PKR'),
  paymentAccountDetails: z.string().max(300).optional(),
});

const UpdateWorkspaceSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  mode: z.enum(['PRO', 'DUKAN', 'PERSONAL_MAIL']).optional(),
  businessCategory: z.enum(['RETAIL_SHOP', 'WHOLESALER', 'ONLINE_BRAND', 'AGENCY_SERVICES', 'PERSONAL', 'PERSONAL_EXECUTIVE']).optional(),
  defaultLanguage: z.string().min(2).max(20).optional(),
  timezone: z.string().min(2).max(64).optional(),
  currency: z.string().min(2).max(8).optional(),
  aiTrustMode: z.enum(['COPILOT', 'AFTER_HOURS', 'SMART_AUTOPILOT']).optional(),
  aiEnabled: z.boolean().optional(),
  aiProvider: z.enum(['gemini', 'openai', 'anthropic', 'azure_openai', 'openai_compatible', 'local']).optional(),
  aiBaseUrl: z.string().max(300).nullable().optional(),
  aiLightModel: z.string().min(2).max(120).optional(),
  aiHeavyModel: z.string().min(2).max(120).optional(),
  aiStructuredModel: z.string().max(120).nullable().optional(),
  aiTranslationModel: z.string().max(120).nullable().optional(),
  aiVisionModel: z.string().max(120).nullable().optional(),
  aiAudioModel: z.string().max(120).nullable().optional(),
  aiEmbeddingModel: z.string().max(120).nullable().optional(),
  aiEmbeddingDims: z.number().int().min(64).max(3072).optional(),
  aiFallbackPolicy: z.enum(['MANUAL', 'APPROVED_LIST', 'SAME_PROVIDER_BUDGET', 'CROSS_PROVIDER_EXPLICIT']).optional(),
  aiApprovedFallbackModels: z.array(z.string().min(2).max(120)).max(20).optional(),
  aiApiKey: z.string().min(4).max(300).optional(),
  removeAiApiKey: z.boolean().optional(),
  aiDailyBudgetUsd: z.number().min(0).max(10000).optional(),
  aiMonthlyBudgetUsd: z.number().min(0).max(100000).optional(),
  paymentAccountDetails: z.string().max(300).optional(),
  onboardingCompleted: z.boolean().optional(),
});

function modulesForCategory(
  category: 'RETAIL_SHOP' | 'WHOLESALER' | 'ONLINE_BRAND' | 'AGENCY_SERVICES' | 'PERSONAL' | 'PERSONAL_EXECUTIVE',
  explicitMode?: 'PRO' | 'DUKAN' | 'PERSONAL_MAIL',
) {
  if (explicitMode === 'PERSONAL_MAIL' || category === 'PERSONAL' || category === 'PERSONAL_EXECUTIVE') {
    return {
      mode: 'PERSONAL_MAIL' as const,
      isPersonalPrivate: true,
      modules: ['mail_talk', 'mail_inbox', 'mail_calendar', 'mail_dna'],
    };
  }
  if (explicitMode === 'DUKAN' || category === 'RETAIL_SHOP' || category === 'WHOLESALER') {
    return {
      mode: 'DUKAN' as const,
      isPersonalPrivate: false,
      modules: ['today', 'inbox', 'orders', 'khata', 'ratelist', 'riders', 'channels', 'reports'],
    };
  }
  return {
    mode: 'PRO' as const,
    isPersonalPrivate: false,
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
            isPersonalPrivate: true,
            ownerUserId: true,
            timezone: true,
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
    const preset = modulesForCategory(data.businessCategory, data.mode);
    const slugBase = data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tazko';
    const slug = `${slugBase}-${Math.random().toString(36).slice(2, 7)}`;

    let validatedTz = 'Asia/Karachi';
    if (data.timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: data.timezone }).format(new Date());
        validatedTz = data.timezone;
      } catch {
        throw new BadRequestException(`Invalid IANA timezone: ${data.timezone}`);
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      // Idempotency & concurrency guard for private Personal Mail workspaces:
      // Acquire a transaction-scoped advisory lock per user so concurrent clicks never create duplicates!
      if (preset.isPersonalPrivate) {
        const lockKey = `personal_ws:${req.auth!.userId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

        const existingPrivate = await tx.workspace.findFirst({
          where: { isPersonalPrivate: true, ownerUserId: req.auth!.userId },
          orderBy: { createdAt: 'asc' },
        });
        if (existingPrivate) {
          await tx.workspaceMembership.upsert({
            where: { workspaceId_userId: { workspaceId: existingPrivate.id, userId: req.auth!.userId } },
            create: { workspaceId: existingPrivate.id, userId: req.auth!.userId, role: 'OWNER' },
            update: {},
          });
          return { ws: existingPrivate, reused: true };
        }
      }

      const ws = await tx.workspace.create({
        data: {
          name: data.name,
          slug,
          mode: preset.mode,
          businessCategory: data.businessCategory,
          isPersonalPrivate: preset.isPersonalPrivate,
          ownerUserId: preset.isPersonalPrivate ? req.auth!.userId : null,
          defaultLanguage: data.defaultLanguage,
          timezone: validatedTz,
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
          details: { mode: ws.mode, businessCategory: ws.businessCategory, isPersonalPrivate: ws.isPersonalPrivate },
        },
      });

      return { ws, reused: false };
    });

    return {
      workspace: { ...result.ws, role: 'OWNER' },
      reused: result.reused,
      message: result.reused
        ? 'Opened your existing private Personal Mail workspace.'
        : 'Private Personal Mail workspace created.',
    };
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
        isPersonalPrivate: true,
        ownerUserId: true,
        timezone: true,
        defaultLanguage: true,
        currency: true,
        aiTrustMode: true,
        aiEnabled: true,
        aiProvider: true,
        aiBaseUrl: true,
        aiLightModel: true,
        aiHeavyModel: true,
        aiStructuredModel: true,
        aiTranslationModel: true,
        aiVisionModel: true,
        aiAudioModel: true,
        aiEmbeddingModel: true,
        aiEmbeddingDims: true,
        aiFallbackPolicy: true,
        aiApprovedFallbackModels: true,
        aiConfigVersion: true,
        aiCredentialFingerprint: true,
        aiLastValidatedAt: true,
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
    let fingerprint = safeWorkspace.aiCredentialFingerprint;
    if (aiEncryptedApiKey && !fingerprint) {
      try {
        const decrypted = decryptSecret(aiEncryptedApiKey, ENC_KEY());
        fingerprint = hashToken(decrypted).slice(0, 12);
        await prisma.workspace.update({ where: { id: workspaceId }, data: { aiCredentialFingerprint: fingerprint } });
      } catch {
        fingerprint = 'configured';
      }
    }

    return {
      workspace: {
        ...safeWorkspace,
        aiCredentialFingerprint: fingerprint,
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
    const existing = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });

    const nextProvider = (data.aiProvider ?? existing.aiProvider) as AiProviderName;
    const nextBaseUrl = data.aiBaseUrl !== undefined ? (data.aiBaseUrl?.trim() || null) : existing.aiBaseUrl;
    const urlCheck = validateAiEndpointUrl(nextProvider, nextBaseUrl);
    if (!urlCheck.ok) {
      throw new BadRequestException(urlCheck.error ?? 'Invalid AI base URL');
    }

    const aiConfigChanged =
      (data.aiProvider !== undefined && data.aiProvider !== existing.aiProvider) ||
      (data.aiBaseUrl !== undefined && nextBaseUrl !== existing.aiBaseUrl) ||
      (data.aiLightModel !== undefined && data.aiLightModel !== existing.aiLightModel) ||
      (data.aiHeavyModel !== undefined && data.aiHeavyModel !== existing.aiHeavyModel) ||
      (data.aiStructuredModel !== undefined && (data.aiStructuredModel || null) !== existing.aiStructuredModel) ||
      (data.aiTranslationModel !== undefined && (data.aiTranslationModel || null) !== existing.aiTranslationModel) ||
      (data.aiVisionModel !== undefined && (data.aiVisionModel || null) !== existing.aiVisionModel) ||
      (data.aiAudioModel !== undefined && (data.aiAudioModel || null) !== existing.aiAudioModel) ||
      (data.aiEmbeddingModel !== undefined && (data.aiEmbeddingModel || null) !== existing.aiEmbeddingModel) ||
      (data.aiEmbeddingDims !== undefined && data.aiEmbeddingDims !== existing.aiEmbeddingDims) ||
      Boolean(data.aiApiKey) ||
      Boolean(data.removeAiApiKey);

    const embeddingChanged =
      (data.aiProvider !== undefined && data.aiProvider !== existing.aiProvider) ||
      (data.aiEmbeddingModel !== undefined && (data.aiEmbeddingModel || null) !== existing.aiEmbeddingModel) ||
      (data.aiEmbeddingDims !== undefined && data.aiEmbeddingDims !== existing.aiEmbeddingDims);

    const credentialPatch: Record<string, unknown> = {};
    if (data.removeAiApiKey) {
      credentialPatch.aiEncryptedApiKey = null;
      credentialPatch.aiCredentialFingerprint = null;
      credentialPatch.aiLastValidatedAt = null;
    } else if (data.aiApiKey) {
      credentialPatch.aiEncryptedApiKey = encryptSecret(data.aiApiKey, ENC_KEY());
      credentialPatch.aiCredentialFingerprint = hashToken(data.aiApiKey).slice(0, 12);
    }

    if (data.timezone !== undefined) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: data.timezone }).format(new Date());
      } catch {
        throw new BadRequestException(`Invalid IANA timezone: ${data.timezone}`);
      }
    }

    const updated = await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.mode !== undefined ? { mode: data.mode } : {}),
        ...(data.businessCategory !== undefined ? { businessCategory: data.businessCategory } : {}),
        ...(data.defaultLanguage !== undefined ? { defaultLanguage: data.defaultLanguage } : {}),
        ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
        ...(data.currency !== undefined ? { currency: data.currency } : {}),
        ...(data.aiTrustMode !== undefined ? { aiTrustMode: data.aiTrustMode } : {}),
        ...(data.aiEnabled !== undefined ? { aiEnabled: data.aiEnabled } : {}),
        ...(data.aiProvider !== undefined ? { aiProvider: data.aiProvider } : {}),
        ...(data.aiBaseUrl !== undefined ? { aiBaseUrl: nextBaseUrl } : {}),
        ...(data.aiLightModel !== undefined ? { aiLightModel: data.aiLightModel } : {}),
        ...(data.aiHeavyModel !== undefined ? { aiHeavyModel: data.aiHeavyModel } : {}),
        ...(data.aiStructuredModel !== undefined ? { aiStructuredModel: data.aiStructuredModel?.trim() || null } : {}),
        ...(data.aiTranslationModel !== undefined ? { aiTranslationModel: data.aiTranslationModel?.trim() || null } : {}),
        ...(data.aiVisionModel !== undefined ? { aiVisionModel: data.aiVisionModel?.trim() || null } : {}),
        ...(data.aiAudioModel !== undefined ? { aiAudioModel: data.aiAudioModel?.trim() || null } : {}),
        ...(data.aiEmbeddingModel !== undefined ? { aiEmbeddingModel: data.aiEmbeddingModel?.trim() || null } : {}),
        ...(data.aiEmbeddingDims !== undefined ? { aiEmbeddingDims: data.aiEmbeddingDims } : {}),
        ...(data.aiFallbackPolicy !== undefined ? { aiFallbackPolicy: data.aiFallbackPolicy } : {}),
        ...(data.aiApprovedFallbackModels !== undefined ? { aiApprovedFallbackModels: data.aiApprovedFallbackModels } : {}),
        ...(aiConfigChanged ? { aiConfigVersion: { increment: 1 } } : {}),
        ...credentialPatch,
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
        isPersonalPrivate: true,
        ownerUserId: true,
        timezone: true,
        defaultLanguage: true,
        currency: true,
        aiTrustMode: true,
        aiEnabled: true,
        aiProvider: true,
        aiBaseUrl: true,
        aiLightModel: true,
        aiHeavyModel: true,
        aiStructuredModel: true,
        aiTranslationModel: true,
        aiVisionModel: true,
        aiAudioModel: true,
        aiEmbeddingModel: true,
        aiEmbeddingDims: true,
        aiFallbackPolicy: true,
        aiApprovedFallbackModels: true,
        aiConfigVersion: true,
        aiCredentialFingerprint: true,
        aiLastValidatedAt: true,
        aiDailyBudgetUsd: true,
        aiMonthlyBudgetUsd: true,
        paymentAccountDetails: true,
        subscriptionTier: true,
        enabledModules: true,
        aiEncryptedApiKey: true,
      },
    });

    // Invalidate affected persisted capability test results whenever credentials or models change
    if (aiConfigChanged) {
      const affectedCaps = new Set<string>();
      if (data.aiProvider !== undefined || data.aiBaseUrl !== undefined || data.aiApiKey || data.removeAiApiKey) {
        AI_CAPABILITY_NAMES.forEach((c) => affectedCaps.add(c));
      } else {
        if (data.aiLightModel !== undefined) {
          affectedCaps.add('text');
          if (!updated.aiStructuredModel) affectedCaps.add('structuredJson');
          if (!updated.aiTranslationModel) affectedCaps.add('translation');
        }
        if (data.aiHeavyModel !== undefined) {
          if (!updated.aiVisionModel) affectedCaps.add('vision');
          if (!updated.aiAudioModel) affectedCaps.add('audio');
        }
        if (data.aiStructuredModel !== undefined) affectedCaps.add('structuredJson');
        if (data.aiTranslationModel !== undefined) affectedCaps.add('translation');
        if (data.aiVisionModel !== undefined) affectedCaps.add('vision');
        if (data.aiAudioModel !== undefined) affectedCaps.add('audio');
        if (data.aiEmbeddingModel !== undefined || data.aiEmbeddingDims !== undefined) affectedCaps.add('embeddings');
      }

      if (affectedCaps.size > 0) {
        const nextStatus = data.removeAiApiKey ? 'NOT_CONFIGURED' : 'STALE';
        await prisma.aiCapabilityHealth.updateMany({
          where: { workspaceId, capability: { in: Array.from(affectedCaps) } },
          data: {
            status: nextStatus,
            detail: data.removeAiApiKey
              ? 'API key removed — configure a key to verify live connectivity'
              : 'Configuration changed — re-run capability verification',
          },
        });
      }
    }

    // Preserve all existing KB documents and mark them for controlled reindexing if embedding model/dims changed
    if (embeddingChanged) {
      await prisma.knowledgeDoc.updateMany({
        where: {
          workspaceId,
          OR: [
            { embeddingModel: { not: updated.aiEmbeddingModel } },
            { embeddingDims: { not: updated.aiEmbeddingDims } },
            { embeddingProvider: { not: updated.aiProvider } },
          ],
        },
        data: { indexingStatus: 'REINDEX_REQUIRED' },
      });
    }

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'workspace.updated',
        resource: 'Workspace',
        resourceId: workspaceId,
        details: {
          changedFields: Object.keys(data).filter((k) => k !== 'aiApiKey'),
          aiConfigChanged,
          embeddingChanged,
        },
      },
    });

    const { aiEncryptedApiKey, ...safeUpdated } = updated;
    return {
      workspace: {
        ...safeUpdated,
        hasCustomAiApiKey: Boolean(aiEncryptedApiKey),
      },
      aiConfigChanged,
      embeddingReindexRequired: embeddingChanged,
    };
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

    const [ws, memberCount] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.workspaceMembership.count({ where: { workspaceId } }),
    ]);
    const limits = getPlanEntitlements(ws.subscriptionTier);
    if (memberCount >= limits.maxUsers) {
      throw new ForbiddenException(
        `Plan limit reached (${limits.displayName}: max ${limits.maxUsers} users). Upgrade plan via Platform Admin.`,
      );
    }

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
  async listNotifications(
    @Param('workspaceId') workspaceId: string,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('severity') severity?: string,
  ) {
    const notifications = await prisma.notification.findMany({
      where: {
        workspaceId,
        ...(unreadOnly === 'true' ? { readAt: null } : {}),
        ...(severity && severity !== 'ALL' ? { severity } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const unreadCount = await prisma.notification.count({ where: { workspaceId, readAt: null } });
    return { notifications, unreadCount };
  }

  @RequirePermission('inbox:read')
  @Patch(':workspaceId/notifications/:notificationId/read')
  async markNotificationRead(
    @Param('workspaceId') workspaceId: string,
    @Param('notificationId') notificationId: string,
  ) {
    await prisma.notification.updateMany({
      where: { id: notificationId, workspaceId },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }

  @RequirePermission('inbox:read')
  @Post(':workspaceId/notifications/read-all')
  async markAllNotificationsRead(@Param('workspaceId') workspaceId: string) {
    await prisma.notification.updateMany({
      where: { workspaceId, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }

  @RequirePermission('inbox:read')
  @Get(':workspaceId/entitlements')
  async getEntitlements(@Param('workspaceId') workspaceId: string) {
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const [ws, users, channels, aiRules, knowledgeDocs, monthlyOrders, aiSpend] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.workspaceMembership.count({ where: { workspaceId } }),
      prisma.channelConnection.count({ where: { workspaceId, status: { in: ['CONNECTED', 'SANDBOX_MODE'] } } }),
      prisma.aiRule.count({ where: { workspaceId } }),
      prisma.knowledgeDoc.count({ where: { workspaceId } }),
      prisma.order.count({ where: { workspaceId, createdAt: { gte: startOfMonth } } }),
      prisma.aiUsageLog.aggregate({ where: { workspaceId, createdAt: { gte: startOfMonth } }, _sum: { estimatedCostUsd: true } }),
    ]);

    const limits = getPlanEntitlements(ws.subscriptionTier);
    const billing = new ManualPilotBillingAdapter();
    return {
      plan: limits,
      usage: {
        users,
        channels,
        aiRules,
        knowledgeDocs,
        monthlyOrders,
        monthlyAiSpendUsd: aiSpend._sum.estimatedCostUsd?.toString() ?? '0.000000',
      },
      billingProvider: { name: billing.providerName, configured: billing.configured },
    };
  }

  /**
   * 10-Step Pilot Setup Checklist computed strictly from actual PostgreSQL records (zero fake toggles!).
   */
  @RequirePermission('inbox:read')
  @Get(':workspaceId/setup-checklist')
  async getSetupChecklist(@Param('workspaceId') workspaceId: string) {
    const [ws, liveExternalChannelsCount, sandboxChannelsCount, webchatCount, messagesCount, briefingCalls, kbCount, rateCount, ordersCount, deliveredCount, khataCount] =
      await Promise.all([
        prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
        prisma.channelConnection.count({ where: { workspaceId, status: 'CONNECTED', provider: { not: 'WEBCHAT' } } }),
        prisma.channelConnection.count({ where: { workspaceId, status: 'SANDBOX_MODE' } }),
        prisma.channelConnection.count({ where: { workspaceId, status: 'CONNECTED', provider: 'WEBCHAT' } }),
        prisma.message.count({ where: { workspaceId } }),
        prisma.aiUsageLog.count({ where: { workspaceId, feature: 'morning_briefing' } }),
        prisma.knowledgeDoc.count({ where: { workspaceId } }),
        prisma.rateListItem.count({ where: { workspaceId } }),
        prisma.order.count({ where: { workspaceId } }),
        prisma.order.count({ where: { workspaceId, status: 'DELIVERED' } }),
        prisma.khataTransaction.count({ where: { workspaceId } }),
      ]);

    const channelsConfigured = liveExternalChannelsCount + sandboxChannelsCount + webchatCount > 0;
    const channelModeBadge =
      liveExternalChannelsCount > 0 ? 'LIVE_CONNECTED' : sandboxChannelsCount > 0 ? 'SANDBOX_ONLY' : webchatCount > 0 ? 'WEBCHAT_ONLY' : 'NOT_CONNECTED';
    const hasAiProvider = Boolean(ws.aiEncryptedApiKey || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
    const steps = [
      { id: 1, title: 'Configure business profile', completed: Boolean(ws.name && ws.onboardingCompleted), targetView: 'settings', scope: 'CORE' },
      { id: 2, title: 'Configure AI provider', completed: hasAiProvider, targetView: 'settings', scope: 'CORE' },
      {
        id: 3,
        title: liveExternalChannelsCount > 0 ? 'Live external messaging channel connected' : 'Messaging channel configured (Sandbox / Webchat — Live credentials pending)',
        completed: channelsConfigured,
        targetView: 'channels',
        scope: liveExternalChannelsCount > 0 ? 'LIVE' : 'SANDBOX',
      },
      { id: 4, title: 'Send and receive a test message', completed: messagesCount > 0, targetView: 'inbox', scope: 'SANDBOX' },
      { id: 5, title: 'Generate first AI briefing', completed: briefingCalls > 0, targetView: 'today', scope: 'CORE' },
      { id: 6, title: 'Upload knowledge documents', completed: kbCount > 0, targetView: 'brain', scope: 'CORE' },
      { id: 7, title: 'Import or add rate list items', completed: rateCount > 0, targetView: 'ratelist', scope: 'CORE' },
      { id: 8, title: 'Create and confirm first order', completed: ordersCount > 0, targetView: 'orders', scope: 'CORE' },
      { id: 9, title: 'Complete first rider delivery', completed: deliveredCount > 0, targetView: 'orders', scope: 'CORE' },
      { id: 10, title: 'Review first Khata statement / entry', completed: khataCount > 0, targetView: 'khata', scope: 'CORE' },
    ];
    const completedCount = steps.filter((s) => s.completed).length;
    return {
      completedCount,
      totalCount: steps.length,
      isComplete: completedCount === steps.length,
      liveExternalChannelsCount,
      sandboxChannelsCount,
      channelModeBadge,
      steps,
    };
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
