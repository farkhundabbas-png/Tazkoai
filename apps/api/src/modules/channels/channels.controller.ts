import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Headers, HttpException, HttpStatus, Inject, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import crypto from 'node:crypto';
import { ApiTags } from '@nestjs/swagger';
import { CONNECTOR_REGISTRY, getConnector, type ConnectorCredentials } from '@tazko/connectors';
import { prisma } from '@tazko/database';
import { decryptSecret, encryptSecret, generateSecureToken } from '@tazko/security';
import { getPlanEntitlements, type ChannelProvider } from '@tazko/shared';
import { z } from 'zod';
import { PublicRoute, RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { RealtimeService } from '../../common/realtime.gateway.js';
import { EmailConnectorsService } from '../email/email-connectors.service.js';
import { EmailSyncService } from '../email/email-sync.service.js';
import { CalendarService } from '../executive-mail/calendar.service.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const ConfigureChannelSchema = z.object({
  accountLabel: z.string().max(160).optional(),
  sandboxMode: z.boolean().default(false),
  credentials: z
    .object({
      accessToken: z.string().optional(),
      phoneNumberId: z.string().optional(),
      businessAccountId: z.string().optional(),
      appSecret: z.string().optional(),
      verifyToken: z.string().optional(),
      botToken: z.string().optional(),
      webhookSecret: z.string().optional(),
      accountSid: z.string().optional(),
      authToken: z.string().optional(),
      fromNumber: z.string().optional(),
      widgetKey: z.string().optional(),
      pageId: z.string().optional(),
      emailAddress: z.string().optional(),
    })
    .default({}),
});

@ApiTags('Channels & Webhooks')
@Controller('api/v1')
export class ChannelsController {
  private readonly widgetRateBucket = new Map<string, { count: number; resetAt: number }>();
  private readonly oauthStateStore = new Map<string, { workspaceId: string; provider: ChannelProvider; expiresAt: number }>();

  constructor(
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(CalendarService) private readonly calendarService: CalendarService,
    @Inject(EmailConnectorsService) private readonly emailConnectors: EmailConnectorsService,
    @Inject(EmailSyncService) private readonly emailSync: EmailSyncService,
  ) {}

  @RequirePermission('inbox:read')
  @Get('workspaces/:workspaceId/channels')
  async listChannels(@Param('workspaceId') workspaceId: string) {
    const [stored, inboundAgg, outboundAgg, mediaAgg] = await Promise.all([
      prisma.channelConnection.findMany({ where: { workspaceId } }),
      prisma.message.groupBy({ by: ['provider'], where: { workspaceId, direction: 'INBOUND' }, _count: true }),
      prisma.message.groupBy({ by: ['provider'], where: { workspaceId, direction: 'OUTBOUND', deliveryStatus: { in: ['SENT', 'DELIVERED', 'READ'] } }, _count: true }),
      prisma.message.groupBy({ by: ['provider'], where: { workspaceId, contentType: { in: ['VOICE', 'IMAGE', 'DOCUMENT', 'RECEIPT'] } }, _count: true }),
    ]);

    const byProvider = new Map(stored.map((c) => [c.provider, c]));
    const inboundSet = new Set(inboundAgg.map((r) => r.provider));
    const outboundSet = new Set(outboundAgg.map((r) => r.provider));
    const mediaSet = new Set(mediaAgg.map((r) => r.provider));

    const setupGuides: Record<ChannelProvider, string> = {
      WHATSAPP: 'Meta Developers -> WhatsApp Business Cloud API -> Permanent System User Token + Phone Number ID + App Secret. Webhook: /api/v1/webhooks/whatsapp/<workspaceId>. 24h free reply window enforced.',
      TELEGRAM: 'Message @BotFather -> /newbot -> enter Bot Token & random Webhook Secret. Respect Telegram Bot data & AI processing consent policies.',
      WEBCHAT: 'First-party embeddable live chat widget — active out of the box. Copy the <iframe> snippet into your website.',
      MESSENGER: 'Meta App -> Messenger Platform OAuth (requires pages_messaging permission & Meta App Review for live users).',
      INSTAGRAM: 'Meta App -> Instagram Messaging API OAuth (requires Instagram Professional account & Meta App Review).',
      GMAIL: 'Google Cloud OAuth 2.0 client (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) with Gmail read/send scopes.',
      OUTLOOK: 'Microsoft Entra ID Graph OAuth (MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET) with Mail.ReadWrite & Mail.Send scopes.',
      SMS: 'Twilio Account SID, Auth Token & verified From Number.',
      LINKEDIN: 'Official LinkedIn Partner Messaging API approval required (no unofficial scraping).',
      X_DM: 'Official X Direct Messages API tier & approval required (no unofficial scraping).',
    };

    const channels = Object.values(CONNECTOR_REGISTRY).map((connector) => {
      const dbRow = byProvider.get(connector.provider);
      const status =
        dbRow?.status ??
        (connector.capabilities.requiresProviderApproval ? 'APPROVAL_REQUIRED' : 'NOT_CONFIGURED');

      const connectionValidated = status === 'CONNECTED' && !dbRow?.sandboxMode;
      const inboundVerified = inboundSet.has(connector.provider);
      const outboundVerified = outboundSet.has(connector.provider);
      const mediaVerified = mediaSet.has(connector.provider);

      const verificationState =
        status === 'APPROVAL_REQUIRED'
          ? 'APPROVAL_REQUIRED'
          : dbRow?.sandboxMode
            ? 'SANDBOX_VERIFIED'
            : connectionValidated && inboundVerified && outboundVerified
              ? 'LIVE_VERIFIED'
              : connectionValidated
                ? 'CONNECTION_VALIDATED'
                : 'NOT_CONFIGURED';

      return {
        provider: connector.provider,
        displayName: connector.displayName,
        slashCommand: connector.slashCommand,
        priority: connector.priority,
        capabilities: connector.capabilities,
        setupGuide: setupGuides[connector.provider],
        status,
        verificationState,
        connectionValidated,
        inboundVerified,
        outboundVerified,
        mediaVerified,
        accountLabel: dbRow?.accountLabel ?? null,
        sandboxMode: dbRow?.sandboxMode ?? false,
        lastHealthCheckAt: dbRow?.lastHealthCheckAt ?? null,
        lastError: dbRow?.lastError ?? null,
        liveVerified: verificationState === 'LIVE_VERIFIED',
      };
    });

    return { channels };
  }

  @RequirePermission('channels:manage')
  @Get('workspaces/:workspaceId/channels/:provider/oauth/start')
  async startOAuthFlow(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') providerRaw: string,
  ) {
    const provider = providerRaw.toUpperCase() as ChannelProvider;
    const state = generateSecureToken(24);
    const apiBase = process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}`;
    const redirectUri = `${apiBase}/api/v1/oauth/${provider.toLowerCase()}/callback`;

    const envMap: Partial<Record<ChannelProvider, { clientIdEnv: string; authBase: string; scope: string }>> = {
      MESSENGER: { clientIdEnv: 'META_APP_ID', authBase: 'https://www.facebook.com/v21.0/dialog/oauth', scope: 'pages_messaging,pages_show_list' },
      INSTAGRAM: { clientIdEnv: 'META_APP_ID', authBase: 'https://www.facebook.com/v21.0/dialog/oauth', scope: 'instagram_basic,instagram_manage_messages' },
      GMAIL: { clientIdEnv: 'GOOGLE_CLIENT_ID', authBase: 'https://accounts.google.com/o/oauth2/v2/auth', scope: 'https://www.googleapis.com/auth/gmail.modify' },
      OUTLOOK: { clientIdEnv: 'MICROSOFT_CLIENT_ID', authBase: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', scope: 'Mail.ReadWrite Mail.Send offline_access' },
    };

    const spec = envMap[provider];
    if (!spec) {
      throw new BadRequestException(`OAuth flow is not applicable for ${provider}; use credential configuration.`);
    }
    const clientId = process.env[spec.clientIdEnv];
    if (!clientId) {
      return {
        configured: false,
        provider,
        missingEnv: spec.clientIdEnv,
        redirectUri,
        message: `Set ${spec.clientIdEnv} in server environment and register callback ${redirectUri} with provider.`,
      };
    }

    this.oauthStateStore.set(state, { workspaceId, provider, expiresAt: Date.now() + 10 * 60 * 1000 });
    const authorizeUrl = `${spec.authBase}?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(spec.scope)}&state=${encodeURIComponent(state)}`;
    return { configured: true, provider, authorizeUrl, redirectUri };
  }

  @PublicRoute()
  @Post('internal/worker/email-sync')
  async executeWorkerEmailSync(
    @Headers('x-worker-secret') workerSecret: string | undefined,
    @Body()
    body: {
      workspaceId?: string;
      accountId?: string;
      mode?: 'incremental' | 'backfill';
      range?: string;
      maxPages?: number;
    },
  ) {
    const expected = process.env.SESSION_SECRET ?? 'tazko-dev-worker-secret';
    const provided = workerSecret ?? '';
    const ok =
      provided.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
    if (!ok) {
      throw new UnauthorizedException('Invalid internal worker secret');
    }
    if (!body?.workspaceId || !body?.accountId) {
      throw new BadRequestException('workspaceId and accountId are required');
    }
    return this.emailSync.runAccountSync({
      workspaceId: body.workspaceId,
      accountId: body.accountId,
      mode: body.mode === 'backfill' ? 'backfill' : 'incremental',
      range: (body.range as '7d' | '30d' | '90d' | '1y' | 'all' | undefined),
      maxPages: body.maxPages ?? 5,
    });
  }

  @PublicRoute()
  @Get('oauth/:provider/callback')
  async handleOAuthCallback(
    @Param('provider') providerRaw: string,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query('state') state?: string,
    @Query('code') code?: string,
    @Query('error') oauthError?: string,
    @Query('format') format?: string,
  ) {
    const upper = providerRaw.toUpperCase();
    const wantsHtmlRedirect =
      format !== 'json' &&
      typeof req.headers.accept === 'string' &&
      req.headers.accept.includes('text/html');
    const webBase = process.env.PUBLIC_WEB_URL ?? process.env.CORS_ORIGIN ?? 'http://localhost:3000';

    if (oauthError) {
      if (wantsHtmlRedirect) {
        reply.redirect(`${webBase}/?oauth=denied&provider=${encodeURIComponent(upper.toLowerCase())}`);
        return;
      }
      throw new BadRequestException(`OAuth authorization denied by provider: ${oauthError}`);
    }

    if (!state || !code) {
      throw new BadRequestException('OAuth callback missing required state or code parameter');
    }

    if (upper === 'GOOGLE_CALENDAR' || upper === 'MICROSOFT_CALENDAR') {
      const result = await this.calendarService.completeCalendarOAuthCallback({
        provider: upper,
        state,
        code,
      });
      if (wantsHtmlRedirect) {
        reply.redirect(`${webBase}/?oauth=connected&provider=${encodeURIComponent(upper.toLowerCase())}`);
        return;
      }
      return result;
    }

    if (upper === 'GMAIL' || upper === 'OUTLOOK') {
      const result = await this.emailConnectors.completeEmailOAuthCallback({
        provider: upper,
        state,
        code,
      });
      // Immediately enqueue durable 30-day historical backfill (no blocking on OAuth redirect!)
      await this.emailSync.enqueueBackfillJob(result.workspaceId, result.accountId, '30d', true).catch(() => {});
      if (wantsHtmlRedirect) {
        reply.redirect(`${webBase}/?oauth=connected&provider=${encodeURIComponent(upper.toLowerCase())}`);
        return;
      }
      return result;
    }

    const entry = this.oauthStateStore.get(state);
    this.oauthStateStore.delete(state); // single-use CSRF state token!
    if (!entry || entry.expiresAt < Date.now() || entry.provider !== upper) {
      throw new UnauthorizedException('Invalid or expired OAuth CSRF state token');
    }
    return {
      ok: true,
      workspaceId: entry.workspaceId,
      provider: entry.provider,
      message: 'OAuth authorization code verified; complete token exchange with configured client secret.',
    };
  }

  @RequirePermission('channels:manage')
  @Post('workspaces/:workspaceId/channels/:provider/configure')
  async configureChannel(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') providerRaw: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const provider = providerRaw.toUpperCase() as ChannelProvider;
    const connector = CONNECTOR_REGISTRY[provider];
    if (!connector) {
      throw new BadRequestException(`Unsupported channel provider: ${providerRaw}`);
    }

    const parsed = ConfigureChannelSchema.parse(body);
    const [ws, existingConn, activeChannels] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.channelConnection.findUnique({ where: { workspaceId_provider: { workspaceId, provider } } }),
      prisma.channelConnection.count({ where: { workspaceId, status: { in: ['CONNECTED', 'SANDBOX_MODE'] } } }),
    ]);
    const limits = getPlanEntitlements(ws.subscriptionTier);
    const alreadyActive = existingConn && (existingConn.status === 'CONNECTED' || existingConn.status === 'SANDBOX_MODE');
    if (!alreadyActive && activeChannels >= limits.maxChannels) {
      throw new ForbiddenException(
        `Plan limit reached (${limits.displayName}: max ${limits.maxChannels} active channels).`,
      );
    }

    const creds: ConnectorCredentials = {
      ...parsed.credentials,
      sandboxMode: parsed.sandboxMode,
    };

    const validation = connector.validateCredentials(creds);
    const encryptedCredentials = encryptSecret(JSON.stringify(creds), ENC_KEY());

    const saved = await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId, provider } },
      update: {
        displayName: connector.displayName,
        accountLabel: parsed.accountLabel ?? (parsed.sandboxMode ? `${connector.displayName} (Sandbox)` : undefined),
        status: validation.status,
        encryptedCredentials,
        sandboxMode: parsed.sandboxMode,
        lastHealthCheckAt: new Date(),
        lastError: validation.errors.length > 0 ? validation.errors.join('; ') : null,
      },
      create: {
        workspaceId,
        provider,
        displayName: connector.displayName,
        accountLabel: parsed.accountLabel ?? (parsed.sandboxMode ? `${connector.displayName} (Sandbox)` : null),
        status: validation.status,
        encryptedCredentials,
        sandboxMode: parsed.sandboxMode,
        lastHealthCheckAt: new Date(),
        lastError: validation.errors.length > 0 ? validation.errors.join('; ') : null,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'channel.configured',
        resource: 'ChannelConnection',
        resourceId: saved.id,
        details: { provider, status: saved.status, sandboxMode: saved.sandboxMode },
      },
    });

    return {
      channel: {
        provider: saved.provider,
        status: saved.status,
        accountLabel: saved.accountLabel,
        sandboxMode: saved.sandboxMode,
        validationErrors: validation.errors,
      },
    };
  }

  @RequirePermission('channels:manage')
  @Delete('workspaces/:workspaceId/channels/:provider')
  async disconnectChannel(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') providerRaw: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const provider = providerRaw.toUpperCase() as ChannelProvider;
    await prisma.channelConnection.updateMany({
      where: { workspaceId, provider },
      data: { status: 'DISCONNECTED', encryptedCredentials: null, lastHealthCheckAt: new Date() },
    });
    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: req.auth!.userId,
        action: 'channel.disconnected',
        resource: 'ChannelConnection',
        details: { provider },
      },
    });
    return { ok: true, provider, status: 'DISCONNECTED' };
  }

  /**
   * Real Channel Diagnostic & Live Connection Test (never fakes live auth!).
   */
  @RequirePermission('channels:manage')
  @Post('workspaces/:workspaceId/channels/:provider/test')
  async testChannelDiagnostics(
    @Param('workspaceId') workspaceId: string,
    @Param('provider') providerRaw: string,
  ) {
    const provider = providerRaw.toUpperCase() as ChannelProvider;
    const connector = CONNECTOR_REGISTRY[provider];
    if (!connector) throw new BadRequestException(`Unsupported channel provider: ${providerRaw}`);

    const [conn, lastInbound, lastOutbound, failedCount] = await Promise.all([
      prisma.channelConnection.findUnique({ where: { workspaceId_provider: { workspaceId, provider } } }),
      prisma.message.findFirst({ where: { workspaceId, provider, direction: 'INBOUND' }, orderBy: { createdAt: 'desc' } }),
      prisma.message.findFirst({ where: { workspaceId, provider, direction: 'OUTBOUND' }, orderBy: { createdAt: 'desc' } }),
      prisma.message.count({ where: { workspaceId, provider, direction: 'OUTBOUND', deliveryStatus: 'FAILED' } }),
    ]);

    const creds = this.readCreds(conn?.encryptedCredentials);
    let liveProbe: { ok: boolean; mode: 'live' | 'sandbox' | 'not_configured'; detail: string } = {
      ok: false,
      mode: 'not_configured',
      detail: 'No live credentials configured for this channel.',
    };

    if (provider === 'WEBCHAT' && conn?.status === 'CONNECTED') {
      liveProbe = { ok: true, mode: 'live', detail: 'First-party Website Live Chat widget is active and accepting messages.' };
    } else if (conn?.sandboxMode) {
      liveProbe = { ok: true, mode: 'sandbox', detail: 'Channel is in Sandbox Mode (local webhook/send simulation active; live provider unverified).' };
    } else if (provider === 'WHATSAPP' && creds.accessToken && creds.phoneNumberId) {
      try {
        const resp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(creds.phoneNumberId)}`, {
          headers: { Authorization: `Bearer ${creds.accessToken}` },
          signal: AbortSignal.timeout(10_000),
        });
        liveProbe = resp.ok
          ? { ok: true, mode: 'live', detail: 'Verified Meta WhatsApp Phone Number ID & Access Token.' }
          : { ok: false, mode: 'live', detail: `Meta Graph API returned HTTP ${resp.status}. Verify permanent access token & phoneNumberId.` };
      } catch (err) {
        liveProbe = { ok: false, mode: 'live', detail: err instanceof Error ? err.message : 'Network error probing Meta Graph API' };
      }
    } else if (provider === 'TELEGRAM' && creds.botToken) {
      try {
        const resp = await fetch(`https://api.telegram.org/bot${creds.botToken}/getMe`, { signal: AbortSignal.timeout(10_000) });
        const json = (await resp.json()) as { ok?: boolean; result?: { username?: string }; description?: string };
        liveProbe = resp.ok && json.ok
          ? { ok: true, mode: 'live', detail: `Verified Telegram bot @${json.result?.username ?? 'bot'}.` }
          : { ok: false, mode: 'live', detail: json.description ?? `Telegram API HTTP ${resp.status}` };
      } catch (err) {
        liveProbe = { ok: false, mode: 'live', detail: err instanceof Error ? err.message : 'Network error probing Telegram API' };
      }
    }

    if (conn) {
      await prisma.channelConnection.update({
        where: { id: conn.id },
        data: { lastHealthCheckAt: new Date(), lastError: liveProbe.ok ? null : liveProbe.detail },
      });
    }

    return {
      provider,
      displayName: connector.displayName,
      status: conn?.status ?? (connector.capabilities.requiresProviderApproval ? 'APPROVAL_REQUIRED' : 'NOT_CONFIGURED'),
      webhookUrl: `/api/v1/webhooks/${provider.toLowerCase()}/${workspaceId}`,
      liveProbe,
      lastInboundAt: lastInbound?.createdAt ?? null,
      lastOutboundAt: lastOutbound?.createdAt ?? null,
      failedOutboundCount: failedCount,
      capabilities: connector.capabilities,
    };
  }

  // ============================================================================
  // Official Inbound Webhooks (WhatsApp, Telegram, Website Live Chat)
  // ============================================================================

  @PublicRoute()
  @Get('webhooks/whatsapp/:workspaceId')
  async verifyWhatsAppWebhook(
    @Param('workspaceId') workspaceId: string,
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') verifyToken: string,
    @Query('hub.challenge') challenge: string,
  ) {
    const conn = await prisma.channelConnection.findUnique({
      where: { workspaceId_provider: { workspaceId, provider: 'WHATSAPP' } },
    });
    const creds = this.readCreds(conn?.encryptedCredentials);
    const expectedToken = creds.verifyToken ?? process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (mode === 'subscribe' && expectedToken && verifyToken === expectedToken) {
      return challenge;
    }
    throw new UnauthorizedException('WhatsApp webhook verification token mismatch');
  }

  @PublicRoute()
  @Post('webhooks/:provider/:workspaceId')
  async ingestWebhook(
    @Param('provider') providerRaw: string,
    @Param('workspaceId') workspaceId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Body() payload: unknown,
  ) {
    const provider = providerRaw.toUpperCase() as ChannelProvider;
    const connector = getConnector(provider);
    if (!connector) {
      throw new BadRequestException(`Unknown webhook provider: ${providerRaw}`);
    }

    const conn = await prisma.channelConnection.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
    if (!conn || conn.status === 'DISCONNECTED' || conn.status === 'NOT_CONFIGURED') {
      throw new BadRequestException(`Channel ${provider} is not active for this workspace`);
    }

    const creds = this.readCreds(conn.encryptedCredentials);
    const rawBody = JSON.stringify(payload ?? {});

    // Verify official webhook signature/secret unless running in explicit sandbox test mode
    if (!conn.sandboxMode) {
      const verified = connector.verifyWebhook(rawBody, headers, creds);
      if (!verified) {
        throw new UnauthorizedException(`Invalid ${provider} webhook signature or secret`);
      }
    }

    // Process delivery/read/failed status callbacks (e.g., Meta WhatsApp statuses[])
    let statusesUpdated = 0;
    if (connector.normalizeStatusWebhook) {
      const statusEvents = connector.normalizeStatusWebhook(payload);
      for (const st of statusEvents) {
        const res = await prisma.message.updateMany({
          where: { workspaceId, provider, providerMessageId: st.providerMessageId },
          data: {
            deliveryStatus: st.status,
            ...(st.errorMessage ? { metadata: { providerStatusError: st.errorMessage } } : {}),
          },
        });
        statusesUpdated += res.count;
      }
    }

    const events = connector.normalizeInboundWebhook(payload);
    const ingestedMessageIds: string[] = [];

    for (const evt of events) {
      // Idempotent event check (replay protection)
      const dup = await prisma.message.findFirst({
        where: { workspaceId, provider, providerEventId: evt.providerEventId },
      });
      if (dup) continue;

      // Find or create customer identity (provisional if brand new!)
      const existingIdentity = await prisma.customerIdentity.findUnique({
        where: {
          workspaceId_provider_externalUserId: {
            workspaceId,
            provider,
            externalUserId: evt.externalSenderId,
          },
        },
        include: { customer: true },
      });

      let customerId = existingIdentity?.customerId;
      if (!customerId) {
        const newCustomer = await prisma.customer.create({
          data: {
            workspaceId,
            name: evt.senderName ?? evt.senderPhone ?? `${provider} Visitor ${evt.externalSenderId.slice(-4)}`,
            phone: evt.senderPhone,
            email: evt.senderEmail,
            isProvisional: true,
            tags: ['New Contact'],
            identities: {
              create: {
                workspaceId,
                provider,
                externalUserId: evt.externalSenderId,
                verified: false,
              },
            },
          },
        });
        customerId = newCustomer.id;
      }

      // Find or create unified person conversation
      let conversation = await prisma.conversation.findFirst({
        where: { workspaceId, customerId },
        orderBy: { lastMessageAt: 'desc' },
      });

      const metaWindowExpiresAt =
        connector.capabilities.messagingWindowHours
          ? new Date(Date.now() + connector.capabilities.messagingWindowHours * 60 * 60 * 1000)
          : undefined;

      if (!conversation) {
        conversation = await prisma.conversation.create({
          data: {
            workspaceId,
            customerId,
            primaryChannel: provider,
            status: 'OPEN',
            unreadCount: 1,
            lastMessageAt: evt.timestamp,
            lastMessagePreview: evt.body.slice(0, 140),
            metaWindowExpiresAt,
          },
        });
      } else {
        conversation = await prisma.conversation.update({
          where: { id: conversation.id },
          data: {
            status: 'OPEN',
            unreadCount: { increment: 1 },
            lastMessageAt: evt.timestamp,
            lastMessagePreview: evt.body.slice(0, 140),
            ...(metaWindowExpiresAt ? { metaWindowExpiresAt } : {}),
          },
        });
      }

      const savedMsg = await prisma.message.create({
        data: {
          workspaceId,
          conversationId: conversation.id,
          provider,
          direction: 'INBOUND',
          contentType: evt.contentType,
          body: evt.body,
          mediaUrl: evt.mediaUrl,
          mediaMimeType: evt.mediaMimeType,
          providerEventId: evt.providerEventId,
          deliveryStatus: 'DELIVERED',
          createdAt: evt.timestamp,
        },
      });

      ingestedMessageIds.push(savedMsg.id);

      // Enqueue background AI enrichment job (worker enforces AI Firewall!)
      await prisma.backgroundJob.create({
        data: {
          workspaceId,
          queue: 'ai-enrichment',
          jobType: 'INBOUND_MESSAGE_ANALYZE',
          idempotencyKey: `analyze_${savedMsg.id}`,
          payload: {
            workspaceId,
            conversationId: conversation.id,
            messageId: savedMsg.id,
            customerId,
          },
        },
      });

      this.realtime.emitToWorkspace(workspaceId, 'message:new', {
        conversationId: conversation.id,
        message: savedMsg,
      });

      await prisma.notification.create({
        data: {
          workspaceId,
          title: `New ${provider} message from ${evt.senderName ?? evt.externalSenderId}`,
          body: evt.body.slice(0, 140),
          severity: 'INFO',
          linkUrl: `/inbox?conversationId=${conversation.id}`,
        },
      });
    }

    return { ok: true, received: events.length, ingested: ingestedMessageIds.length, statusesUpdated, messageIds: ingestedMessageIds };
  }

  // ============================================================================
  // Embeddable Website Live Chat Widget Public API (Live End-to-End!)
  // ============================================================================

  @PublicRoute()
  @Get('widget/:workspaceId/config')
  async getWidgetConfig(@Param('workspaceId') workspaceId: string) {
    const [ws, conn] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, mode: true, defaultLanguage: true } }),
      prisma.channelConnection.findUnique({ where: { workspaceId_provider: { workspaceId, provider: 'WEBCHAT' } } }),
    ]);
    if (!ws || !conn || conn.status !== 'CONNECTED') {
      throw new BadRequestException('Website Live Chat widget is not enabled for this workspace');
    }
    return {
      workspaceId: ws.id,
      workspaceName: ws.name,
      accentColor: ws.mode === 'DUKAN' ? '#059669' : '#4F46E5',
      defaultLanguage: ws.defaultLanguage,
    };
  }

  @PublicRoute()
  @Post('widget/:workspaceId/messages')
  async postWidgetMessage(
    @Param('workspaceId') workspaceId: string,
    @Headers('x-tazko-widget-key') widgetKey: string | undefined,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        visitorId: z.string().regex(/^[a-zA-Z0-9_-]{3,80}$/, 'Invalid visitorId format'),
        name: z.string().min(1).max(100).optional(),
        phone: z.string().max(32).optional(),
        email: z.string().email().optional(),
        body: z.string().min(1).max(2000),
      })
      .parse(body);

    // Public Webchat abuse guard: max 20 messages per minute per workspace+visitor
    const rateKey = `${workspaceId}:${data.visitorId}`;
    const now = Date.now();
    const bucket = this.widgetRateBucket.get(rateKey);
    if (bucket && bucket.resetAt > now) {
      if (bucket.count >= 20) {
        throw new HttpException('Rate limit exceeded for live chat widget (max 20 msgs/min)', HttpStatus.TOO_MANY_REQUESTS);
      }
      bucket.count++;
    } else {
      this.widgetRateBucket.set(rateKey, { count: 1, resetAt: now + 60_000 });
    }

    const conn = await prisma.channelConnection.findUnique({
      where: { workspaceId_provider: { workspaceId, provider: 'WEBCHAT' } },
    });
    if (!conn || conn.status !== 'CONNECTED') {
      throw new BadRequestException('Website Live Chat widget is not enabled');
    }
    const creds = this.readCreds(conn.encryptedCredentials);
    if (creds.widgetKey && widgetKey && widgetKey !== creds.widgetKey) {
      throw new UnauthorizedException('Invalid widget key');
    }

    return this.ingestWebhook('WEBCHAT', workspaceId, { 'x-tazko-widget-key': creds.widgetKey }, {
      eventId: `wc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      visitorId: data.visitorId,
      name: data.name,
      phone: data.phone,
      email: data.email,
      body: data.body,
    });
  }

  @PublicRoute()
  @Get('widget/:workspaceId/thread/:visitorId')
  async getWidgetThread(@Param('workspaceId') workspaceId: string, @Param('visitorId') visitorId: string) {
    const identity = await prisma.customerIdentity.findUnique({
      where: { workspaceId_provider_externalUserId: { workspaceId, provider: 'WEBCHAT', externalUserId: visitorId } },
    });
    if (!identity) return { messages: [] };
    const conv = await prisma.conversation.findFirst({
      where: { workspaceId, customerId: identity.customerId },
      include: {
        messages: {
          // NEVER expose internal team NOTE messages to public website visitor!
          where: { direction: { in: ['INBOUND', 'OUTBOUND'] } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, direction: true, body: true, createdAt: true },
        },
      },
    });
    return { messages: conv?.messages ?? [] };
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
