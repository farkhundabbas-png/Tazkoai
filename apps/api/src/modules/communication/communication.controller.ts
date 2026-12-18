import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Prisma, prisma } from '@tazko/database';
import { type AuthenticatedRequest } from '../../common/auth.guard.js';
import { CommunicationIntelligenceService } from './communication-intelligence.service.js';

const dnaSchema = z.object({
  channel: z.enum(['ALL', 'EMAIL', 'WHATSAPP', 'TELEGRAM', 'INSTAGRAM', 'MESSENGER', 'SMS']).default('ALL'),
  accountId: z.string().nullable().optional(),
  greetingStyle: z.string().min(1).max(80).default('Hello'),
  closingStyle: z.string().max(80).default('Best regards'),
  formality: z.enum(['CASUAL', 'FRIENDLY', 'BALANCED', 'PROFESSIONAL', 'EXECUTIVE_FORMAL']).default('PROFESSIONAL'),
  messageLength: z.enum(['VERY_SHORT', 'CONCISE', 'MODERATE', 'DETAILED']).default('CONCISE'),
  paragraphStyle: z.string().max(60).default('SHORT_PARAGRAPHS'),
  preferredLanguage: z.string().max(24).default('en'),
  codeSwitching: z.enum(['NONE', 'ALLOW_ROMAN_URDU', 'NATURAL_MIX']).default('ALLOW_ROMAN_URDU'),
  vocabularyNotes: z.string().max(400).optional(),
  emojiUsage: z.enum(['NONE', 'MINIMAL', 'MODERATE']).default('MINIMAL'),
  directness: z.string().max(40).default('DIRECT_POLITE'),
  politeness: z.string().max(40).default('HIGH'),
  commonPhrases: z.array(z.string().max(120)).max(20).default([]),
  subjectStyle: z.string().max(60).default('CLEAR_ACTIONABLE'),
  learningOptIn: z.boolean().default(false),
  approveImmediately: z.boolean().default(false),
});

const recipientSchema = z.object({
  emailOrHandle: z.string().min(2).max(180),
  displayName: z.string().min(1).max(120),
  customerId: z.string().optional(),
  category: z
    .enum([
      'SENIOR_MANAGEMENT',
      'MANAGER',
      'TEAM_MEMBER',
      'EMPLOYEE',
      'CUSTOMER',
      'VIP_CUSTOMER',
      'SUPPLIER',
      'BUSINESS_PARTNER',
      'SALES_LEAD',
      'PERSONAL_CONTACT',
      'UNKNOWN',
    ])
    .default('CUSTOMER'),
  isVip: z.boolean().default(false),
  professionalTitle: z.string().max(100).optional(),
  preferredGreeting: z.string().max(80).optional(),
  preferredLanguage: z.string().max(24).optional(),
  formality: z.string().max(40).optional(),
  responseLength: z.string().max(40).optional(),
  preferredChannel: z.string().max(30).optional(),
  restrictions: z.string().max(400).optional(),
});

const composeAiSchema = z.object({
  channel: z.string().min(2).max(30),
  instruction: z.string().min(2).max(4000),
  recipientName: z.string().optional(),
  recipientIdentifier: z.string().optional(),
  accountId: z.string().nullable().optional(),
  threadContext: z.string().optional(),
  replyToSubject: z.string().optional(),
  action: z.enum(['GENERATE', 'IMPROVE', 'SHORTEN', 'EXPAND', 'FORMALIZE', 'TRANSLATE']).optional(),
  existingDraft: z.string().optional(),
  explicitTone: z.string().optional(),
  explicitLength: z.string().optional(),
  explicitLanguage: z.string().optional(),
  // Optional multi-channel array for independent multi-channel generation!
  multiTargets: z
    .array(
      z.object({
        channel: z.string().min(2),
        recipientName: z.string().min(1),
        recipientIdentifier: z.string().optional(),
        accountId: z.string().nullable().optional(),
        instruction: z.string().min(2),
      }),
    )
    .optional(),
});

@ApiTags('communication')
@ApiBearerAuth()
@Controller('api/v1/workspaces/:workspaceId/communication')
export class CommunicationController {
  private readonly prisma = prisma;

  constructor(
    @Inject(CommunicationIntelligenceService) private readonly intel: CommunicationIntelligenceService,
  ) {}

  private async assertMember(req: AuthenticatedRequest, workspaceId: string) {
    const member = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: req.auth!.userId } },
    });
    if (!member && !req.auth?.isSuperAdmin) {
      throw new ForbiddenException('Not a member of this workspace');
    }
    return member;
  }

  // ---- Personal Communication DNA ----

  @Get('dna')
  async listDna(@Req() req: AuthenticatedRequest, @Param('workspaceId') workspaceId: string) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const profiles = await this.prisma.communicationDnaProfile.findMany({
      where: { workspaceId, userId: authReq.auth!.userId },
      orderBy: [{ channel: 'asc' }, { updatedAt: 'desc' }],
    });
    return { profiles };
  }

  @Post('dna')
  async upsertDna(@Req() req: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const parsed = dnaSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const d = parsed.data;

    const existing = await this.prisma.communicationDnaProfile.findFirst({
      where: {
        workspaceId,
        userId: authReq.auth!.userId,
        channel: d.channel,
        accountId: d.accountId ?? null,
      },
    });

    const payload = {
      greetingStyle: d.greetingStyle,
      closingStyle: d.closingStyle,
      formality: d.formality,
      messageLength: d.messageLength,
      paragraphStyle: d.paragraphStyle,
      preferredLanguage: d.preferredLanguage,
      codeSwitching: d.codeSwitching,
      vocabularyNotes: d.vocabularyNotes ?? null,
      emojiUsage: d.emojiUsage,
      directness: d.directness,
      politeness: d.politeness,
      commonPhrasesJson: d.commonPhrases as Prisma.InputJsonValue,
      subjectStyle: d.subjectStyle,
      learningOptIn: d.learningOptIn,
      status: d.approveImmediately ? 'APPROVED' : 'DRAFT',
      approvedAt: d.approveImmediately ? new Date() : null,
    };

    const profile = existing
      ? await this.prisma.communicationDnaProfile.update({ where: { id: existing.id }, data: payload })
      : await this.prisma.communicationDnaProfile.create({
          data: {
            workspaceId,
            userId: authReq.auth!.userId,
            channel: d.channel,
            accountId: d.accountId ?? null,
            ...payload,
          },
        });
    return { profile };
  }

  /**
   * Opt-in Writing Style Analyzer — uses ONLY the authenticated user's own authorized OUTBOUND sent messages!
   * Incoming untrusted emails are NEVER fed into DNA style learning (anti-poisoning / anti-injection).
   */
  @Post('dna/analyze')
  async analyzeWritingStyle(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { channel?: string; accountId?: string; optInConfirmed?: boolean },
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    if (!body.optInConfirmed) {
      throw new BadRequestException('Explicit user opt-in (optInConfirmed: true) is required to analyze sent writing samples.');
    }

    const [sentEmails, sentChats] = await Promise.all([
      this.prisma.emailMessage.findMany({
        where: {
          workspaceId,
          direction: 'OUTBOUND',
          account: { ownerUserId: authReq.auth!.userId },
          ...(body.accountId ? { accountId: body.accountId } : {}),
        },
        orderBy: { receivedAt: 'desc' },
        take: 12,
        select: { id: true, latestVisibleText: true, subject: true },
      }),
      this.prisma.message.findMany({
        where: { workspaceId, direction: 'OUTBOUND', senderUserId: authReq.auth!.userId },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { id: true, body: true },
      }),
    ]);

    const samples = [...sentEmails.map((e) => e.latestVisibleText), ...sentChats.map((c) => c.body)].filter(Boolean);
    const avgLen = samples.length > 0 ? Math.round(samples.reduce((s, t) => s + t.length, 0) / samples.length) : 140;
    const usesSalam = samples.some((t) => /\b(salam|assalam)\b/i.test(t));
    const usesDear = samples.some((t) => /\bdear\b/i.test(t));
    const usesUrduMix = samples.some((t) => /\b(aap|hai|shukriya|bhej|kar dein)\b/i.test(t));
    const usesEmoji = samples.some((t) => /[\u{1F300}-\u{1FAFF}]/u.test(t));

    return {
      analyzedSampleCount: samples.length,
      sourcePolicy: 'Analyzed strictly from your own authorized OUTBOUND sent messages (zero inbound untrusted emails included).',
      detectedPreview: {
        greetingStyle: usesDear ? 'Dear' : usesSalam ? 'Salam' : 'Hello',
        closingStyle: body.channel === 'EMAIL' ? 'Best regards' : 'Shukriya',
        formality: usesDear ? 'PROFESSIONAL' : usesSalam ? 'FRIENDLY' : 'BALANCED',
        messageLength: avgLen < 120 ? 'VERY_SHORT' : avgLen < 280 ? 'CONCISE' : 'MODERATE',
        preferredLanguage: usesUrduMix ? 'ur' : 'en',
        codeSwitching: usesUrduMix ? 'NATURAL_MIX' : 'ALLOW_ROMAN_URDU',
        emojiUsage: usesEmoji ? 'MINIMAL' : 'NONE',
        exampleMessageIds: [...sentEmails.map((e) => e.id), ...sentChats.map((c) => c.id)].slice(0, 10),
      },
    };
  }

  @Post('dna/:profileId/approve')
  async approveDna(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('profileId') profileId: string,
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const existing = await this.prisma.communicationDnaProfile.findFirst({
      where: { id: profileId, workspaceId, userId: authReq.auth!.userId },
    });
    if (!existing) throw new NotFoundException('DNA profile not found');
    const profile = await this.prisma.communicationDnaProfile.update({
      where: { id: profileId },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    return { profile };
  }

  @Delete('dna/:profileId')
  async deleteDna(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('profileId') profileId: string,
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const existing = await this.prisma.communicationDnaProfile.findFirst({
      where: { id: profileId, workspaceId, userId: authReq.auth!.userId },
    });
    if (!existing) throw new NotFoundException('DNA profile not found');
    await this.prisma.communicationDnaProfile.delete({ where: { id: profileId } });
    return { deleted: true, profileId };
  }

  // ---- Recipient Relationship Intelligence ----

  @Get('recipients')
  async listRecipients(@Req() req: AuthenticatedRequest, @Param('workspaceId') workspaceId: string) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const recipients = await this.prisma.recipientProfile.findMany({
      where: { workspaceId },
      orderBy: [{ isVip: 'desc' }, { updatedAt: 'desc' }],
    });
    return { recipients };
  }

  @Post('recipients')
  async upsertRecipient(@Req() req: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const parsed = recipientSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const d = parsed.data;
    const key = d.emailOrHandle.toLowerCase().trim();
    const recipient = await this.prisma.recipientProfile.upsert({
      where: { workspaceId_emailOrHandle: { workspaceId, emailOrHandle: key } },
      create: {
        workspaceId,
        emailOrHandle: key,
        displayName: d.displayName,
        customerId: d.customerId ?? null,
        category: d.category,
        isVip: d.isVip || d.category === 'SENIOR_MANAGEMENT' || d.category === 'VIP_CUSTOMER',
        professionalTitle: d.professionalTitle ?? null,
        preferredGreeting: d.preferredGreeting ?? null,
        preferredLanguage: d.preferredLanguage ?? null,
        formality: d.formality ?? null,
        responseLength: d.responseLength ?? null,
        preferredChannel: d.preferredChannel ?? null,
        restrictions: d.restrictions ?? null,
        categoryApproved: true,
      },
      update: {
        displayName: d.displayName,
        category: d.category,
        isVip: d.isVip || d.category === 'SENIOR_MANAGEMENT' || d.category === 'VIP_CUSTOMER',
        professionalTitle: d.professionalTitle ?? null,
        preferredGreeting: d.preferredGreeting ?? null,
        preferredLanguage: d.preferredLanguage ?? null,
        formality: d.formality ?? null,
        responseLength: d.responseLength ?? null,
        preferredChannel: d.preferredChannel ?? null,
        restrictions: d.restrictions ?? null,
        categoryApproved: true,
      },
    });
    return { recipient };
  }

  @Delete('recipients/:recipientId')
  async deleteRecipient(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('recipientId') recipientId: string,
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    await this.prisma.recipientProfile.deleteMany({ where: { id: recipientId, workspaceId } });
    return { deleted: true, recipientId };
  }

  // ---- Channel-Aware AI Composition & Multi-Channel Drafting ----

  @Post('compose-ai')
  async composeAi(@Req() req: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const parsed = composeAiSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const d = parsed.data;

    if (d.multiTargets && d.multiTargets.length > 0) {
      const drafts = await Promise.all(
        d.multiTargets.map((t) =>
          this.intel.generateChannelDraft({
            workspaceId,
            userId: authReq.auth!.userId,
            channel: t.channel,
            instruction: t.instruction,
            recipientName: t.recipientName,
            recipientIdentifier: t.recipientIdentifier,
            accountId: t.accountId,
            explicitTone: d.explicitTone,
            explicitLength: d.explicitLength,
            explicitLanguage: d.explicitLanguage,
          }),
        ),
      );
      return { multiChannel: true, drafts };
    }

    const draft = await this.intel.generateChannelDraft({
      workspaceId,
      userId: authReq.auth!.userId,
      channel: d.channel,
      instruction: d.instruction,
      recipientName: d.recipientName,
      recipientIdentifier: d.recipientIdentifier,
      accountId: d.accountId,
      threadContext: d.threadContext,
      replyToSubject: d.replyToSubject,
      action: d.action,
      existingDraft: d.existingDraft,
      explicitTone: d.explicitTone,
      explicitLength: d.explicitLength,
      explicitLanguage: d.explicitLanguage,
    });
    return { multiChannel: false, draft };
  }

  // ---- Hierarchical 3-Level Intelligence Briefings & Topic Search ----

  @Get('briefing/overall')
  async overallBriefing(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Query('days') days?: string,
  ) {
    const authReq = req;
    const member = await this.assertMember(authReq, workspaceId);
    const numDays = Math.min(Math.max(Number(days || 7), 1), 90);
    return this.intel.getOverallBriefing({
      workspaceId,
      userId: authReq.auth!.userId,
      role: member?.role,
      dateFrom: new Date(Date.now() - numDays * 24 * 60 * 60 * 1000),
    });
  }

  @Get('briefing/channel')
  async channelBriefing(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Query('channel') channel?: string,
    @Query('accountId') accountId?: string,
    @Query('accountQuery') accountQuery?: string,
  ) {
    const authReq = req;
    const member = await this.assertMember(authReq, workspaceId);
    return this.intel.getChannelOrAccountBriefing({
      workspaceId,
      userId: authReq.auth!.userId,
      role: member?.role,
      channel,
      accountId,
      accountQuery,
    });
  }

  @Get('search')
  async searchCommunications(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Query('q') q?: string,
    @Query('channel') channel?: string,
    @Query('accountId') accountId?: string,
    @Query('priority') priority?: string,
  ) {
    const authReq = req;
    const member = await this.assertMember(authReq, workspaceId);
    if (!q?.trim()) throw new BadRequestException('Search query q is required');
    return this.intel.searchCommunications({
      workspaceId,
      userId: authReq.auth!.userId,
      role: member?.role,
      query: q,
      channel,
      accountId,
      priority,
    });
  }

  // ---- User-Controlled Daily Briefing Preferences ----

  @Get('briefing-preferences')
  async getBriefingPreferences(@Req() req: AuthenticatedRequest, @Param('workspaceId') workspaceId: string) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const pref = await this.prisma.dailyBriefingPreference.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: authReq.auth!.userId } },
    });
    return {
      preferences: pref ?? {
        morningTime: '08:30',
        eveningTime: '18:00',
        timezone: 'Asia/Karachi',
        enabledChannelsJson: ['EMAIL', 'WHATSAPP', 'TELEGRAM', 'WEBCHAT'],
        enabledAccountIdsJson: [],
        vipContactsJson: [],
        trackedProjectsJson: [],
        preferredLanguage: 'ur',
        summaryLength: 'CONCISE',
        spokenBriefingEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        isEnabled: true,
      },
    };
  }

  @Patch('briefing-preferences')
  async saveBriefingPreferences(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const pref = await this.prisma.dailyBriefingPreference.upsert({
      where: { workspaceId_userId: { workspaceId, userId: authReq.auth!.userId } },
      create: {
        workspaceId,
        userId: authReq.auth!.userId,
        morningTime: typeof body.morningTime === 'string' ? body.morningTime : '08:30',
        eveningTime: typeof body.eveningTime === 'string' ? body.eveningTime : '18:00',
        timezone: typeof body.timezone === 'string' ? body.timezone : 'Asia/Karachi',
        enabledChannelsJson: (Array.isArray(body.enabledChannels) ? body.enabledChannels : ['EMAIL', 'WHATSAPP', 'TELEGRAM']) as Prisma.InputJsonValue,
        enabledAccountIdsJson: (Array.isArray(body.enabledAccountIds) ? body.enabledAccountIds : []) as Prisma.InputJsonValue,
        vipContactsJson: (Array.isArray(body.vipContacts) ? body.vipContacts : []) as Prisma.InputJsonValue,
        trackedProjectsJson: (Array.isArray(body.trackedProjects) ? body.trackedProjects : []) as Prisma.InputJsonValue,
        preferredLanguage: typeof body.preferredLanguage === 'string' ? body.preferredLanguage : 'ur',
        summaryLength: typeof body.summaryLength === 'string' ? body.summaryLength : 'CONCISE',
        spokenBriefingEnabled: typeof body.spokenBriefingEnabled === 'boolean' ? body.spokenBriefingEnabled : true,
        quietHoursStart: typeof body.quietHoursStart === 'string' ? body.quietHoursStart : '22:00',
        quietHoursEnd: typeof body.quietHoursEnd === 'string' ? body.quietHoursEnd : '07:00',
        isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : true,
      },
      update: {
        ...(typeof body.morningTime === 'string' ? { morningTime: body.morningTime } : {}),
        ...(typeof body.eveningTime === 'string' ? { eveningTime: body.eveningTime } : {}),
        ...(typeof body.timezone === 'string' ? { timezone: body.timezone } : {}),
        ...(Array.isArray(body.enabledChannels) ? { enabledChannelsJson: body.enabledChannels as Prisma.InputJsonValue } : {}),
        ...(Array.isArray(body.enabledAccountIds) ? { enabledAccountIdsJson: body.enabledAccountIds as Prisma.InputJsonValue } : {}),
        ...(Array.isArray(body.vipContacts) ? { vipContactsJson: body.vipContacts as Prisma.InputJsonValue } : {}),
        ...(Array.isArray(body.trackedProjects) ? { trackedProjectsJson: body.trackedProjects as Prisma.InputJsonValue } : {}),
        ...(typeof body.preferredLanguage === 'string' ? { preferredLanguage: body.preferredLanguage } : {}),
        ...(typeof body.summaryLength === 'string' ? { summaryLength: body.summaryLength } : {}),
        ...(typeof body.spokenBriefingEnabled === 'boolean' ? { spokenBriefingEnabled: body.spokenBriefingEnabled } : {}),
        ...(typeof body.quietHoursStart === 'string' ? { quietHoursStart: body.quietHoursStart } : {}),
        ...(typeof body.quietHoursEnd === 'string' ? { quietHoursEnd: body.quietHoursEnd } : {}),
        ...(typeof body.isEnabled === 'boolean' ? { isEnabled: body.isEnabled } : {}),
      },
    });
    return { preferences: pref };
  }

  // ---- Persistent Intelligent Communication Action Queue & Batch Drafting ----

  @Get('actions')
  async listActions(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const items = await this.prisma.communicationActionItem.findMany({
      where: {
        workspaceId,
        userId: authReq.auth!.userId,
        ...(status ? { status: status.toUpperCase() } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    return { items };
  }

  @Post('actions/batch-draft')
  async batchDraft(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { targets: Array<{ kind: 'email_thread' | 'conversation'; id: string; instruction?: string }>; sessionId?: string },
  ) {
    const authReq = req;
    const member = await this.assertMember(authReq, workspaceId);
    if (!Array.isArray(body.targets) || body.targets.length === 0) {
      throw new BadRequestException('At least one communication target is required');
    }
    return this.intel.createBatchReplyDrafts({
      workspaceId,
      userId: authReq.auth!.userId,
      role: member?.role,
      sessionId: body.sessionId,
      targets: body.targets,
    });
  }

  /**
   * Editing a draft (via UI or Voice) automatically INVALIDATES any prior approval!
   */
  @Patch('actions/:actionId')
  async updateActionDraft(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
    @Body() body: { subject?: string; bodyPlain?: string; recipientAddress?: string; accountId?: string },
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const existing = await this.prisma.communicationActionItem.findFirst({
      where: { id: actionId, workspaceId, userId: authReq.auth!.userId },
    });
    if (!existing) throw new NotFoundException('Action item not found');
    if (existing.status === 'SENT') {
      throw new BadRequestException('Cannot edit an already sent message');
    }

    const materialChange =
      (typeof body.subject === 'string' && body.subject !== existing.subject) ||
      (typeof body.bodyPlain === 'string' && body.bodyPlain !== existing.bodyPlain) ||
      (typeof body.recipientAddress === 'string' && body.recipientAddress !== existing.recipientAddress) ||
      (typeof body.accountId === 'string' && body.accountId !== existing.accountId);

    const updated = await this.prisma.communicationActionItem.update({
      where: { id: actionId },
      data: {
        ...(typeof body.subject === 'string' ? { subject: body.subject } : {}),
        ...(typeof body.bodyPlain === 'string' ? { bodyPlain: body.bodyPlain } : {}),
        ...(typeof body.recipientAddress === 'string' ? { recipientAddress: body.recipientAddress } : {}),
        ...(typeof body.accountId === 'string' ? { accountId: body.accountId } : {}),
        ...(materialChange ? { version: { increment: 1 } } : {}),
        ...(materialChange && existing.status === 'APPROVED'
          ? { status: 'PENDING_REVIEW', approvedAt: null, approvalInvalidatedAt: new Date() }
          : {}),
      },
    });
    if (materialChange) {
      await this.prisma.voiceApprovalChallenge.updateMany({
        where: { actionId, status: 'ACTIVE' },
        data: { status: 'INVALIDATED', invalidatedReason: 'Draft edited after challenge creation' },
      });
    }
    return { action: updated, approvalInvalidated: Boolean(materialChange && existing.status === 'APPROVED') };
  }

  @Post('actions/:actionId/approve')
  async approveAction(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
    @Body() body?: { expectedVersion?: number },
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const existing = await this.prisma.communicationActionItem.findFirst({
      where: { id: actionId, workspaceId, userId: authReq.auth!.userId },
    });
    if (!existing) throw new NotFoundException('Action item not found');
    if (existing.status === 'SENT' || existing.status === 'SANDBOX_SIMULATED') return { action: existing };
    if (existing.status === 'CANCELLED') {
      throw new ForbiddenException('Cannot approve a cancelled draft');
    }
    if (existing.expiresAt && existing.expiresAt.getTime() < Date.now()) {
      throw new ForbiddenException('Draft authorization expired — please recreate or refresh the draft');
    }
    if (typeof body?.expectedVersion === 'number' && existing.version !== body.expectedVersion) {
      throw new ForbiddenException(
        `Draft version mismatch (expected v${body.expectedVersion}, current v${existing.version}) — please review the updated draft first`,
      );
    }
    const updated = await this.prisma.communicationActionItem.update({
      where: { id: actionId },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    return { action: updated };
  }

  @Post('actions/:actionId/execute')
  async executeAction(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
    @Body() body?: { expectedVersion?: number; acknowledgeWarnings?: boolean },
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    return this.intel.executeActionItem({
      workspaceId,
      userId: authReq.auth!.userId,
      actionId,
      expectedVersion: typeof body?.expectedVersion === 'number' ? body.expectedVersion : undefined,
      acknowledgeWarnings: Boolean(body?.acknowledgeWarnings),
    });
  }

  @Post('actions/execute-batch')
  async executeBatch(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { actionIds: string[] },
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const results: Array<{ actionId: string; ok: boolean; status: string; error?: string | null }> = [];
    for (const actionId of (body.actionIds ?? []).slice(0, 15)) {
      try {
        const res = await this.intel.executeActionItem({ workspaceId, userId: authReq.auth!.userId, actionId });
        results.push({
          actionId,
          ok: res.ok,
          status: res.action.status,
          error: res.action.errorMessage,
        });
      } catch (err) {
        results.push({
          actionId,
          ok: false,
          status: 'FAILED',
          error: err instanceof Error ? err.message : 'Execution rejected',
        });
      }
    }
    return {
      total: results.length,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }

  @Post('actions/:actionId/cancel')
  async cancelAction(
    @Req() req: AuthenticatedRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('actionId') actionId: string,
  ) {
    const authReq = req;
    await this.assertMember(authReq, workspaceId);
    const existing = await this.prisma.communicationActionItem.findFirst({
      where: { id: actionId, workspaceId, userId: authReq.auth!.userId },
    });
    if (!existing) throw new NotFoundException('Action item not found');
    const updated = await this.prisma.communicationActionItem.update({
      where: { id: actionId },
      data: { status: 'CANCELLED' },
    });
    await this.prisma.voiceApprovalChallenge.updateMany({
      where: { actionId, status: 'ACTIVE' },
      data: { status: 'INVALIDATED', invalidatedReason: 'Draft cancelled' },
    });
    return { action: updated };
  }
}
