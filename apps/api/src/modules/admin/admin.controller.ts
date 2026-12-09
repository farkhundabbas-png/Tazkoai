import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { prisma } from '@tazko/database';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';

@ApiTags('Platform Super Admin')
@Controller('api/v1/admin')
export class AdminController {
  @RequirePermission('platform:admin')
  @Get('overview')
  async getPlatformOverview() {
    const [
      workspaces,
      usersCount,
      aiUsageAgg,
      channelStats,
      jobsStats,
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
          isSuspended: true,
          isDemoSeeded: true,
          createdAt: true,
          _count: { select: { memberships: true, customers: true, orders: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.user.count(),
      prisma.aiUsageLog.aggregate({
        _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true },
        _count: true,
      }),
      prisma.channelConnection.groupBy({ by: ['provider', 'status'], _count: true }),
      prisma.backgroundJob.groupBy({ by: ['status'], _count: true }),
      prisma.featureFlag.findMany({ orderBy: { key: 'asc' } }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: { user: { select: { email: true, name: true } } },
      }),
    ]);

    return {
      // Explicitly NO unrestricted customer message content exposed in Super Admin portal
      metrics: {
        workspacesCount: workspaces.length,
        usersCount,
        aiTotalCalls: aiUsageAgg._count,
        aiTotalInputTokens: aiUsageAgg._sum.inputTokens ?? 0,
        aiTotalOutputTokens: aiUsageAgg._sum.outputTokens ?? 0,
        aiTotalEstimatedCostUsd: aiUsageAgg._sum.estimatedCostUsd?.toString() ?? '0.000000',
      },
      workspaces,
      channelStats,
      jobsStats,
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
      })
      .parse(body);

    const workspace = await prisma.workspace.update({
      where: { id: workspaceId },
      data,
      select: { id: true, name: true, isSuspended: true, subscriptionTier: true },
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
