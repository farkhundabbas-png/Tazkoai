import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { prisma } from '@tazko/database';
import { encryptSecret, generateSecureToken, hashPassword, hashToken, verifyPassword } from '@tazko/security';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  AuthOnlyNoWorkspace,
  PublicRoute,
  SESSION_COOKIE_NAME,
  type AuthenticatedRequest,
} from '../../common/auth.guard.js';

const RegisterSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().transform((s) => s.toLowerCase().trim()),
  password: z.string().min(8).max(128),
  phone: z.string().max(32).optional(),
  workspaceName: z.string().min(2).max(120).optional(),
  mode: z.enum(['PRO', 'DUKAN', 'PERSONAL_MAIL']).optional(),
  businessCategory: z.enum(['RETAIL_SHOP', 'WHOLESALER', 'ONLINE_BRAND', 'AGENCY_SERVICES', 'PERSONAL', 'PERSONAL_EXECUTIVE']).optional(),
});

const LoginSchema = z.object({
  email: z.string().email().transform((s) => s.toLowerCase().trim()),
  password: z.string().min(1),
});

const UpdateProfileSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  phone: z.string().max(32).optional(),
  preferredLanguage: z.string().min(2).max(20).optional(),
});

function buildInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? 'T') + (parts[1]?.[0] ?? parts[0]?.[1] ?? 'Z')).toUpperCase();
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${base || 'workspace'}-${Math.random().toString(36).slice(2, 7)}`;
}

@ApiTags('Auth')
@Controller('api/v1/auth')
export class AuthController {
  @PublicRoute()
  @Post('register')
  async register(@Body() body: unknown, @Req() req: AuthenticatedRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const data = RegisterSchema.parse(body);

    const existing = await prisma.user.findUnique({ where: { email: data.email } });
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = hashPassword(data.password);
    const category = data.businessCategory ?? (data.mode === 'PERSONAL_MAIL' ? 'PERSONAL' : 'ONLINE_BRAND');
    const mode =
      data.mode ??
      (category === 'PERSONAL' || category === 'PERSONAL_EXECUTIVE'
        ? 'PERSONAL_MAIL'
        : category === 'RETAIL_SHOP' || category === 'WHOLESALER'
          ? 'DUKAN'
          : 'PRO');
    const isPersonalPrivate = mode === 'PERSONAL_MAIL';

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: data.email,
          name: data.name,
          phone: data.phone,
          passwordHash,
          avatarInitials: buildInitials(data.name),
        },
      });

      const verificationToken = generateSecureToken(24);
      await tx.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(verificationToken),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      let workspace = null;
      if (data.workspaceName) {
        workspace = await tx.workspace.create({
          data: {
            name: data.workspaceName,
            slug: slugify(data.workspaceName),
            mode,
            businessCategory: category,
            isPersonalPrivate,
            ownerUserId: isPersonalPrivate ? user.id : null,
            onboardingCompleted: true,
            enabledModules:
              mode === 'PERSONAL_MAIL'
                ? ['mail_talk', 'mail_inbox', 'mail_calendar', 'mail_dna']
                : mode === 'DUKAN'
                  ? ['today', 'inbox', 'orders', 'khata', 'ratelist', 'riders', 'channels', 'reports']
                  : ['today', 'inbox', 'orders', 'khata', 'brain', 'channels', 'contacts', 'commitments', 'team', 'reports'],
            memberships: {
              create: { userId: user.id, role: 'OWNER' },
            },
            channels: {
              create: {
                provider: 'WEBCHAT',
                displayName: 'Website Live Chat Widget',
                accountLabel: `widget://${data.workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}`,
                status: 'CONNECTED',
                encryptedCredentials: encryptSecret(
                  JSON.stringify({ widgetKey: `wk_${generateSecureToken(16)}` }),
                  process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                ),
              },
            },
          },
        });
      }

      const rawSession = generateSecureToken(32);
      await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(rawSession),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          userAgent: req.headers['user-agent']?.slice(0, 200),
          ipAddress: req.ip,
        },
      });

      return { user, workspace, rawSession, verificationToken };
    });

    this.setSessionCookie(reply, result.rawSession);

    return {
      token: result.rawSession,
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        avatarInitials: result.user.avatarInitials,
        isSuperAdmin: result.user.isSuperAdmin,
        preferredLanguage: result.user.preferredLanguage,
      },
      workspace: result.workspace,
      ...(process.env.NODE_ENV !== 'production' ? { devEmailVerificationToken: result.verificationToken } : {}),
    };
  }

  @PublicRoute()
  @Post('login')
  async login(@Body() body: unknown, @Req() req: AuthenticatedRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const data = LoginSchema.parse(body);
    if (process.env.NODE_ENV === 'production' && data.email.toLowerCase().endsWith('@tazko.demo')) {
      throw new ForbiddenException('Demo accounts are disabled in production environments');
    }
    const user = await prisma.user.findUnique({
      where: { email: data.email },
      include: {
        memberships: {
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
                aiTrustMode: true,
                subscriptionTier: true,
                isDemoSeeded: true,
                onboardingCompleted: true,
              },
            },
          },
        },
      },
    });

    if (!user || !verifyPassword(data.password, user.passwordHash)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const rawSession = generateSecureToken(32);
    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(rawSession),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        userAgent: req.headers['user-agent']?.slice(0, 200),
        ipAddress: req.ip,
      },
    });

    this.setSessionCookie(reply, rawSession);

    return {
      token: rawSession,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarInitials: user.avatarInitials,
        isSuperAdmin: user.isSuperAdmin,
        preferredLanguage: user.preferredLanguage,
      },
      workspaces: user.memberships.map((m) => ({ ...m.workspace, role: m.role })),
    };
  }

  @AuthOnlyNoWorkspace()
  @Post('logout')
  async logout(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    if (req.auth?.sessionId) {
      await prisma.session.deleteMany({ where: { id: req.auth.sessionId } });
    }
    // MANDATORY PRIVACY CLEANUP: wipe user's opt-in offline briefing caches on logout!
    if (req.auth?.userId) {
      await prisma.offlineBriefingCache.deleteMany({ where: { ownerUserId: req.auth.userId } });
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  }

  @AuthOnlyNoWorkspace()
  @Get('me')
  async me(@Req() req: AuthenticatedRequest) {
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.userId },
      include: {
        memberships: {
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
        },
      },
    });
    if (!user) throw new UnauthorizedException();

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        avatarInitials: user.avatarInitials,
        isSuperAdmin: user.isSuperAdmin,
        emailVerified: Boolean(user.emailVerifiedAt),
        preferredLanguage: user.preferredLanguage,
      },
      workspaces: user.memberships.map((m) => ({ ...m.workspace, role: m.role })),
    };
  }

  @AuthOnlyNoWorkspace()
  @Patch('profile')
  async updateProfile(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const data = UpdateProfileSchema.parse(body);
    const updated = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: {
        ...(data.name ? { name: data.name, avatarInitials: buildInitials(data.name) } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.preferredLanguage ? { preferredLanguage: data.preferredLanguage } : {}),
      },
      select: { id: true, email: true, name: true, phone: true, avatarInitials: true, preferredLanguage: true },
    });
    return { user: updated };
  }

  @PublicRoute()
  @Post('password-reset/request')
  async requestPasswordReset(@Body() body: unknown) {
    const { email } = z.object({ email: z.string().email() }).parse(body);
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    if (!user) {
      return { ok: true, message: 'If that account exists, a reset link has been issued.' };
    }
    const rawToken = generateSecureToken(24);
    await prisma.$transaction([
      // Invalidate any previously issued unused reset tokens
      prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      }),
      prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      }),
    ]);
    return {
      ok: true,
      message: 'If that account exists, a reset link has been issued.',
      ...(process.env.NODE_ENV !== 'production' ? { devResetToken: rawToken } : {}),
    };
  }

  @PublicRoute()
  @Post('password-reset/confirm')
  async confirmPasswordReset(@Body() body: unknown) {
    const { token, newPassword } = z
      .object({ token: z.string().min(10), newPassword: z.string().min(8).max(128) })
      .parse(body);
    const tokenHash = hashToken(token);
    const now = new Date();

    // Atomic single-use claim prevents concurrent token replay (TOCTOU safe)
    await prisma.$transaction(async (tx) => {
      const record = await tx.passwordResetToken.findUnique({ where: { tokenHash } });
      if (!record) {
        throw new BadRequestException('Invalid or expired password reset token');
      }
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('Password reset token already used or expired');
      }
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash: hashPassword(newPassword) } });
      await tx.session.deleteMany({ where: { userId: record.userId } });
    });

    return { ok: true };
  }

  @PublicRoute()
  @Post('verify-email')
  async verifyEmail(@Body() body: unknown) {
    const { token } = z.object({ token: z.string().min(10) }).parse(body);
    const tokenHash = hashToken(token);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      const record = await tx.emailVerificationToken.findUnique({ where: { tokenHash } });
      if (!record) throw new BadRequestException('Invalid or expired verification token');
      const claimed = await tx.emailVerificationToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw new BadRequestException('Verification token already used or expired');
      await tx.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: now } });
    });

    return { ok: true };
  }

  private setSessionCookie(reply: FastifyReply, rawToken: string) {
    reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });
  }
}
