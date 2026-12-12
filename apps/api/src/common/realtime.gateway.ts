import { Injectable, Logger } from '@nestjs/common';
import { prisma } from '@tazko/database';
import { hashToken } from '@tazko/security';
import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';

@Injectable()
export class RealtimeService {
  private io: SocketIOServer | null = null;
  private readonly logger = new Logger(RealtimeService.name);

  attach(httpServer: HttpServer) {
    if (this.io) return;
    this.io = new SocketIOServer(httpServer, {
      cors: {
        origin: process.env.CORS_ORIGIN
          ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean)
          : ['http://localhost:3000'],
        credentials: true,
      },
      path: '/ws',
    });

    this.io.use(async (socket, next) => {
      try {
        const token =
          (socket.handshake.auth?.token as string | undefined) ??
          this.parseCookie(socket.handshake.headers.cookie, 'tazko_session');
        const workspaceId = socket.handshake.auth?.workspaceId as string | undefined;
        if (!token || !workspaceId) {
          return next(new Error('Unauthorized realtime connection'));
        }
        const session = await prisma.session.findUnique({
          where: { tokenHash: hashToken(token) },
        });
        if (!session || session.expiresAt < new Date()) {
          return next(new Error('Expired session'));
        }
        const membership = await prisma.workspaceMembership.findUnique({
          where: { workspaceId_userId: { workspaceId, userId: session.userId } },
        });
        if (!membership) {
          return next(new Error('Workspace access denied'));
        }
        socket.data.userId = session.userId;
        socket.data.workspaceId = workspaceId;
        return next();
      } catch {
        return next(new Error('Realtime authentication error'));
      }
    });

    this.io.on('connection', (socket) => {
      const wsId = socket.data.workspaceId as string;
      void socket.join(`workspace:${wsId}`);
      this.logger.log(`Realtime client connected to workspace:${wsId}`);
    });
  }

  emitToWorkspace(workspaceId: string, event: string, payload: unknown) {
    if (!this.io) return;
    this.io.to(`workspace:${workspaceId}`).emit(event, payload);
  }

  private parseCookie(cookieHeader: string | undefined, name: string): string | undefined {
    if (!cookieHeader) return undefined;
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === name) return decodeURIComponent(rest.join('='));
    }
    return undefined;
  }
}
