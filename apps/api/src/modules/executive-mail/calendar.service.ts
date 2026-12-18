import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, prisma } from '@tazko/database';
import { decryptSecret, encryptSecret, hashToken } from '@tazko/security';
import crypto from 'node:crypto';
import { getWorkspaceDayBounds, shiftDateKey, getWorkspaceTodayDateKey } from '../../common/workspace-time.js';

export interface CalendarOAuthCredentials {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  tokenType?: string;
  scope?: string;
}

type FetchFn = typeof globalThis.fetch;

/**
 * Injectable fetch hook so real Google Calendar v3 & Microsoft Graph Calendar
 * adapters can be verified via deterministic HTTP contract tests without
 * weakening production HTTP calls.
 */
let calendarHttpFetch: FetchFn = (...args) => globalThis.fetch(...args);

export function setCalendarHttpFetchForTests(fn: FetchFn | null) {
  calendarHttpFetch = fn ?? ((...args) => globalThis.fetch(...args));
}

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
   * Builds least-privilege Google Calendar / Microsoft Outlook Calendar OAuth2 PKCE start URL
   * AND persists single-use state hash + encrypted PKCE code_verifier in PostgreSQL.
   * Never fabricates OAuth success when environment credentials are not configured.
   */
  async buildCalendarOAuthStart(params: {
    workspaceId: string;
    userId: string;
    provider: CalendarProviderType;
    scopePreset: CalendarScopePreset;
    ownershipScope?: 'PRIVATE_USER' | 'WORKSPACE_SHARED';
    redirectUri: string;
  }) {
    const state = crypto.randomBytes(32).toString('hex');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    if (params.provider === 'GOOGLE_CALENDAR') {
      const clientId = process.env.GOOGLE_CLIENT_ID || '';
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
      const scopes = GOOGLE_CALENDAR_SCOPES[params.scopePreset];
      if (!clientId || !clientSecret) {
        return {
          configured: false,
          provider: params.provider,
          authUrl: null,
          scopes,
          redirectUri: params.redirectUri,
          missingEnv: [
            ...(!clientId ? ['GOOGLE_CLIENT_ID'] : []),
            ...(!clientSecret ? ['GOOGLE_CLIENT_SECRET'] : []),
          ],
          complianceNotice:
            'Google Calendar OAuth credentials are not configured in this environment. You can still configure a local/sandbox calendar for availability & proposal testing.',
        };
      }
      await prisma.calendarOAuthState.create({
        data: {
          stateHash: hashToken(state),
          workspaceId: params.workspaceId,
          ownerUserId: params.userId,
          provider: params.provider,
          scopePreset: params.scopePreset,
          ownershipScope: params.ownershipScope ?? 'PRIVATE_USER',
          redirectUri: params.redirectUri,
          encryptedCodeVerifier: encryptSecret(codeVerifier, ENC_KEY()),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      });
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: params.redirectUri,
        response_type: 'code',
        scope: scopes.join(' '),
        access_type: 'offline',
        prompt: 'consent select_account',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      return {
        configured: true,
        provider: params.provider,
        authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`,
        state,
        scopes,
        redirectUri: params.redirectUri,
        complianceNotice: 'Least-privilege Google Calendar PKCE OAuth state persisted; personal calendar stays PRIVATE_USER by default.',
      };
    }

    const clientId = process.env.MICROSOFT_CLIENT_ID || '';
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';
    const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
    const scopes = MICROSOFT_CALENDAR_SCOPES[params.scopePreset];
    if (!clientId || !clientSecret) {
      return {
        configured: false,
        provider: params.provider,
        authUrl: null,
        scopes,
        redirectUri: params.redirectUri,
        missingEnv: [
          ...(!clientId ? ['MICROSOFT_CLIENT_ID'] : []),
          ...(!clientSecret ? ['MICROSOFT_CLIENT_SECRET'] : []),
        ],
        complianceNotice:
          'Microsoft Entra / Outlook Calendar OAuth credentials are not configured in this environment. You can still use a local/sandbox calendar for testing.',
      };
    }
    await prisma.calendarOAuthState.create({
      data: {
        stateHash: hashToken(state),
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        provider: params.provider,
        scopePreset: params.scopePreset,
        ownershipScope: params.ownershipScope ?? 'PRIVATE_USER',
        redirectUri: params.redirectUri,
        encryptedCodeVerifier: encryptSecret(codeVerifier, ENC_KEY()),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const q = new URLSearchParams({
      client_id: clientId,
      redirect_uri: params.redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      response_mode: 'query',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return {
      configured: true,
      provider: params.provider,
      authUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${q.toString()}`,
      state,
      scopes,
      redirectUri: params.redirectUri,
      complianceNotice: 'Least-privilege Microsoft Graph Calendar PKCE OAuth state persisted; private calendar stays isolated per owner.',
    };
  }

  /**
   * Completes OAuth2 PKCE callback: atomically consumes single-use state token,
   * exchanges authorization code + PKCE code_verifier for real provider tokens,
   * encrypts credentials at rest, stores CalendarAccount, and triggers initial sync.
   */
  async completeCalendarOAuthCallback(params: {
    provider: CalendarProviderType;
    state: string;
    code: string;
  }) {
    if (!params.state?.trim() || !params.code?.trim()) {
      throw new BadRequestException('OAuth callback missing required state or code parameter');
    }

    const stateHash = hashToken(params.state.trim());
    const now = new Date();

    // Atomic single-use state consumption (prevents replay & cross-provider swap!)
    const consumed = await prisma.calendarOAuthState.updateMany({
      where: {
        stateHash,
        provider: params.provider,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) {
      throw new UnauthorizedException('Invalid, expired, or already-used Calendar OAuth state token');
    }

    const oauthState = await prisma.calendarOAuthState.findUniqueOrThrow({ where: { stateHash } });
    const codeVerifier = decryptSecret(oauthState.encryptedCodeVerifier, ENC_KEY());

    let tokenUrl = '';
    const form = new URLSearchParams();
    if (params.provider === 'GOOGLE_CALENDAR') {
      const clientId = process.env.GOOGLE_CLIENT_ID || '';
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
      if (!clientId || !clientSecret) {
        throw new BadRequestException('Google Calendar OAuth client credentials are not configured on server');
      }
      tokenUrl = 'https://oauth2.googleapis.com/token';
      form.set('client_id', clientId);
      form.set('client_secret', clientSecret);
      form.set('code', params.code.trim());
      form.set('code_verifier', codeVerifier);
      form.set('grant_type', 'authorization_code');
      form.set('redirect_uri', oauthState.redirectUri);
    } else {
      const clientId = process.env.MICROSOFT_CLIENT_ID || '';
      const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';
      const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
      if (!clientId || !clientSecret) {
        throw new BadRequestException('Microsoft Calendar OAuth client credentials are not configured on server');
      }
      tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
      form.set('client_id', clientId);
      form.set('client_secret', clientSecret);
      form.set('code', params.code.trim());
      form.set('code_verifier', codeVerifier);
      form.set('grant_type', 'authorization_code');
      form.set('redirect_uri', oauthState.redirectUri);
    }

    const tokenResp = await calendarHttpFetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!tokenResp.ok) {
      const errText = await tokenResp.text().catch(() => '');
      throw new BadGatewayException(`Calendar OAuth token exchange rejected by provider (${tokenResp.status}): ${errText.slice(0, 180)}`);
    }
    const tokenJson = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
    };
    if (!tokenJson.access_token) {
      throw new BadGatewayException('Calendar OAuth provider did not return an access_token');
    }

    const expiresAtIso = new Date(Date.now() + Math.max(60, Number(tokenJson.expires_in ?? 3600)) * 1000).toISOString();
    const creds: CalendarOAuthCredentials = {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresAt: expiresAtIso,
      tokenType: tokenJson.token_type ?? 'Bearer',
      scope: tokenJson.scope,
    };

    // Fetch real account email / profile from provider
    let discoveredEmail: string | null = null;
    let displayName = params.provider === 'GOOGLE_CALENDAR' ? 'Google Calendar' : 'Microsoft Outlook Calendar';
    try {
      const profileUrl =
        params.provider === 'GOOGLE_CALENDAR'
          ? 'https://www.googleapis.com/oauth2/v2/userinfo'
          : 'https://graph.microsoft.com/v1.0/me';
      const pResp = await calendarHttpFetch(profileUrl, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (pResp.ok) {
        const pJson = (await pResp.json()) as { email?: string; mail?: string; userPrincipalName?: string; name?: string; displayName?: string };
        discoveredEmail = (pJson.email || pJson.mail || pJson.userPrincipalName || '').trim().toLowerCase() || null;
        if (discoveredEmail) {
          displayName = `${params.provider === 'GOOGLE_CALENDAR' ? 'Google' : 'Outlook'} (${discoveredEmail})`;
        } else if (pJson.name || pJson.displayName) {
          displayName = String(pJson.name || pJson.displayName);
        }
      }
    } catch {
      // Non-fatal: continue with default display name
    }

    const account = await prisma.calendarAccount.create({
      data: {
        workspaceId: oauthState.workspaceId,
        ownerUserId: oauthState.ownerUserId,
        provider: params.provider,
        displayName,
        emailAddress: discoveredEmail,
        ownershipScope: oauthState.ownershipScope,
        scopePreset: oauthState.scopePreset,
        status: 'CONNECTED',
        encryptedCredentials: encryptSecret(JSON.stringify(creds), ENC_KEY()),
        lastError: null,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: oauthState.workspaceId,
        userId: oauthState.ownerUserId,
        action: 'calendar.oauth.connected',
        resource: 'CalendarAccount',
        resourceId: account.id,
        details: { provider: params.provider, scopePreset: oauthState.scopePreset, ownershipScope: oauthState.ownershipScope },
      },
    });

    // Attempt best-effort initial provider sync
    let initialSync: { ok: boolean; syncedCount: number; error?: string | null } = { ok: false, syncedCount: 0 };
    try {
      const s = await this.syncCalendarAccount(oauthState.workspaceId, oauthState.ownerUserId, undefined, account.id);
      initialSync = { ok: s.ok, syncedCount: s.syncedCount, error: s.error ?? null };
    } catch (err) {
      initialSync = { ok: false, syncedCount: 0, error: err instanceof Error ? err.message : 'Initial sync failed' };
    }

    return {
      ok: true,
      account: this.sanitizeAccount(account),
      initialSync,
    };
  }

  private decryptCredentials(enc: string | null): CalendarOAuthCredentials | null {
    if (!enc) return null;
    try {
      return JSON.parse(decryptSecret(enc, ENC_KEY())) as CalendarOAuthCredentials;
    } catch {
      return null;
    }
  }

  /**
   * Ensures a live access token is valid, refreshing via real Google/Microsoft OAuth token endpoint when expiring.
   */
  async ensureValidAccessToken(account: {
    id: string;
    workspaceId: string;
    provider: string;
    status: string;
    encryptedCredentials: string | null;
  }): Promise<string> {
    const creds = this.decryptCredentials(account.encryptedCredentials);
    if (!creds?.accessToken) {
      throw new UnauthorizedException('Calendar account has no live OAuth credentials');
    }
    const expMs = creds.expiresAt ? new Date(creds.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    if (expMs > Date.now() + 120_000) {
      return creds.accessToken;
    }
    if (!creds.refreshToken) {
      await prisma.calendarAccount.update({
        where: { id: account.id },
        data: { status: 'AUTH_EXPIRED', lastError: 'Access token expired and no refresh token is stored' },
      });
      throw new UnauthorizedException('Calendar access token expired — please reconnect OAuth');
    }

    const isGoogle = account.provider === 'GOOGLE_CALENDAR';
    const clientId = isGoogle ? process.env.GOOGLE_CLIENT_ID || '' : process.env.MICROSOFT_CLIENT_ID || '';
    const clientSecret = isGoogle ? process.env.GOOGLE_CLIENT_SECRET || '' : process.env.MICROSOFT_CLIENT_SECRET || '';
    const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
    if (!clientId || !clientSecret) {
      throw new UnauthorizedException('OAuth client credentials missing on server for token refresh');
    }
    const tokenUrl = isGoogle
      ? 'https://oauth2.googleapis.com/token'
      : `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;

    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: 'refresh_token',
    });

    const resp = await calendarHttpFetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!resp.ok) {
      const msg = `Token refresh rejected (${resp.status})`;
      await prisma.calendarAccount.update({
        where: { id: account.id },
        data: { status: 'AUTH_EXPIRED', lastError: msg },
      });
      throw new UnauthorizedException(msg);
    }
    const refreshed = (await resp.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!refreshed.access_token) {
      throw new BadGatewayException('Provider refresh response missing access_token');
    }
    const updatedCreds: CalendarOAuthCredentials = {
      ...creds,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || creds.refreshToken,
      expiresAt: new Date(Date.now() + Math.max(60, Number(refreshed.expires_in ?? 3600)) * 1000).toISOString(),
    };
    await prisma.calendarAccount.update({
      where: { id: account.id },
      data: {
        status: 'CONNECTED',
        encryptedCredentials: encryptSecret(JSON.stringify(updatedCreds), ENC_KEY()),
        lastError: null,
      },
    });
    return refreshed.access_token;
  }

  /**
   * Synchronizes real events from Google Calendar v3 or Microsoft Graph Calendar into CalendarEvent.
   * For sandbox accounts without OAuth tokens, returns honest SANDBOX_LOCAL status (never fakes live sync).
   */
  async syncCalendarAccount(workspaceId: string, userId: string, role: string | undefined, accountId: string) {
    const account = await prisma.calendarAccount.findFirst({ where: { id: accountId, workspaceId } });
    if (!account) throw new NotFoundException('Calendar account not found');
    if (!this.canAccessCalendar(account, userId, role)) {
      throw new ForbiddenException('Not authorized to sync this private calendar');
    }
    if (account.status !== 'CONNECTED' || !account.encryptedCredentials) {
      return {
        ok: true,
        mode: 'SANDBOX_LOCAL' as const,
        syncedCount: 0,
        notice: 'Local sandbox calendar — connect Google or Microsoft OAuth for live external event sync.',
      };
    }

    const accessToken = await this.ensureValidAccessToken(account);
    const timeMin = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const timeMax = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    let syncedCount = 0;
    if (account.provider === 'GOOGLE_CALENDAR') {
      const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=100`;
      const resp = await calendarHttpFetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        await prisma.calendarAccount.update({
          where: { id: account.id },
          data: { lastError: `Google sync HTTP ${resp.status}: ${errText.slice(0, 140)}` },
        });
        return { ok: false, mode: 'LIVE' as const, syncedCount: 0, error: `Google Calendar sync failed (${resp.status})` };
      }
      const data = (await resp.json()) as {
        items?: Array<{
          id?: string;
          summary?: string;
          description?: string;
          location?: string;
          hangoutLink?: string;
          status?: string;
          start?: { dateTime?: string; date?: string; timeZone?: string };
          end?: { dateTime?: string; date?: string; timeZone?: string };
          organizer?: { email?: string };
          attendees?: Array<{ email?: string; displayName?: string; responseStatus?: string }>;
        }>;
      };
      for (const item of data.items ?? []) {
        if (!item.id || (!item.start?.dateTime && !item.start?.date)) continue;
        const startAt = new Date(item.start.dateTime ?? `${item.start.date}T00:00:00Z`);
        const endAt = new Date(item.end?.dateTime ?? (item.end?.date ? `${item.end.date}T23:59:59Z` : new Date(startAt.getTime() + 30 * 60_000).toISOString()));
        await prisma.calendarEvent.upsert({
          where: { calendarAccountId_providerEventId: { calendarAccountId: account.id, providerEventId: item.id } },
          create: {
            workspaceId,
            calendarAccountId: account.id,
            ownerUserId: account.ownerUserId,
            providerEventId: item.id,
            title: (item.summary || '(Untitled Event)').slice(0, 200),
            description: item.description?.slice(0, 4000) ?? null,
            location: item.location?.slice(0, 300) ?? null,
            meetingLink: item.hangoutLink?.slice(0, 500) ?? null,
            startAt,
            endAt,
            timezone: item.start.timeZone || account.timezone,
            status: item.status === 'cancelled' ? 'CANCELLED' : item.status === 'tentative' ? 'TENTATIVE' : 'CONFIRMED',
            organizerEmail: item.organizer?.email?.toLowerCase() ?? null,
            attendeesJson: (item.attendees ?? []).map((a) => ({
              email: a.email,
              name: a.displayName,
              responseStatus: a.responseStatus,
            })) as unknown as Prisma.InputJsonValue,
            isAllDay: Boolean(item.start.date && !item.start.dateTime),
          },
          update: {
            title: (item.summary || '(Untitled Event)').slice(0, 200),
            description: item.description?.slice(0, 4000) ?? null,
            location: item.location?.slice(0, 300) ?? null,
            meetingLink: item.hangoutLink?.slice(0, 500) ?? null,
            startAt,
            endAt,
            status: item.status === 'cancelled' ? 'CANCELLED' : item.status === 'tentative' ? 'TENTATIVE' : 'CONFIRMED',
            attendeesJson: (item.attendees ?? []).map((a) => ({
              email: a.email,
              name: a.displayName,
              responseStatus: a.responseStatus,
            })) as unknown as Prisma.InputJsonValue,
          },
        });
        syncedCount += 1;
      }
    } else {
      const url = `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${encodeURIComponent(timeMin)}&endDateTime=${encodeURIComponent(timeMax)}&$top=100`;
      const resp = await calendarHttpFetch(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Prefer: `outlook.timezone="${account.timezone}"` },
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        await prisma.calendarAccount.update({
          where: { id: account.id },
          data: { lastError: `Microsoft Graph sync HTTP ${resp.status}: ${errText.slice(0, 140)}` },
        });
        return { ok: false, mode: 'LIVE' as const, syncedCount: 0, error: `Microsoft Calendar sync failed (${resp.status})` };
      }
      const data = (await resp.json()) as {
        value?: Array<{
          id?: string;
          subject?: string;
          bodyPreview?: string;
          location?: { displayName?: string };
          onlineMeeting?: { joinUrl?: string };
          isCancelled?: boolean;
          isAllDay?: boolean;
          start?: { dateTime?: string; timeZone?: string };
          end?: { dateTime?: string; timeZone?: string };
          organizer?: { emailAddress?: { address?: string } };
          attendees?: Array<{ emailAddress?: { address?: string; name?: string }; status?: { response?: string } }>;
        }>;
      };
      for (const item of data.value ?? []) {
        if (!item.id || !item.start?.dateTime || !item.end?.dateTime) continue;
        const startAt = new Date(item.start.dateTime.endsWith('Z') ? item.start.dateTime : `${item.start.dateTime}Z`);
        const endAt = new Date(item.end.dateTime.endsWith('Z') ? item.end.dateTime : `${item.end.dateTime}Z`);
        await prisma.calendarEvent.upsert({
          where: { calendarAccountId_providerEventId: { calendarAccountId: account.id, providerEventId: item.id } },
          create: {
            workspaceId,
            calendarAccountId: account.id,
            ownerUserId: account.ownerUserId,
            providerEventId: item.id,
            title: (item.subject || '(Untitled Event)').slice(0, 200),
            description: item.bodyPreview?.slice(0, 4000) ?? null,
            location: item.location?.displayName?.slice(0, 300) ?? null,
            meetingLink: item.onlineMeeting?.joinUrl?.slice(0, 500) ?? null,
            startAt,
            endAt,
            timezone: item.start.timeZone || account.timezone,
            status: item.isCancelled ? 'CANCELLED' : 'CONFIRMED',
            organizerEmail: item.organizer?.emailAddress?.address?.toLowerCase() ?? null,
            attendeesJson: (item.attendees ?? []).map((a) => ({
              email: a.emailAddress?.address,
              name: a.emailAddress?.name,
              responseStatus: a.status?.response,
            })) as unknown as Prisma.InputJsonValue,
            isAllDay: Boolean(item.isAllDay),
          },
          update: {
            title: (item.subject || '(Untitled Event)').slice(0, 200),
            location: item.location?.displayName?.slice(0, 300) ?? null,
            meetingLink: item.onlineMeeting?.joinUrl?.slice(0, 500) ?? null,
            startAt,
            endAt,
            status: item.isCancelled ? 'CANCELLED' : 'CONFIRMED',
          },
        });
        syncedCount += 1;
      }
    }

    await prisma.calendarAccount.update({
      where: { id: account.id },
      data: { lastSyncedAt: new Date(), lastError: null },
    });

    return { ok: true, mode: 'LIVE' as const, syncedCount };
  }

  /**
   * Checks real provider availability (Google freeBusy / Microsoft Graph calendarView) for a live-connected account.
   */
  private async checkLiveProviderBusyConflict(
    account: { id: string; workspaceId: string; provider: string; status: string; encryptedCredentials: string | null; timezone: string },
    startAt: Date,
    endAt: Date,
  ): Promise<{ conflict: boolean; reason?: string }> {
    const accessToken = await this.ensureValidAccessToken(account);
    if (account.provider === 'GOOGLE_CALENDAR') {
      const resp = await calendarHttpFetch('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeMin: startAt.toISOString(),
          timeMax: endAt.toISOString(),
          items: [{ id: 'primary' }],
        }),
      });
      if (!resp.ok) {
        throw new BadGatewayException(`Google Calendar freeBusy revalidation failed (${resp.status}) — booking aborted for safety`);
      }
      const data = (await resp.json()) as {
        calendars?: { primary?: { busy?: Array<{ start: string; end: string }> } };
      };
      const busy = data.calendars?.primary?.busy ?? [];
      if (busy.length > 0) {
        return { conflict: true, reason: `Live Google Calendar busy slot (${busy[0]!.start} – ${busy[0]!.end})` };
      }
      return { conflict: false };
    }

    const url = `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${encodeURIComponent(startAt.toISOString())}&endDateTime=${encodeURIComponent(endAt.toISOString())}&$select=id,subject,isCancelled,showAs`;
    const resp = await calendarHttpFetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) {
      throw new BadGatewayException(`Microsoft Graph availability revalidation failed (${resp.status}) — booking aborted for safety`);
    }
    const data = (await resp.json()) as {
      value?: Array<{ id?: string; subject?: string; isCancelled?: boolean; showAs?: string }>;
    };
    const busy = (data.value ?? []).filter((e) => !e.isCancelled && e.showAs !== 'free');
    if (busy.length > 0) {
      return { conflict: true, reason: `Live Outlook Calendar event conflict ("${busy[0]!.subject || 'Busy'}")` };
    }
    return { conflict: false };
  }

  /**
   * Creates a real external calendar event via Google Calendar v3 or Microsoft Graph API.
   * NEVER generates synthetic live IDs; requires a genuine non-empty provider-returned `id`.
   */
  private async createLiveProviderEvent(
    account: { id: string; workspaceId: string; provider: string; status: string; encryptedCredentials: string | null; timezone: string },
    proposal: {
      title: string;
      notes: string | null;
      location: string | null;
      proposedStartAt: Date;
      proposedEndAt: Date;
      timezone: string;
      attendeesJson: unknown;
    },
  ): Promise<{ providerEventId: string; meetingLink: string | null }> {
    const accessToken = await this.ensureValidAccessToken(account);
    const attendees = Array.isArray(proposal.attendeesJson)
      ? (proposal.attendeesJson as Array<{ email?: string; name?: string }>).filter((a) => a.email)
      : [];

    if (account.provider === 'GOOGLE_CALENDAR') {
      const resp = await calendarHttpFetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: proposal.title,
          description: proposal.notes ?? undefined,
          location: proposal.location ?? undefined,
          start: { dateTime: proposal.proposedStartAt.toISOString(), timeZone: proposal.timezone },
          end: { dateTime: proposal.proposedEndAt.toISOString(), timeZone: proposal.timezone },
          attendees: attendees.map((a) => ({ email: a.email, displayName: a.name })),
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new BadGatewayException(`Google Calendar rejected event creation (${resp.status}): ${errText.slice(0, 180)}`);
      }
      const created = (await resp.json()) as { id?: string; hangoutLink?: string };
      if (!created.id || typeof created.id !== 'string' || !created.id.trim()) {
        throw new BadGatewayException('Google Calendar response did not include an authoritative provider event ID');
      }
      return { providerEventId: created.id.trim(), meetingLink: created.hangoutLink ?? null };
    }

    const resp = await calendarHttpFetch('https://graph.microsoft.com/v1.0/me/events', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: proposal.title,
        body: { contentType: 'Text', content: proposal.notes ?? '' },
        location: proposal.location ? { displayName: proposal.location } : undefined,
        start: { dateTime: proposal.proposedStartAt.toISOString(), timeZone: 'UTC' },
        end: { dateTime: proposal.proposedEndAt.toISOString(), timeZone: 'UTC' },
        attendees: attendees.map((a) => ({
          emailAddress: { address: a.email, name: a.name ?? a.email },
          type: 'required',
        })),
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new BadGatewayException(`Microsoft Graph rejected event creation (${resp.status}): ${errText.slice(0, 180)}`);
    }
    const created = (await resp.json()) as { id?: string; onlineMeeting?: { joinUrl?: string } };
    if (!created.id || typeof created.id !== 'string' || !created.id.trim()) {
      throw new BadGatewayException('Microsoft Graph response did not include an authoritative provider event ID');
    }
    return { providerEventId: created.id.trim(), meetingLink: created.onlineMeeting?.joinUrl ?? null };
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
    credentials?: CalendarOAuthCredentials;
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
    let revokedAtProvider = false;
    const creds = this.decryptCredentials(existing.encryptedCredentials);
    if (existing.provider === 'GOOGLE_CALENDAR' && (creds?.refreshToken || creds?.accessToken)) {
      try {
        const tokenToRevoke = creds.refreshToken || creds.accessToken!;
        const r = await calendarHttpFetch(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        );
        revokedAtProvider = r.ok;
      } catch {
        revokedAtProvider = false;
      }
    }
    await prisma.calendarAccount.delete({ where: { id: accountId } });
    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId,
        action: 'calendar.oauth.disconnected',
        resource: 'CalendarAccount',
        resourceId: accountId,
        details: { provider: existing.provider, revokedAtProvider },
      },
    });
    return { ok: true, deletedId: accountId, revokedAtProvider };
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
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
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
   * Explicit user approval & booking with:
   * 1. Mandatory expectedVersion & expiry check.
   * 2. Atomic PENDING_APPROVAL -> BOOKING transition lock (zero concurrent duplicate bookings!).
   * 3. AI-VOICE Freshness Gate checking BOTH local DB AND live Google/Microsoft freeBusy right before booking.
   * 4. Real provider event creation using ONLY provider-returned event IDs (NEVER synthetic live IDs!).
   */
  async approveAndBookMeeting(params: {
    workspaceId: string;
    userId: string;
    role?: string;
    proposalId: string;
    expectedVersion: number;
  }) {
    if (typeof params.expectedVersion !== 'number' || !Number.isInteger(params.expectedVersion) || params.expectedVersion < 1) {
      throw new BadRequestException('expectedVersion is required for explicit version-bound meeting approval');
    }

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
    if (proposal.version !== params.expectedVersion) {
      throw new ConflictException('Meeting proposal version changed — please review latest details before approving');
    }
    if (proposal.expiresAt && proposal.expiresAt.getTime() < Date.now()) {
      await prisma.meetingProposal.update({
        where: { id: proposal.id },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      throw new ConflictException('Meeting proposal approval window expired — please check availability and propose again');
    }

    // Atomic compare-and-swap claim to prevent concurrent duplicate bookings!
    const claimed = await prisma.meetingProposal.updateMany({
      where: {
        id: proposal.id,
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        status: 'PENDING_APPROVAL',
        version: params.expectedVersion,
      },
      data: { status: 'BOOKING', version: { increment: 1 } },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Concurrent booking or version mismatch detected — booking blocked to prevent duplicates');
    }

    const cal = proposal.calendarAccountId
      ? await prisma.calendarAccount.findFirst({ where: { id: proposal.calendarAccountId, workspaceId: params.workspaceId } })
      : null;

    const isLiveConnected = Boolean(cal && cal.status === 'CONNECTED' && cal.encryptedCredentials);

    try {
      // AI-VOICE FRESHNESS GATE (1): Local DB overlap check
      const accessibleIds = await this.getAccessibleCalendarIds(params.workspaceId, params.userId, params.role);
      const localConflict =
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

      if (localConflict) {
        await prisma.meetingProposal.update({
          where: { id: proposal.id },
          data: { status: 'STALE_CONFLICT', version: { increment: 1 } },
        });
        throw new ConflictException(
          `Slot is no longer free (conflicts with "${localConflict.title}"). Proposal marked STALE_CONFLICT — pick a new time.`,
        );
      }

      // AI-VOICE FRESHNESS GATE (2): Live provider availability revalidation right before booking
      let providerEventId: string;
      let meetingLink: string | null = null;
      let bookedStatus: 'BOOKED' | 'BOOKED_SANDBOX';

      if (isLiveConnected && cal) {
        const liveCheck = await this.checkLiveProviderBusyConflict(cal, proposal.proposedStartAt, proposal.proposedEndAt);
        if (liveCheck.conflict) {
          await prisma.meetingProposal.update({
            where: { id: proposal.id },
            data: { status: 'STALE_CONFLICT', version: { increment: 1 } },
          });
          throw new ConflictException(
            `Live calendar slot is no longer free (${liveCheck.reason}). Proposal marked STALE_CONFLICT — pick a new time.`,
          );
        }

        // REAL PROVIDER EVENT CREATION — NEVER generates synthetic live event IDs!
        const createdLive = await this.createLiveProviderEvent(cal, proposal);
        providerEventId = createdLive.providerEventId;
        meetingLink = createdLive.meetingLink;
        bookedStatus = 'BOOKED';
      } else {
        providerEventId = `sandbox_evt_${crypto.randomBytes(6).toString('hex')}`;
        bookedStatus = 'BOOKED_SANDBOX';
      }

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
              meetingLink,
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
            details: { bookedStatus, providerEventId, title: proposal.title, startAt: proposal.proposedStartAt.toISOString() },
          },
        });
        return [p, ev];
      });

      return {
        ok: true,
        deliveryMode: bookedStatus === 'BOOKED' ? ('LIVE' as const) : ('SANDBOX_LOCAL' as const),
        proposal: updatedProposal,
        event: createdEvent,
        notice:
          bookedStatus === 'BOOKED'
            ? `Meeting accepted by external calendar provider (event ID: ${providerEventId}).`
            : 'Meeting saved to your local/sandbox calendar (external Google/Outlook Calendar OAuth not connected — no external invites sent).',
      };
    } catch (err) {
      if (err instanceof ConflictException) {
        throw err;
      }
      // Provider rejected or failed — mark FAILED honestly, NEVER report BOOKED or LIVE!
      await prisma.meetingProposal.updateMany({
        where: { id: proposal.id, status: 'BOOKING' },
        data: { status: 'FAILED', version: { increment: 1 } },
      });
      throw err;
    }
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
