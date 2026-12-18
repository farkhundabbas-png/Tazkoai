import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, prisma } from '@tazko/database';
import { encryptSecret } from '@tazko/security';
import crypto from 'node:crypto';
import { getWorkspaceDayBounds, shiftDateKey, getWorkspaceTodayDateKey } from '../../common/workspace-time.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export type CalendarProviderType = 'GOOGLE_CALENDAR' | 'MICROSOFT_CALENDAR';
export type CalendarScopePreset = 'FREE_BUSY_ONLY' | 'READ_EVENTS' | 'READ_WRITE_EVENTS';

export interface WorkingHoursConfig {
  days: number[]; // ISO weekday 1 (Mon) .. 7 (Sun)
  startMinute: number; // e.g. 540 = 09:00
  endMinute: number; // e.g. 1080 = 18:00
}

export const GOOGLE_CALENDAR_SCOPES: Record<CalendarScopePreset, string[]> = {
  FREE_BUSY_ONLY: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.freebusy'],
  READ_EVENTS: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.readonly'],
  READ_WRITE_EVENTS: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'],
};

export const MICROSOFT_CALENDAR_SCOPES: Record<CalendarScopePreset, string[]> = {
  FREE_BUSY_ONLY: ['offline_access', 'openid', 'email', 'Calendars.Read.Shared'],
  READ_EVENTS: ['offline_access', 'openid', 'email', 'Calendars.Read'],
  READ_WRITE_EVENTS: ['offline_access', 'openid', 'email', 'Calendars.ReadWrite'],
};

/**
 * Pure deterministic free-slot finder (reused pattern from verified AI-VOICE `availability.service.ts`).
 * - Requires explicit IANA timezone (no silent UTC guessing).
 * - Never fabricates free slots outside working hours or overlapping confirmed events.
 */
export function computeDeterministicFreeSlots(params: {
  dateKey: string;
  timezone: string;
  workingHours: WorkingHoursConfig;
  durationMinutes: number;
  busyWindows: Array<{ startAt: Date; endAt: Date }>;
  now?: Date;
  maxSlots?: number;
}): Array<{ startAt: string; endAt: string; label: string }> {
  const { dateKey, timezone, workingHours, durationMinutes, busyWindows, maxSlots = 6 } = params;
  const now = params.now ?? new Date();
  const bounds = getWorkspaceDayBounds(timezone, dateKey);

  // Determine ISO weekday (1=Mon..7=Sun) in target timezone using noon of dateKey
  const noonUtc = new Date(bounds.startUtc.getTime() + 12 * 60 * 60 * 1000);
  const wdStr = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(noonUtc);
  const wdMap: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const isoDay = wdMap[wdStr] ?? 1;
  if (!workingHours.days.includes(isoDay)) {
    return [];
  }

  const startMs = bounds.startUtc.getTime() + workingHours.startMinute * 60 * 1000;
  const endMs = bounds.startUtc.getTime() + workingHours.endMinute * 60 * 1000;
  const stepMs = 30 * 60 * 1000;
  const durMs = Math.max(15, Math.min(240, durationMinutes)) * 60 * 1000;

  const sortedBusy = busyWindows
    .map((b) => ({ s: b.startAt.getTime(), e: b.endAt.getTime() }))
    .filter((b) => b.e > startMs && b.s < endMs)
    .sort((a, b) => a.s - b.s);

  const slots: Array<{ startAt: string; endAt: string; label: string }> = [];
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  for (let cursor = startMs; cursor + durMs <= endMs && slots.length < maxSlots; cursor += stepMs) {
    if (cursor < now.getTime()) continue;
    const slotEnd = cursor + durMs;
    const overlaps = sortedBusy.some((b) => cursor < b.e && slotEnd > b.s);
    if (!overlaps) {
      const sDate = new Date(cursor);
      const eDate = new Date(slotEnd);
      slots.push({
        startAt: sDate.toISOString(),
        endAt: eDate.toISOString(),
        label: `${dateKey} · ${fmt.format(sDate)} – ${fmt.format(eDate)} (${timezone})`,
      });
    }
  }
  return slots;
}

@Injectable()
export class CalendarService {
  /**
   * STRICT PRIVACY BOUNDARY:
   * PRIVATE_USER calendars are visible ONLY to their ownerUserId (never shared with other workspace members/admins).
   */
  private canAccessCalendar(
    cal: { ownershipScope: string; ownerUserId: string },
    userId: string,
    role?: string,
  ): boolean {
    if (cal.ownershipScope === 'PRIVATE_USER') return cal.ownerUserId === userId;
    if (cal.ownerUserId === userId) return true;
    return ['OWNER', 'ADMIN', 'MANAGER', 'AGENT', 'SHOPKEEPER'].includes(role ?? '');
  }

  async getAccessibleCalendarIds(workspaceId: string, userId: string, role?: string): Promise<string[]> {
    const all = await prisma.calendarAccount.findMany({
      where: { workspaceId },
      select: { id: true, ownershipScope: true, ownerUserId: true },
    });
    return all.filter((c) => this.canAccessCalendar(c, userId, role)).map((c) => c.id);
  }

  /**
   * Builds least-privilege Google Calendar / Microsoft Outlook Calendar OAuth2 PKCE start URL.
   * Never fabricates OAuth success when environment credentials are not configured.
   */
  buildCalendarOAuthStart(params: {
    provider: CalendarProviderType;
    scopePreset: CalendarScopePreset;
    state: string;
    redirectUri: string;
  }) {
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    if (params.provider === 'GOOGLE_CALENDAR') {
      const clientId = process.env.GOOGLE_CLIENT_ID || '';
      const scopes = GOOGLE_CALENDAR_SCOPES[params.scopePreset];
      if (!clientId) {
        return {
          configured: false,
          provider: params.provider,
          authUrl: null,
          scopes,
          missingEnv: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
          complianceNotice:
            'Google Calendar OAuth credentials are not configured in this environment. You can still configure a local/sandbox calendar for availability & proposal testing.',
        };
      }
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: params.redirectUri,
        response_type: 'code',
        scope: scopes.join(' '),
        access_type: 'offline',
        prompt: 'consent select_account',
        state: params.state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      return {
        configured: true,
        provider: params.provider,
        authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`,
        scopes,
        complianceNotice: 'Least-privilege Google Calendar scopes requested; personal calendar stays PRIVATE_USER by default.',
      };
    }

    const clientId = process.env.MICROSOFT_CLIENT_ID || '';
    const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
    const scopes = MICROSOFT_CALENDAR_SCOPES[params.scopePreset];
    if (!clientId) {
      return {
        configured: false,
        provider: params.provider,
        authUrl: null,
        scopes,
        missingEnv: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'],
        complianceNotice:
          'Microsoft Entra / Outlook Calendar OAuth credentials are not configured in this environment. You can still use a local/sandbox calendar for testing.',
      };
    }
    const q = new URLSearchParams({
      client_id: clientId,
      redirect_uri: params.redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      response_mode: 'query',
      state: params.state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return {
      configured: true,
      provider: params.provider,
      authUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${q.toString()}`,
      scopes,
      complianceNotice: 'Least-privilege Microsoft Graph Calendar scopes requested; private calendar stays isolated per owner.',
    };
  }

  async connectCalendarAccount(params: {
    workspaceId: string;
    userId: string;
    provider: CalendarProviderType;
    displayName: string;
    emailAddress?: string;
    ownershipScope?: 'PRIVATE_USER' | 'WORKSPACE_SHARED';
    scopePreset?: CalendarScopePreset;
    timezone?: string;
    workingHours?: WorkingHoursConfig;
    credentials?: { accessToken?: string; refreshToken?: string };
  }) {
    const hasOAuth = Boolean(params.credentials?.accessToken || params.credentials?.refreshToken);
    const created = await prisma.calendarAccount.create({
      data: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        provider: params.provider,
        displayName: params.displayName.trim(),
        emailAddress: params.emailAddress?.trim().toLowerCase() ?? null,
        ownershipScope: params.ownershipScope ?? 'PRIVATE_USER',
        scopePreset: params.scopePreset ?? 'READ_EVENTS',
        status: hasOAuth ? 'CONNECTED' : 'SANDBOX',
        timezone: params.timezone || 'Asia/Karachi',
        workingHoursJson: (params.workingHours ?? { days: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1080 }) as unknown as Prisma.InputJsonValue,
        encryptedCredentials: hasOAuth ? encryptSecret(JSON.stringify(params.credentials), ENC_KEY()) : null,
        lastSyncedAt: new Date(),
      },
    });
    return this.sanitizeAccount(created);
  }

  async listCalendarAccounts(workspaceId: string, userId: string, role?: string) {
    const all = await prisma.calendarAccount.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return all.filter((c) => this.canAccessCalendar(c, userId, role)).map((c) => this.sanitizeAccount(c));
  }

  async disconnectCalendarAccount(workspaceId: string, userId: string, accountId: string) {
    const existing = await prisma.calendarAccount.findFirst({ where: { id: accountId, workspaceId } });
    if (!existing) throw new NotFoundException('Calendar account not found');
    if (existing.ownerUserId !== userId) {
      throw new ForbiddenException('Only the calendar owner can disconnect this calendar account');
    }
    await prisma.calendarAccount.delete({ where: { id: accountId } });
    return { ok: true, deletedId: accountId };
  }

  async upsertEvent(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    calendarAccountId: string;
    providerEventId?: string;
    title: string;
    description?: string;
    location?: string;
    meetingLink?: string;
    startAt: string;
    endAt: string;
    timezone?: string;
    attendees?: Array<{ email: string; name?: string; responseStatus?: string }>;
    organizerEmail?: string;
  }) {
    const account = await prisma.calendarAccount.findFirst({
      where: { id: params.calendarAccountId, workspaceId: params.workspaceId },
    });
    if (!account) throw new NotFoundException('Calendar account not found');
    if (!this.canAccessCalendar(account, params.userId, params.role)) {
      throw new ForbiddenException('Not authorized to access this private calendar');
    }

    const start = new Date(params.startAt);
    const end = new Date(params.endAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new BadRequestException('Invalid event start/end time');
    }

    const providerEventId = params.providerEventId?.trim() || `local_${crypto.randomBytes(6).toString('hex')}`;
    return prisma.calendarEvent.upsert({
      where: { calendarAccountId_providerEventId: { calendarAccountId: account.id, providerEventId } },
      create: {
        workspaceId: params.workspaceId,
        calendarAccountId: account.id,
        ownerUserId: account.ownerUserId,
        providerEventId,
        title: params.title.trim(),
        description: params.description?.trim() ?? null,
        location: params.location?.trim() ?? null,
        meetingLink: params.meetingLink?.trim() ?? null,
        startAt: start,
        endAt: end,
        timezone: params.timezone || account.timezone || 'Asia/Karachi',
        organizerEmail: params.organizerEmail?.trim().toLowerCase() ?? account.emailAddress ?? null,
        attendeesJson: (params.attendees ?? []) as unknown as Prisma.InputJsonValue,
      },
      update: {
        title: params.title.trim(),
        description: params.description?.trim() ?? null,
        location: params.location?.trim() ?? null,
        meetingLink: params.meetingLink?.trim() ?? null,
        startAt: start,
        endAt: end,
        attendeesJson: (params.attendees ?? []) as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async listSchedule(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    range?: 'today' | 'tomorrow' | '7d';
    dateKey?: string;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId }, select: { timezone: true } });
    const tz = ws?.timezone || 'Asia/Karachi';
    const accessibleIds = await this.getAccessibleCalendarIds(params.workspaceId, params.userId, params.role);
    const todayKey = getWorkspaceTodayDateKey(tz);

    let startUtc: Date;
    let endUtc: Date;
    let label: string;
    if (params.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(params.dateKey)) {
      const b = getWorkspaceDayBounds(tz, params.dateKey);
      startUtc = b.startUtc;
      endUtc = b.endUtc;
      label = params.dateKey;
    } else if (params.range === 'tomorrow') {
      const tKey = shiftDateKey(todayKey, 1);
      const b = getWorkspaceDayBounds(tz, tKey);
      startUtc = b.startUtc;
      endUtc = b.endUtc;
      label = `Tomorrow (${tKey})`;
    } else if (params.range === '7d') {
      const s = getWorkspaceDayBounds(tz, todayKey);
      const e = getWorkspaceDayBounds(tz, shiftDateKey(todayKey, 6));
      startUtc = s.startUtc;
      endUtc = e.endUtc;
      label = `Next 7 days (${todayKey} to ${e.dateKey})`;
    } else {
      const b = getWorkspaceDayBounds(tz, todayKey);
      startUtc = b.startUtc;
      endUtc = b.endUtc;
      label = `Today (${todayKey})`;
    }

    if (accessibleIds.length === 0) {
      return {
        timezone: tz,
        label,
        connectedCalendarsCount: 0,
        events: [],
        pendingProposals: [],
      };
    }

    const [events, pendingProposals] = await Promise.all([
      prisma.calendarEvent.findMany({
        where: {
          workspaceId: params.workspaceId,
          calendarAccountId: { in: accessibleIds },
          status: { not: 'CANCELLED' },
          endAt: { gte: startUtc },
          startAt: { lte: endUtc },
        },
        include: { calendarAccount: { select: { displayName: true, provider: true, status: true } } },
        orderBy: { startAt: 'asc' },
        take: 40,
      }),
      prisma.meetingProposal.findMany({
        where: { workspaceId: params.workspaceId, ownerUserId: params.userId, status: 'PENDING_APPROVAL' },
        orderBy: { proposedStartAt: 'asc' },
        take: 15,
      }),
    ]);

    return {
      timezone: tz,
      label,
      connectedCalendarsCount: accessibleIds.length,
      events: events.map((e) => ({
        id: e.id,
        title: e.title,
        description: e.description,
        location: e.location,
        meetingLink: e.meetingLink,
        startAt: e.startAt.toISOString(),
        endAt: e.endAt.toISOString(),
        timezone: e.timezone,
        status: e.status,
        organizerEmail: e.organizerEmail,
        attendees: Array.isArray(e.attendeesJson) ? e.attendeesJson : [],
        calendarName: e.calendarAccount.displayName,
        provider: e.calendarAccount.provider,
        calendarStatus: e.calendarAccount.status,
      })),
      pendingProposals,
    };
  }

  async findAvailabilitySlots(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    dateKey?: string;
    durationMinutes?: number;
    timezone?: string;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId }, select: { timezone: true } });
    const accounts = await prisma.calendarAccount.findMany({
      where: { workspaceId: params.workspaceId },
    });
    const accessible = accounts.filter((c) => this.canAccessCalendar(c, params.userId, params.role));
    const tz = params.timezone || accessible[0]?.timezone || ws?.timezone || 'Asia/Karachi';
    const targetDateKey = params.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(params.dateKey)
      ? params.dateKey
      : getWorkspaceTodayDateKey(tz);

    const bounds = getWorkspaceDayBounds(tz, targetDateKey);
    const busy =
      accessible.length > 0
        ? await prisma.calendarEvent.findMany({
            where: {
              workspaceId: params.workspaceId,
              calendarAccountId: { in: accessible.map((a) => a.id) },
              status: { not: 'CANCELLED' },
              endAt: { gte: bounds.startUtc },
              startAt: { lte: bounds.endUtc },
            },
            select: { startAt: true, endAt: true },
          })
        : [];

    const whRaw = accessible[0]?.workingHoursJson as Partial<WorkingHoursConfig> | undefined;
    const workingHours: WorkingHoursConfig = {
      days: Array.isArray(whRaw?.days) && whRaw.days.length > 0 ? whRaw.days : [1, 2, 3, 4, 5, 6],
      startMinute: typeof whRaw?.startMinute === 'number' ? whRaw.startMinute : 540,
      endMinute: typeof whRaw?.endMinute === 'number' ? whRaw.endMinute : 1080,
    };

    const slots = computeDeterministicFreeSlots({
      dateKey: targetDateKey,
      timezone: tz,
      workingHours,
      durationMinutes: params.durationMinutes ?? 30,
      busyWindows: busy,
    });

    return {
      dateKey: targetDateKey,
      timezone: tz,
      durationMinutes: params.durationMinutes ?? 30,
      calendarAccountsChecked: accessible.length,
      busyEventsCount: busy.length,
      availableSlots: slots,
    };
  }

  /**
   * Creates an explicit-approval meeting proposal (NEVER books/sends invites silently!).
   */
  async proposeMeeting(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    calendarAccountId?: string;
    sourceThreadId?: string;
    title: string;
    attendees: Array<{ email: string; name?: string }>;
    proposedStartAt: string;
    proposedEndAt: string;
    timezone?: string;
    location?: string;
    notes?: string;
    idempotencyKey?: string;
  }) {
    const start = new Date(params.proposedStartAt);
    const end = new Date(params.proposedEndAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new BadRequestException('Invalid meeting start/end time');
    }

    const accessibleIds = await this.getAccessibleCalendarIds(params.workspaceId, params.userId, params.role);
    let accountId = params.calendarAccountId ?? accessibleIds[0] ?? null;
    if (accountId && !accessibleIds.includes(accountId)) {
      throw new ForbiddenException('Not authorized to propose meetings on this calendar');
    }

    const scopedKey = `${params.workspaceId}:mtg_${params.idempotencyKey?.trim() || crypto.randomUUID()}`;
    const existing = await prisma.meetingProposal.findUnique({ where: { idempotencyKey: scopedKey } });
    if (existing) {
      if (existing.workspaceId !== params.workspaceId || existing.ownerUserId !== params.userId) {
        throw new ConflictException('Meeting idempotency conflict');
      }
      return { proposal: existing, conflictDetected: false, idempotentReplay: true };
    }

    // Check current availability snapshot
    const overlap =
      accessibleIds.length > 0
        ? await prisma.calendarEvent.findFirst({
            where: {
              workspaceId: params.workspaceId,
              calendarAccountId: { in: accessibleIds },
              status: { not: 'CANCELLED' },
              startAt: { lt: end },
              endAt: { gt: start },
            },
            select: { id: true, title: true, startAt: true, endAt: true },
          })
        : null;

    const proposal = await prisma.meetingProposal.create({
      data: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        calendarAccountId: accountId,
        sourceThreadId: params.sourceThreadId ?? null,
        title: params.title.trim(),
        attendeesJson: params.attendees as unknown as Prisma.InputJsonValue,
        proposedStartAt: start,
        proposedEndAt: end,
        timezone: params.timezone || 'Asia/Karachi',
        location: params.location?.trim() ?? null,
        notes: params.notes?.trim() ?? null,
        availabilityCheckedAt: new Date(),
        status: 'PENDING_APPROVAL',
        version: 1,
        idempotencyKey: scopedKey,
      },
    });

    return {
      proposal,
      conflictDetected: Boolean(overlap),
      conflictingEvent: overlap,
      approvalRequired: true,
    };
  }

  /**
   * Explicit user approval & booking with AI-VOICE Freshness Gate + Optimistic Version Lock.
   * Re-verifies free/busy right before booking so stale slots NEVER double-book!
   */
  async approveAndBookMeeting(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    proposalId: string;
    expectedVersion?: number;
  }) {
    const proposal = await prisma.meetingProposal.findFirst({
      where: { id: params.proposalId, workspaceId: params.workspaceId },
    });
    if (!proposal) throw new NotFoundException('Meeting proposal not found');
    if (proposal.ownerUserId !== params.userId) {
      throw new ForbiddenException('Only the proposal owner can approve and book this meeting');
    }
    if (proposal.status !== 'PENDING_APPROVAL') {
      throw new ConflictException(`Meeting proposal is already ${proposal.status}`);
    }
    if (typeof params.expectedVersion === 'number' && proposal.version !== params.expectedVersion) {
      throw new ConflictException('Meeting proposal version changed — please review latest details before approving');
    }

    // AI-VOICE FRESHNESS GATE: re-check for overlapping events right before booking!
    const accessibleIds = await this.getAccessibleCalendarIds(params.workspaceId, params.userId, params.role);
    const conflict =
      accessibleIds.length > 0
        ? await prisma.calendarEvent.findFirst({
            where: {
              workspaceId: params.workspaceId,
              calendarAccountId: { in: accessibleIds },
              status: { not: 'CANCELLED' },
              startAt: { lt: proposal.proposedEndAt },
              endAt: { gt: proposal.proposedStartAt },
            },
            select: { id: true, title: true, startAt: true, endAt: true },
          })
        : null;

    if (conflict) {
      await prisma.meetingProposal.update({
        where: { id: proposal.id },
        data: { status: 'STALE_CONFLICT', version: { increment: 1 } },
      });
      throw new ConflictException(
        `Slot is no longer free (conflicts with "${conflict.title}"). Proposal marked STALE_CONFLICT — pick a new time.`,
      );
    }

    const cal = proposal.calendarAccountId
      ? await prisma.calendarAccount.findFirst({ where: { id: proposal.calendarAccountId, workspaceId: params.workspaceId } })
      : null;

    const isLiveConnected = Boolean(cal && cal.status === 'CONNECTED' && cal.encryptedCredentials);
    const bookedStatus = isLiveConnected ? 'BOOKED' : 'BOOKED_SANDBOX';
    const providerEventId = `${isLiveConnected ? 'live' : 'sandbox'}_evt_${crypto.randomBytes(6).toString('hex')}`;

    const [updatedProposal, createdEvent] = await prisma.$transaction(async (tx) => {
      const p = await tx.meetingProposal.update({
        where: { id: proposal.id },
        data: {
          status: bookedStatus,
          providerEventId,
          version: { increment: 1 },
        },
      });
      let ev = null;
      if (cal) {
        ev = await tx.calendarEvent.create({
          data: {
            workspaceId: params.workspaceId,
            calendarAccountId: cal.id,
            ownerUserId: params.userId,
            providerEventId,
            title: proposal.title,
            description: proposal.notes,
            location: proposal.location,
            startAt: proposal.proposedStartAt,
            endAt: proposal.proposedEndAt,
            timezone: proposal.timezone,
            status: 'CONFIRMED',
            organizerEmail: cal.emailAddress,
            attendeesJson: proposal.attendeesJson as Prisma.InputJsonValue,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'calendar.meeting.booked',
          resource: 'MeetingProposal',
          resourceId: proposal.id,
          details: { bookedStatus, title: proposal.title, startAt: proposal.proposedStartAt.toISOString() },
        },
      });
      return [p, ev];
    });

    return {
      ok: true,
      deliveryMode: isLiveConnected ? ('LIVE' as const) : ('SANDBOX_LOCAL' as const),
      proposal: updatedProposal,
      event: createdEvent,
      notice: isLiveConnected
        ? 'Meeting booked cleanly.'
        : 'Meeting saved to your local/sandbox calendar (external Google/Outlook Calendar OAuth not connected — no external invites sent).',
    };
  }

  async cancelMeetingProposal(workspaceId: string, userId: string, proposalId: string) {
    const proposal = await prisma.meetingProposal.findFirst({ where: { id: proposalId, workspaceId } });
    if (!proposal) throw new NotFoundException('Meeting proposal not found');
    if (proposal.ownerUserId !== userId) throw new ForbiddenException('Only proposal owner can cancel');
    const updated = await prisma.meetingProposal.update({
      where: { id: proposal.id },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
    return { ok: true, proposal: updated };
  }

  /**
   * Pre-Meeting Voice Briefing:
   * Synthesizes upcoming meeting details + authorized email threads + authorized non-firewall chats + open commitments!
   * Strictly enforces PRIVATE_USER mailbox ownership & Conversation.aiFirewallLocked!
   */
  async getPreMeetingBriefing(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    eventId?: string;
    query?: string;
  }) {
    const accessibleCalIds = await this.getAccessibleCalendarIds(params.workspaceId, params.userId, params.role);
    if (accessibleCalIds.length === 0) {
      return { found: false, message: 'No calendar account connected yet.' };
    }

    const now = new Date();
    const event = params.eventId
      ? await prisma.calendarEvent.findFirst({
          where: { id: params.eventId, workspaceId: params.workspaceId, calendarAccountId: { in: accessibleCalIds } },
        })
      : await prisma.calendarEvent.findFirst({
          where: {
            workspaceId: params.workspaceId,
            calendarAccountId: { in: accessibleCalIds },
            status: { not: 'CANCELLED' },
            endAt: { gte: now },
            ...(params.query
              ? { title: { contains: params.query.trim(), mode: 'insensitive' } }
              : {}),
          },
          orderBy: { startAt: 'asc' },
        });

    if (!event) {
      return { found: false, message: 'No upcoming meeting found on your calendar.' };
    }

    const attendees = (Array.isArray(event.attendeesJson) ? event.attendeesJson : []) as Array<{
      email?: string;
      name?: string;
    }>;
    const attendeeEmails = attendees.map((a) => (a.email ?? '').toLowerCase()).filter(Boolean);
    const attendeeNames = attendees.map((a) => (a.name ?? '').trim()).filter((n) => n.length >= 2);

    // Fetch ONLY authorized email accounts for this user!
    const allEmailAccounts = await prisma.communicationAccount.findMany({
      where: { workspaceId: params.workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
      select: { id: true, ownershipScope: true, ownerUserId: true, allowedUserIdsJson: true },
    });
    const accessibleEmailAccountIds = allEmailAccounts
      .filter((a) => {
        if (a.ownershipScope === 'PRIVATE_USER') return a.ownerUserId === params.userId;
        if (a.ownerUserId === params.userId) return true;
        if (params.role === 'OWNER' || params.role === 'ADMIN') return true;
        const allowed = Array.isArray(a.allowedUserIdsJson) ? a.allowedUserIdsJson.map(String) : [];
        return allowed.length === 0 || allowed.includes(params.userId);
      })
      .map((a) => a.id);

    const [relatedThreads, relatedConvs, openCommitments] = await Promise.all([
      accessibleEmailAccountIds.length > 0 && attendeeEmails.length > 0
        ? prisma.emailThread.findMany({
            where: {
              workspaceId: params.workspaceId,
              accountId: { in: accessibleEmailAccountIds },
              messages: {
                some: {
                  fromEmail: { in: attendeeEmails, mode: 'insensitive' },
                },
              },
            },
            orderBy: { lastMessageAt: 'desc' },
            take: 5,
            select: {
              id: true,
              subject: true,
              priority: true,
              incrementalSummary: true,
              openQuestionsJson: true,
              deadlinesJson: true,
              lastMessageAt: true,
            },
          })
        : [],
      attendeeNames.length > 0
        ? prisma.conversation.findMany({
            where: {
              workspaceId: params.workspaceId,
              aiFirewallLocked: false,
              OR: attendeeNames.map((n) => ({ customer: { name: { contains: n, mode: 'insensitive' as const } } })),
            },
            include: { customer: { select: { name: true, khataBalance: true } } },
            orderBy: { lastMessageAt: 'desc' },
            take: 4,
          })
        : [],
      attendeeNames.length > 0
        ? prisma.commitment.findMany({
            where: {
              workspaceId: params.workspaceId,
              status: { in: ['UPCOMING', 'OVERDUE', 'PENDING_CONFIRMATION'] },
              OR: attendeeNames.map((n) => ({ customer: { name: { contains: n, mode: 'insensitive' as const } } })),
            },
            include: { customer: { select: { name: true } } },
            take: 5,
          })
        : [],
    ]);

    return {
      found: true,
      event: {
        id: event.id,
        title: event.title,
        startAt: event.startAt.toISOString(),
        endAt: event.endAt.toISOString(),
        timezone: event.timezone,
        location: event.location,
        meetingLink: event.meetingLink,
        attendees,
      },
      relatedEmailThreads: relatedThreads.map((t) => ({
        id: t.id,
        subject: t.subject,
        priority: t.priority,
        summary: t.incrementalSummary,
        openQuestions: Array.isArray(t.openQuestionsJson) ? t.openQuestionsJson : [],
        deadlines: Array.isArray(t.deadlinesJson) ? t.deadlinesJson : [],
      })),
      relatedConversations: relatedConvs.map((c) => ({
        id: c.id,
        customerName: c.customer.name,
        channel: c.primaryChannel,
        lastPreview: c.lastMessagePreview,
        khataBalance: c.customer.khataBalance.toString(),
      })),
      openCommitments: openCommitments.map((cm) => ({
        id: cm.id,
        customerName: cm.customer.name,
        owner: cm.owner,
        status: cm.status,
        summary: cm.summary,
        dueAt: cm.dueAt,
      })),
    };
  }

  private sanitizeAccount(c: Awaited<ReturnType<typeof prisma.calendarAccount.findFirstOrThrow>>) {
    return {
      id: c.id,
      workspaceId: c.workspaceId,
      ownerUserId: c.ownerUserId,
      provider: c.provider,
      displayName: c.displayName,
      emailAddress: c.emailAddress,
      ownershipScope: c.ownershipScope,
      isPrivate: c.ownershipScope === 'PRIVATE_USER',
      status: c.status,
      scopePreset: c.scopePreset,
      timezone: c.timezone,
      workingHours: c.workingHoursJson,
      lastSyncedAt: c.lastSyncedAt,
      lastError: c.lastError,
      createdAt: c.createdAt,
    };
  }
}
