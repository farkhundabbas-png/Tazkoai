import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import crypto from 'node:crypto';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { CalendarService } from './calendar.service.js';
import {
  ExecutiveMailService,
  evaluateOutboundEmailGuardrails,
} from './executive-mail.service.js';

@ApiTags('Personal Mail, Calendar & Executive Email Intelligence')
@ApiBearerAuth()
@Controller('api/v1/workspaces/:workspaceId')
export class ExecutiveMailController {
  constructor(
    @Inject(CalendarService) private readonly calendar: CalendarService,
    @Inject(ExecutiveMailService) private readonly execMail: ExecutiveMailService,
  ) {}

  // ============================================================================
  // CALENDAR OAUTH, SCHEDULE, AVAILABILITY, PROPOSALS & PRE-MEETING BRIEFINGS
  // ============================================================================

  @RequirePermission('inbox:read')
  @Get('calendar/accounts')
  async listCalendarAccounts(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const accounts = await this.calendar.listCalendarAccounts(workspaceId, req.auth!.userId, req.auth!.role);
    return { accounts };
  }

  @RequirePermission('inbox:read')
  @Get('calendar/oauth/start')
  async startCalendarOAuth(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('provider') providerRaw?: string,
    @Query('scopePreset') scopeRaw?: string,
    @Query('ownershipScope') scopeOwnerRaw?: string,
  ) {
    const provider = providerRaw === 'MICROSOFT_CALENDAR' ? 'MICROSOFT_CALENDAR' : 'GOOGLE_CALENDAR';
    const scopePreset =
      scopeRaw === 'FREE_BUSY_ONLY' || scopeRaw === 'READ_WRITE_EVENTS' ? scopeRaw : 'READ_EVENTS';
    const ownershipScope = scopeOwnerRaw === 'WORKSPACE_SHARED' ? 'WORKSPACE_SHARED' : 'PRIVATE_USER';
    const apiBase = process.env.PUBLIC_API_URL ?? process.env.API_PUBLIC_URL ?? 'http://localhost:4000';
    return this.calendar.buildCalendarOAuthStart({
      workspaceId,
      userId: req.auth!.userId,
      provider,
      scopePreset,
      ownershipScope,
      redirectUri: `${apiBase}/api/v1/oauth/${provider.toLowerCase()}/callback`,
    });
  }

  @RequirePermission('inbox:reply')
  @Post('calendar/accounts/:accountId/sync')
  async syncCalendarAccount(
    @Param('workspaceId') workspaceId: string,
    @Param('accountId') accountId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.calendar.syncCalendarAccount(workspaceId, req.auth!.userId, req.auth!.role, accountId);
  }

  @RequirePermission('inbox:reply')
  @Post('calendar/accounts')
  async connectCalendarAccount(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        provider: z.enum(['GOOGLE_CALENDAR', 'MICROSOFT_CALENDAR']),
        displayName: z.string().min(2).max(120),
        emailAddress: z.string().email().optional(),
        ownershipScope: z.enum(['PRIVATE_USER', 'WORKSPACE_SHARED']).default('PRIVATE_USER'),
        scopePreset: z.enum(['FREE_BUSY_ONLY', 'READ_EVENTS', 'READ_WRITE_EVENTS']).default('READ_EVENTS'),
        timezone: z.string().default('Asia/Karachi'),
        credentials: z.object({ accessToken: z.string().optional(), refreshToken: z.string().optional() }).optional(),
      })
      .parse(body);

    const account = await this.calendar.connectCalendarAccount({
      workspaceId,
      userId: req.auth!.userId,
      ...data,
    });
    return { account };
  }

  @RequirePermission('inbox:reply')
  @Delete('calendar/accounts/:accountId')
  async disconnectCalendarAccount(
    @Param('workspaceId') workspaceId: string,
    @Param('accountId') accountId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.calendar.disconnectCalendarAccount(workspaceId, req.auth!.userId, accountId);
  }

  @RequirePermission('inbox:read')
  @Get('calendar/schedule')
  async getSchedule(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('range') range?: 'today' | 'tomorrow' | '7d',
    @Query('date') dateKey?: string,
  ) {
    return this.calendar.listSchedule({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      range,
      dateKey,
    });
  }

  @RequirePermission('inbox:reply')
  @Post('calendar/events')
  async upsertEvent(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        calendarAccountId: z.string().min(1),
        providerEventId: z.string().optional(),
        title: z.string().min(1).max(200),
        description: z.string().max(4000).optional(),
        location: z.string().max(300).optional(),
        meetingLink: z.string().max(500).optional(),
        startAt: z.string().datetime(),
        endAt: z.string().datetime(),
        timezone: z.string().optional(),
        organizerEmail: z.string().email().optional(),
        attendees: z.array(z.object({ email: z.string().email(), name: z.string().optional() })).default([]),
      })
      .parse(body);

    const event = await this.calendar.upsertEvent({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      ...data,
    });
    return { event };
  }

  @RequirePermission('inbox:read')
  @Get('calendar/availability')
  async getAvailability(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('date') dateKey?: string,
    @Query('duration') duration?: string,
    @Query('timezone') timezone?: string,
  ) {
    return this.calendar.findAvailabilitySlots({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      dateKey,
      durationMinutes: duration ? Number(duration) : 30,
      timezone,
    });
  }

  @RequirePermission('inbox:reply')
  @Post('calendar/proposals')
  async proposeMeeting(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        calendarAccountId: z.string().optional(),
        sourceThreadId: z.string().optional(),
        title: z.string().min(2).max(200),
        attendees: z.array(z.object({ email: z.string().email(), name: z.string().optional() })).default([]),
        proposedStartAt: z.string().datetime(),
        proposedEndAt: z.string().datetime(),
        timezone: z.string().default('Asia/Karachi'),
        location: z.string().max(300).optional(),
        notes: z.string().max(2000).optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
      .parse(body);

    return this.calendar.proposeMeeting({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      ...data,
    });
  }

  @RequirePermission('inbox:reply')
  @Post('calendar/proposals/:proposalId/approve')
  async approveMeeting(
    @Param('workspaceId') workspaceId: string,
    @Param('proposalId') proposalId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z.object({ expectedVersion: z.number().int().min(1) }).parse(body ?? {});
    return this.calendar.approveAndBookMeeting({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      proposalId,
      expectedVersion: data.expectedVersion,
    });
  }

  @RequirePermission('inbox:reply')
  @Post('calendar/proposals/:proposalId/cancel')
  async cancelMeeting(
    @Param('workspaceId') workspaceId: string,
    @Param('proposalId') proposalId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.calendar.cancelMeetingProposal(workspaceId, req.auth!.userId, proposalId);
  }

  @RequirePermission('inbox:read')
  @Get('calendar/pre-meeting-briefing')
  async getPreMeetingBriefing(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('eventId') eventId?: string,
    @Query('q') query?: string,
  ) {
    return this.calendar.getPreMeetingBriefing({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      eventId,
      query,
    });
  }

  // ============================================================================
  // EXECUTIVE EMAIL INTELLIGENCE, GUARDRAILS, SCREENER, VAULT & OFFLINE CACHE
  // ============================================================================

  @RequirePermission('inbox:read')
  @Get('executive-mail/threads/:threadId/three-line-summary')
  async getThreeLineSummary(
    @Param('workspaceId') workspaceId: string,
    @Param('threadId') threadId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.execMail.getThreeLineThreadSummary(workspaceId, req.auth!.userId, req.auth!.role, threadId);
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/waiting-on')
  async getWaitingOn(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('slaHours') slaHours?: string,
  ) {
    return this.execMail.getWaitingOnRadar(workspaceId, req.auth!.userId, req.auth!.role, slaHours ? Number(slaHours) : 24);
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/attachments')
  async listAttachments(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('threadId') threadId?: string,
  ) {
    return this.execMail.listAuthorizedAttachments(workspaceId, req.auth!.userId, req.auth!.role, threadId);
  }

  @RequirePermission('inbox:read')
  @Post('executive-mail/attachments/:attachmentId/xray')
  async askAttachmentXray(
    @Param('workspaceId') workspaceId: string,
    @Param('attachmentId') attachmentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z.object({ question: z.string().max(500).optional() }).parse(body ?? {});
    return this.execMail.analyzeAndAskAttachment({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      attachmentId,
      question: data.question,
    });
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/security-alerts')
  async getSecurityAlerts(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    return this.execMail.scanInboundSecurityAlerts(workspaceId, req.auth!.userId, req.auth!.role);
  }

  @RequirePermission('inbox:read')
  @Post('executive-mail/outbound-guardrails')
  async checkOutboundGuardrails(@Body() body: unknown) {
    const data = z
      .object({
        mode: z.enum(['NEW', 'REPLY', 'REPLY_ALL', 'FORWARD', 'DRAFT']).optional(),
        subject: z.string().optional(),
        bodyPlain: z.string(),
        to: z.array(z.string()).default([]),
        cc: z.array(z.string()).default([]),
        bcc: z.array(z.string()).default([]),
        attachmentCount: z.number().int().nonnegative().default(0),
      })
      .parse(body);

    const warnings = evaluateOutboundEmailGuardrails(data);
    return { ok: warnings.length === 0, warnings };
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/screener')
  async getSenderScreener(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    return this.execMail.getSenderScreenerQueue(workspaceId, req.auth!.userId, req.auth!.role);
  }

  @RequirePermission('inbox:reply')
  @Post('executive-mail/screener/decide')
  async decideSender(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        senderEmail: z.string().email(),
        decision: z.enum(['APPROVED', 'SCREENER_PENDING', 'MUTED_NOISE', 'BLOCKED', 'UNSUBSCRIBED']),
        reason: z.string().max(300).optional(),
      })
      .parse(body);

    return this.execMail.decideSenderGatekeeper({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      ...data,
    });
  }

  @RequirePermission('inbox:reply')
  @Post('executive-mail/screener/unsubscribe')
  async executeSafeUnsubscribe(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        senderEmail: z.string().email(),
        confirmUnsubscribe: z.boolean(),
      })
      .parse(body);

    return this.execMail.executeSafeUnsubscribe({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      ...data,
    });
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/vault')
  async getPersonalVault(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('category') category?: string,
  ) {
    return this.execMail.extractAndListVaultItems(workspaceId, req.auth!.userId, req.auth!.role, category);
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/relationship-memory')
  async getRelationshipMemory(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Query('q') query: string,
  ) {
    return this.execMail.getContactRelationshipMemory(workspaceId, req.auth!.userId, req.auth!.role, query ?? '');
  }

  @RequirePermission('inbox:reply')
  @Post('executive-mail/actions/:actionId/schedule')
  async scheduleAction(
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        sendAtIso: z.string().datetime(),
        timezone: z.string().default('Asia/Karachi'),
        expectedVersion: z.number().int().min(1),
        acknowledgeWarnings: z.boolean().optional(),
      })
      .parse(body);

    return this.execMail.scheduleCommunicationAction({
      workspaceId,
      userId: req.auth!.userId,
      actionId,
      sendAtIso: data.sendAtIso,
      timezone: data.timezone,
      expectedVersion: data.expectedVersion,
      acknowledgeWarnings: data.acknowledgeWarnings,
    });
  }

  @RequirePermission('inbox:read')
  @Get('executive-mail/offline-cache')
  async getOfflineCache(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    return this.execMail.getOfflineBriefingCache(workspaceId, req.auth!.userId);
  }

  @RequirePermission('inbox:read')
  @Post('executive-mail/offline-cache')
  async updateOfflineCache(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        optInEnabled: z.boolean(),
        ttlMinutes: z.number().int().min(15).max(1440).optional(),
      })
      .parse(body);

    return this.execMail.refreshOfflineBriefingCache({
      workspaceId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      ...data,
    });
  }

  @RequirePermission('inbox:read')
  @Delete('executive-mail/offline-cache')
  async wipeOfflineCache(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    return this.execMail.wipeOfflineBriefingCacheForUser(req.auth!.userId, workspaceId);
  }
}
