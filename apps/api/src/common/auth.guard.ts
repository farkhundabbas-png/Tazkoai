import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { prisma } from '@tazko/database';
import { hashToken } from '@tazko/security';
import { hasPermission, type Permission, type WorkspaceRole } from '@tazko/shared';
import type { FastifyRequest } from 'fastify';

export const PERMISSION_KEY = 'tazko:permission';
export const PUBLIC_KEY = 'tazko:public';
export const NO_WORKSPACE_KEY = 'tazko:no_workspace';

export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION_KEY, permission);
export const PublicRoute = () => SetMetadata(PUBLIC_KEY, true);
export const AuthOnlyNoWorkspace = () => SetMetadata(NO_WORKSPACE_KEY, true);

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  sessionId: string;
  workspaceId?: string;
  role?: WorkspaceRole;
}

export interface AuthenticatedRequest extends FastifyRequest {
  auth?: AuthContext;
}

export const SESSION_COOKIE_NAME = 'tazko_session';

@Injectable()
export class TazkoAuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawToken = this.extractToken(req);
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required');
    }

    const tokenHash = hashToken(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!session || session.expiresAt < new Date()) {
      throw new UnauthorizedException('Session expired or invalid');
    }

    const auth: AuthContext = {
      userId: session.user.id,
      email: session.user.email,
      name: session.user.name,
      isSuperAdmin: session.user.isSuperAdmin,
      sessionId: session.id,
    };

    const requiredPermission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (requiredPermission === 'platform:admin') {
      if (!auth.isSuperAdmin) {
        throw new ForbiddenException('Platform Super Admin privilege required');
      }
      auth.role = 'SUPER_ADMIN';
      req.auth = auth;
      return true;
    }

    const noWorkspace = this.reflector.getAllAndOverride<boolean>(NO_WORKSPACE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const params = (req.params ?? {}) as Record<string, string | undefined>;
    const headerWs = req.headers['x-workspace-id'];
    const workspaceId = params.workspaceId ?? (typeof headerWs === 'string' ? headerWs : undefined);

    if (noWorkspace && !workspaceId) {
      req.auth = auth;
      return true;
    }

    if (!workspaceId) {
      throw new BadRequestException('Workspace ID is required (x-workspace-id header or route parameter)');
    }

    const membership = await prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: auth.userId } },
      include: { workspace: { select: { id: true, isSuspended: true, isPersonalPrivate: true, ownerUserId: true } } },
    });

    if (!membership) {
      throw new ForbiddenException('Cross-workspace access denied');
    }

    if (membership.workspace.isPersonalPrivate && membership.workspace.ownerUserId && membership.workspace.ownerUserId !== auth.userId) {
      throw new ForbiddenException('Private personal workspace is restricted strictly to its owner');
    }

    if (membership.workspace.isSuspended && !auth.isSuperAdmin) {
      throw new ForbiddenException('Workspace is currently suspended');
    }

    const role = membership.role as WorkspaceRole;
    if (requiredPermission && !hasPermission(role, requiredPermission)) {
      throw new ForbiddenException(`Missing required permission: ${requiredPermission}`);
    }

    auth.workspaceId = workspaceId;
    auth.role = role;
    req.auth = auth;
    return true;
  }

  private extractToken(req: AuthenticatedRequest): string | undefined {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return req.cookies?.[SESSION_COOKIE_NAME];
  }
}
