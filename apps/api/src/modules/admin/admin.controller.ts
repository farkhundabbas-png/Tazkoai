import { Body, Controller, Get, Inject, NotFoundException, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { prisma } from '@tazko/database';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { StorageService } from '../../common/storage.service.js';

@ApiTags('Platform Super Admin')
@Controller('api/v1/admin')
export class AdminController {
  constructor(@Inject(StorageService) private readonly storage: StorageService) {}

  @RequirePermission('platform:admin')
  @Get('overview')
  async getPlatformOverview() {
    const [
      workspaces,
      usersCount,
      messagesCount,
      knowledgeDocsCount,
      aiUsageAgg,
      channelStats,
      jobsStats,
      recentJobs,
      featureFlags,
      recentAuditLogs,
    ] = await Promise.all([
      prisma.workspace.findMany({
        select: {
          id: true,
          name: true,
          slug: true,
          mode: true,
          businessCategory: true,
          subscriptionTier: true,
          aiDailyBudgetUsd: true,
          isSuspended: true,
          isDemoSeeded: true,
          createdAt: true,
          _count: { select: { memberships: true, customers: true, orders: true, messages: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.user.count(),
      prisma.message.count(),
      prisma.knowledgeDoc.count(),
      prisma.aiUsageLog.aggregate({
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _count: true,
      }),
      prisma.channelConnection.groupBy({ by: ['provider', 'status'], _count: true }),
      prisma.backgroundJob.groupBy({ by: ['status'], _count: true }),
      prisma.backgroundJob.findMany({ orderBy: { updatedAt: 'desc' }, take: 25 }),
      prisma.featureFlag.findMany({ orderBy: { key: 'asc' } }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: { user: { select: { email: true, name: true } } },
      }),
    ]);

    return {
      // Strictly NO unrestricted customer message content exposed in Super Admin portal
      metrics: {
        workspacesCount: workspaces.length,
        usersCount,
        messagesTotal: messagesCount,
        knowledgeDocsCount,
        storageBackend: this.storage.getBackendType(),
        aiTotalCalls: aiUsageAgg._count,
        aiTotalInputTokens: aiUsageAgg._sum.inputTokens ?? 0,
        aiTotalOutputTokens: aiUsageAgg._sum.outputTokens ?? 0,
        aiTotalEstimatedCostUsd: aiUsageAgg._sum.estimatedCostUsd?.toString() ?? '0.000000',
      },
      workspaces,
      channelStats,
      jobsStats,
      recentJobs,
      featureFlags,
      recentAuditLogs,
    };
  }

  @RequirePermission('platform:admin')
  @Patch('workspaces/:workspaceId')
  async updateWorkspaceAdmin(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        isSuspended: z.boolean().optional(),
        subscriptionTier: z.enum(['FREE_DUKAN', 'DUKAN_PLUS', 'WHOLESALE', 'BUSINESS_PRO', 'ENTERPRISE']).optional(),
        aiDailyBudgetUsd: z.number().min(0).max(10000).optional(),
      })
      .parse(body);

    const workspace = await prisma.workspace.update({
      where: { id: workspaceId },
      data,
      select: { id: true, name: true, isSuspended: true, subscriptionTier: true, aiDailyBudgetUsd: true },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'admin.workspace.updated',
        resource: 'Workspace',
        resourceId: workspaceId,
        details: data,
      },
    });

    return { workspace };
  }

  @RequirePermission('platform:admin')
  @Post('jobs/:jobId/retry')
  async retryJob(@Param('jobId') jobId: string, @Req() req: AuthenticatedRequest) {
    const existing = await prisma.backgroundJob.findUnique({ where: { id: jobId } });
    if (!existing) throw new NotFoundException('Background job not found');

    const job = await prisma.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'QUEUED', attempts: 0, lastError: null, runAfter: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: existing.workspaceId,
        userId: req.auth!.userId,
        action: 'admin.job.retried',
        resource: 'BackgroundJob',
        resourceId: job.id,
      },
    });
    return { job };
  }

  @RequirePermission('platform:admin')
  @Post('jobs/:jobId/cancel')
  async cancelJob(@Param('jobId') jobId: string) {
    const existing = await prisma.backgroundJob.findUnique({ where: { id: jobId } });
    if (!existing) throw new NotFoundException('Background job not found');
    const job = await prisma.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'FAILED', lastError: 'Cancelled by Platform Admin', completedAt: new Date() },
    });
    return { job };
  }

  @RequirePermission('platform:admin')
  @Patch('feature-flags/:key')
  async toggleFeatureFlag(
    @Param('key') key: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(body);
    const flag = await prisma.featureFlag.update({ where: { key }, data: { enabled } });
    await prisma.auditLog.create({
      data: {
        userId: req.auth!.userId,
        action: 'admin.feature_flag.toggled',
        resource: 'FeatureFlag',
        resourceId: flag.id,
        details: { key, enabled },
      },
    });
    return { flag };
  }
}
