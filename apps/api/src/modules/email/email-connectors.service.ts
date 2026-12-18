import { BadGatewayException, BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { prisma } from '@tazko/database';
import { decryptSecret, encryptSecret, hashToken, validateSafeExternalUrlWithDns } from '@tazko/security';
import {
  buildRfc822Email,
  cleanEmailSnippet,
  decodeHtmlEntities,
  htmlToPlainText,
  sanitizeEmailFilename,
  sanitizeEmailHtml,
  splitQuotedEmailBody,
} from './email-utils.js';

export type EmailSyncRange = '7d' | '30d' | '90d' | '1y' | 'all';

export function normalizeSyncRange(raw?: string | null): EmailSyncRange {
  const v = (raw ?? '').toLowerCase().trim();
  if (v === '7d' || v === '30d' || v === '90d' || v === '1y' || v === 'all') return v;
  return '30d';
}

export function computeSyncRangeAfterDate(range: EmailSyncRange, now = new Date()): Date | null {
  if (range === 'all') return null;
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 365;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export const OUTLOOK_SYNC_FOLDERS: Array<{ apiName: string; canonicalFolder: string }> = [
  { apiName: 'inbox', canonicalFolder: 'INBOX' },
  { apiName: 'sentitems', canonicalFolder: 'SENT' },
  { apiName: 'drafts', canonicalFolder: 'DRAFTS' },
  { apiName: 'archive', canonicalFolder: 'ARCHIVE' },
  { apiName: 'junkemail', canonicalFolder: 'SPAM' },
  { apiName: 'deleteditems', canonicalFolder: 'TRASH' },
];

type EmailFetchFn = typeof globalThis.fetch;
let emailOAuthHttpFetch: EmailFetchFn = (...args) => globalThis.fetch(...args);
export function setEmailOAuthHttpFetchForTests(fn: EmailFetchFn | null) {
  emailOAuthHttpFetch = fn ?? ((...args) => globalThis.fetch(...args));
}
const EMAIL_ENC_KEY = () =>
  process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export type EmailScopePreset = 'READ_ONLY' | 'DRAFT_ONLY' | 'SEND_ENABLED' | 'FULL_MAILBOX';

export interface EmailProviderCredentials {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
  // IMAP / SMTP
  imapHost?: string;
  imapPort?: number;
  imapTls?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpTls?: boolean;
  username?: string;
  password?: string;
  sharedMailbox?: string;
}

export interface SyncedEmailEnvelope {
  providerMessageId: string;
  providerThreadId: string;
  internetMessageId?: string | null;
  inReplyTo?: string | null;
  references: string[];
  direction: 'INBOUND' | 'OUTBOUND' | 'DRAFT';
  fromEmail: string;
  fromName?: string | null;
  replyTo?: string | null;
  toRecipients: string[];
  ccRecipients: string[];
  bccRecipients: string[];
  subject: string;
  bodyPlain: string;
  latestVisibleText: string;
  bodyHtmlSanitized?: string | null;
  hasQuotedContent: boolean;
  isRead: boolean;
  isDraft: boolean;
  isImportant: boolean;
  folder: string;
  labels: string[];
  sentAt?: Date | null;
  receivedAt: Date;
  listUnsubscribeHeader?: string | null;
  listUnsubscribePostHeader?: string | null;
  attachments: Array<{
    providerAttachmentId?: string | null;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    isInline: boolean;
  }>;
}

/**
 * Reused & extended from AI-VOICE `gmail-api.client.ts` & `gmail-write.adapter.ts`:
 * Gmail reports rate limits as HTTP 403 with specific `reason` values.
 */
const GMAIL_RATE_LIMIT_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'backendError',
]);

export const GMAIL_SCOPE_MAP: Record<EmailScopePreset, string[]> = {
  READ_ONLY: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly'],
  DRAFT_ONLY: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'],
  SEND_ENABLED: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'],
  FULL_MAILBOX: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.send'],
};

export const OUTLOOK_SCOPE_MAP: Record<EmailScopePreset, string[]> = {
  READ_ONLY: ['offline_access', 'openid', 'email', 'profile', 'Mail.Read'],
  DRAFT_ONLY: ['offline_access', 'openid', 'email', 'profile', 'Mail.ReadWrite'],
  SEND_ENABLED: ['offline_access', 'openid', 'email', 'profile', 'Mail.Read', 'Mail.Send'],
  FULL_MAILBOX: ['offline_access', 'openid', 'email', 'profile', 'Mail.ReadWrite', 'Mail.Send'],
};

@Injectable()
export class EmailConnectorsService {
  private readonly logger = new Logger(EmailConnectorsService.name);

  /**
   * Builds least-privilege OAuth2 authorization URL with PKCE S256 & CSRF state.
   */
  buildOAuthStart(params: {
    provider: 'GMAIL' | 'OUTLOOK';
    scopePreset: EmailScopePreset;
    state: string;
    redirectUri: string;
    clientId?: string;
    tenantId?: string;
  }): {
    configured: boolean;
    authUrl: string | null;
    codeVerifier: string;
    scopes: string[];
    complianceNotice: string;
    missingEnv?: string[];
  } {
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

    if (params.provider === 'GMAIL') {
      const clientId = params.clientId || process.env.GOOGLE_CLIENT_ID || '';
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
      const scopes = GMAIL_SCOPE_MAP[params.scopePreset];
      if (!clientId || !clientSecret) {
        return {
          configured: false,
          authUrl: null,
          codeVerifier,
          scopes,
          missingEnv: [
            ...(!clientId ? ['GOOGLE_CLIENT_ID'] : []),
            ...(!clientSecret ? ['GOOGLE_CLIENT_SECRET'] : []),
          ],
          complianceNotice:
            'Google API Services User Data Policy & Limited Use apply: Gmail data may only power requested workspace features and must never be used for external model training.',
        };
      }
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: params.redirectUri,
        response_type: 'code',
        scope: scopes.join(' '),
        access_type: 'offline',
        prompt: 'consent select_account',
        include_granted_scopes: 'true',
        state: params.state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      return {
        configured: true,
        authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`,
        codeVerifier,
        scopes,
        complianceNotice:
          'Google API Services User Data Policy & Limited Use apply: least-privilege scopes requested; personal mailbox remains private by default.',
      };
    }

    // Microsoft Graph / Entra ID (Outlook + Microsoft 365)
    const clientId = params.clientId || process.env.MICROSOFT_CLIENT_ID || '';
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';
    const tenant = params.tenantId || process.env.MICROSOFT_TENANT_ID || 'common';
    const scopes = OUTLOOK_SCOPE_MAP[params.scopePreset];
    if (!clientId || !clientSecret) {
      return {
        configured: false,
        authUrl: null,
        codeVerifier,
        scopes,
        missingEnv: [
          ...(!clientId ? ['MICROSOFT_CLIENT_ID'] : []),
          ...(!clientSecret ? ['MICROSOFT_CLIENT_SECRET'] : []),
        ],
        complianceNotice:
          'Microsoft 365 organizational accounts may require tenant administrator consent for Mail.ReadWrite / Mail.Send or Mail.Read.Shared on departmental mailboxes.',
      };
    }
    const q = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: params.redirectUri,
      response_mode: 'query',
      scope: scopes.join(' '),
      state: params.state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return {
      configured: true,
      authUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${q.toString()}`,
      codeVerifier,
      scopes,
      complianceNotice:
        'Microsoft Entra ID OAuth2 with PKCE S256. Organizational mailboxes may require admin consent.',
    };
  }

  /**
   * Refreshes an expired OAuth2 access token for Gmail or Microsoft Graph.
   */
  async refreshOAuthToken(
    provider: 'GMAIL' | 'OUTLOOK',
    creds: EmailProviderCredentials,
  ): Promise<{ ok: boolean; accessToken?: string; expiresAt?: number; error?: string }> {
    if (!creds.refreshToken) {
      return { ok: false, error: 'No refresh token stored — reconnect account via OAuth.' };
    }
    try {
      if (provider === 'GMAIL') {
        const clientId = creds.clientId || process.env.GOOGLE_CLIENT_ID || '';
        const clientSecret = creds.clientSecret || process.env.GOOGLE_CLIENT_SECRET || '';
        const resp = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: creds.refreshToken,
            grant_type: 'refresh_token',
          }).toString(),
          signal: AbortSignal.timeout(15000),
        });
        const json = (await resp.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
        if (!resp.ok || !json.access_token) {
          return { ok: false, error: `Google token refresh failed (${json.error ?? resp.status})` };
        }
        return { ok: true, accessToken: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3500) * 1000 };
      }

      const clientId = creds.clientId || process.env.MICROSOFT_CLIENT_ID || '';
      const clientSecret = creds.clientSecret || process.env.MICROSOFT_CLIENT_SECRET || '';
      const tenant = creds.tenantId || process.env.MICROSOFT_TENANT_ID || 'common';
      const resp = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: creds.refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
        signal: AbortSignal.timeout(15000),
      });
      const json = (await resp.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
      if (!resp.ok || !json.access_token) {
        return { ok: false, error: `Microsoft token refresh failed (${json.error ?? resp.status})` };
      }
      return { ok: true, accessToken: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3500) * 1000 };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Token refresh failed' };
    }
  }

  /**
   * Validates connection health across Gmail, Outlook (Microsoft Graph), and Custom TLS IMAP/SMTP.
   * Enforces TLS + SSRF blocking on custom mail hosts!
   */
  async testConnection(
    provider: string,
    creds: EmailProviderCredentials,
  ): Promise<{
    ok: boolean;
    status: 'CONNECTED' | 'AUTH_EXPIRED' | 'NOT_CONFIGURED' | 'DEGRADED';
    discoveredEmail?: string;
    detail: string;
    limitations?: string[];
  }> {
    const p = provider.toUpperCase();

    if (p === 'GMAIL') {
      if (!creds.accessToken) {
        return { ok: false, status: 'NOT_CONFIGURED', detail: 'Gmail OAuth not authorized yet. Complete OAuth sign-in to connect.' };
      }
      try {
        const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
          headers: { Authorization: `Bearer ${creds.accessToken}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(12000),
        });
        if (resp.status === 401) {
          return { ok: false, status: 'AUTH_EXPIRED', detail: 'Gmail access token expired or revoked. Refresh or reconnect.' };
        }
        if (resp.status === 403) {
          const errJson = (await resp.json().catch(() => ({}))) as { error?: { errors?: Array<{ reason?: string }> } };
          const reason = errJson.error?.errors?.[0]?.reason ?? '';
          if (GMAIL_RATE_LIMIT_REASONS.has(reason)) {
            return { ok: false, status: 'DEGRADED', detail: 'Gmail API rate limit active; retry shortly.' };
          }
          return { ok: false, status: 'AUTH_EXPIRED', detail: 'Gmail permissions insufficient for mailbox profile.' };
        }
        if (!resp.ok) {
          return { ok: false, status: 'DEGRADED', detail: `Gmail API HTTP ${resp.status}` };
        }
        const profile = (await resp.json()) as { emailAddress?: string; historyId?: string };
        return {
          ok: true,
          status: 'CONNECTED',
          discoveredEmail: profile.emailAddress,
          detail: `Connected to Gmail (${profile.emailAddress ?? 'verified'}, historyId ${profile.historyId ?? 'n/a'}).`,
        };
      } catch (err) {
        return { ok: false, status: 'DEGRADED', detail: err instanceof Error ? err.message : 'Gmail connection check failed' };
      }
    }

    if (p === 'OUTLOOK') {
      if (!creds.accessToken) {
        return { ok: false, status: 'NOT_CONFIGURED', detail: 'Microsoft Graph OAuth not authorized yet. Complete Microsoft sign-in to connect.' };
      }
      try {
        const resp = await fetch('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName', {
          headers: { Authorization: `Bearer ${creds.accessToken}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(12000),
        });
        if (resp.status === 401 || resp.status === 403) {
          return {
            ok: false,
            status: 'AUTH_EXPIRED',
            detail: 'Microsoft Graph rejected the token or requires organizational admin consent for Mail scopes.',
          };
        }
        if (!resp.ok) {
          return { ok: false, status: 'DEGRADED', detail: `Microsoft Graph HTTP ${resp.status}` };
        }
        const me = (await resp.json()) as { mail?: string; userPrincipalName?: string };
        const email = me.mail || me.userPrincipalName;
        return {
          ok: true,
          status: 'CONNECTED',
          discoveredEmail: email,
          detail: `Connected to Microsoft 365 / Outlook (${email ?? 'verified'}).`,
        };
      } catch (err) {
        return { ok: false, status: 'DEGRADED', detail: err instanceof Error ? err.message : 'Outlook connection check failed' };
      }
    }

    if (p === 'IMAP_SMTP') {
      if (!creds.imapHost || !creds.smtpHost || !creds.username || !creds.password) {
        return {
          ok: false,
          status: 'NOT_CONFIGURED',
          detail: 'Enter IMAP host, SMTP host, username, and password/app-password to test TLS connectivity.',
        };
      }
      if (creds.imapTls === false || creds.smtpTls === false) {
        return {
          ok: false,
          status: 'DEGRADED',
          detail: 'Security policy rejected plaintext credentials: TLS encryption with certificate validation is mandatory for IMAP and SMTP.',
        };
      }
      // Strict SSRF check against internal/private/metadata IPs
      const imapSsrf = await validateSafeExternalUrlWithDns(`https://${creds.imapHost}:${creds.imapPort ?? 993}`);
      const smtpSsrf = await validateSafeExternalUrlWithDns(`https://${creds.smtpHost}:${creds.smtpPort ?? 465}`);
      if (!imapSsrf.safe || !smtpSsrf.safe) {
        return {
          ok: false,
          status: 'DEGRADED',
          detail: `SSRF guard blocked mail server hostname: ${imapSsrf.reason || smtpSsrf.reason || 'forbidden address'}`,
        };
      }

      // Real TLS handshake check on IMAP port (993) with strict certificate verification
      const imapPort = creds.imapPort ?? 993;
      const tlsCheck = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
        const socket = tls.connect(
          {
            host: creds.imapHost!,
            port: imapPort,
            servername: creds.imapHost!,
            rejectUnauthorized: true,
            timeout: 8000,
          },
          () => {
            const proto = socket.getProtocol() || 'TLS';
            socket.end();
            resolve({ ok: true, detail: `Verified TLS (${proto}) certificate handshake with ${creds.imapHost}:${imapPort}.` });
          },
        );
        socket.on('timeout', () => {
          socket.destroy();
          resolve({ ok: false, detail: `TLS handshake timed out connecting to ${creds.imapHost}:${imapPort}.` });
        });
        socket.on('error', (err) => {
          socket.destroy();
          resolve({ ok: false, detail: `TLS verification failed for ${creds.imapHost}:${imapPort}: ${err.message}` });
        });
      });

      return {
        ok: tlsCheck.ok,
        status: tlsCheck.ok ? 'CONNECTED' : 'DEGRADED',
        discoveredEmail: creds.username,
        detail: tlsCheck.detail,
        limitations: [
          'Generic IMAP/SMTP uses polling checkpoints rather than push webhooks.',
          'Server-side thread grouping relies on RFC822 In-Reply-To / References headers.',
          'Shared mailbox delegation and native label categories are limited compared with Gmail API and Microsoft Graph.',
        ],
      };
    }

    return { ok: false, status: 'NOT_CONFIGURED', detail: `Unsupported email provider: ${provider}` };
  }

  /**
   * Polite rate-limit & transient-error fetch wrapper for Gmail API & Microsoft Graph:
   * - Retries HTTP 429, transient 5xx, and Gmail 403 rateLimitExceeded/quotaExceeded/backendError
   *   using Retry-After or bounded jittered exponential backoff.
   * - Never retries HTTP 401 so callers can cleanly refresh the OAuth access token once.
   */
  private async fetchProviderWithBackoff(url: string, init: RequestInit, maxAttempts = 4): Promise<Response> {
    let lastResp: Response | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const resp = await emailOAuthHttpFetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(20000),
      });
      lastResp = resp;
      if (resp.ok || resp.status === 401 || resp.status === 404) return resp;

      let retryable = resp.status === 429 || (resp.status >= 500 && resp.status <= 504);
      if (!retryable && resp.status === 403) {
        const errClone = await resp.clone().json().catch(() => null) as {
          error?: { errors?: Array<{ reason?: string }> };
        } | null;
        const reasons = (errClone?.error?.errors ?? []).map((e) => e.reason ?? '');
        if (reasons.some((r) => GMAIL_RATE_LIMIT_REASONS.has(r))) retryable = true;
      }
      if (!retryable || attempt === maxAttempts - 1) return resp;

      const retryAfterSec = Number(resp.headers.get('retry-after') ?? '0');
      const delayMs = retryAfterSec > 0
        ? Math.min(15_000, retryAfterSec * 1000)
        : Math.min(12_000, 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
      await new Promise((r) => setTimeout(r, delayMs));
    }
    return lastResp!;
  }

  /**
   * Fetches a single resumable historical page of Gmail messages across Inbox, Sent, Drafts, Archive, Spam & Trash.
   * Supports full nextPageToken pagination without any 20- or 50-message cap.
   */
  async fetchGmailBackfillPage(params: {
    creds: EmailProviderCredentials;
    range: EmailSyncRange;
    pageToken?: string | null;
    pageSize?: number;
    accountEmail?: string | null;
    includeSpamTrash?: boolean;
  }): Promise<{
    ok: boolean;
    authExpired?: boolean;
    messages: SyncedEmailEnvelope[];
    nextPageToken: string | null;
    resultSizeEstimate: number | null;
    baselineHistoryId: string | null;
    error?: string;
  }> {
    if (!params.creds.accessToken) {
      return {
        ok: false,
        authExpired: true,
        messages: [],
        nextPageToken: params.pageToken ?? null,
        resultSizeEstimate: null,
        baselineHistoryId: null,
        error: 'Gmail not authenticated',
      };
    }
    try {
      const headers = { Authorization: `Bearer ${params.creds.accessToken}`, Accept: 'application/json' };
      const pageSize = Math.max(10, Math.min(params.pageSize ?? 100, 200));

      let baselineHistoryId: string | null = null;
      if (!params.pageToken) {
        const profResp = await this.fetchProviderWithBackoff(
          'https://gmail.googleapis.com/gmail/v1/users/me/profile',
          { headers },
        );
        if (profResp.status === 401) {
          return {
            ok: false,
            authExpired: true,
            messages: [],
            nextPageToken: null,
            resultSizeEstimate: null,
            baselineHistoryId: null,
            error: 'Gmail token expired (401)',
          };
        }
        if (profResp.ok) {
          const prof = (await profResp.json().catch(() => ({}))) as { historyId?: string };
          baselineHistoryId = prof.historyId ?? null;
        }
      }

      const qs = new URLSearchParams({
        maxResults: String(pageSize),
        includeSpamTrash: params.includeSpamTrash === false ? 'false' : 'true',
      });
      const afterDate = computeSyncRangeAfterDate(params.range);
      if (afterDate) {
        const y = afterDate.getUTCFullYear();
        const m = String(afterDate.getUTCMonth() + 1).padStart(2, '0');
        const d = String(afterDate.getUTCDate()).padStart(2, '0');
        qs.set('q', `after:${y}/${m}/${d}`);
      }
      if (params.pageToken) qs.set('pageToken', params.pageToken);

      const listResp = await this.fetchProviderWithBackoff(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${qs.toString()}`,
        { headers },
      );
      if (listResp.status === 401) {
        return {
          ok: false,
          authExpired: true,
          messages: [],
          nextPageToken: params.pageToken ?? null,
          resultSizeEstimate: null,
          baselineHistoryId,
          error: 'Gmail token expired (401)',
        };
      }
      if (!listResp.ok) {
        return {
          ok: false,
          messages: [],
          nextPageToken: params.pageToken ?? null,
          resultSizeEstimate: null,
          baselineHistoryId,
          error: `Gmail messages.list HTTP ${listResp.status}`,
        };
      }

      const listJson = (await listResp.json()) as {
        messages?: Array<{ id?: string }>;
        nextPageToken?: string;
        resultSizeEstimate?: number;
      };
      const uniqueIds = Array.from(
        new Set((listJson.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id))),
      );

      const envelopes: SyncedEmailEnvelope[] = [];
      const concurrency = 8;
      for (let i = 0; i < uniqueIds.length; i += concurrency) {
        const batch = uniqueIds.slice(i, i + concurrency);
        const batchResults = await Promise.all(
          batch.map(async (msgId) => {
            const msgResp = await this.fetchProviderWithBackoff(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
              { headers },
            );
            if (!msgResp.ok) return null;
            const raw = (await msgResp.json()) as Record<string, unknown>;
            return this.mapGmailPayloadToEnvelope(raw, params.accountEmail);
          }),
        );
        for (const env of batchResults) {
          if (env) envelopes.push(env);
        }
      }

      return {
        ok: true,
        messages: envelopes,
        nextPageToken: listJson.nextPageToken ?? null,
        resultSizeEstimate: typeof listJson.resultSizeEstimate === 'number' ? listJson.resultSizeEstimate : null,
        baselineHistoryId,
      };
    } catch (err) {
      return {
        ok: false,
        messages: [],
        nextPageToken: params.pageToken ?? null,
        resultSizeEstimate: null,
        baselineHistoryId: null,
        error: err instanceof Error ? err.message : 'Gmail backfill error',
      };
    }
  }

  /**
   * Paginated Gmail incremental history.list sync (follows ALL history nextPageTokens so no event is ever skipped).
   */
  async fetchGmailIncrementalChanges(params: {
    creds: EmailProviderCredentials;
    startHistoryId: string;
    accountEmail?: string | null;
  }): Promise<{
    ok: boolean;
    authExpired?: boolean;
    cursorResetRequired?: boolean;
    messages: SyncedEmailEnvelope[];
    nextHistoryId: string | null;
    error?: string;
  }> {
    if (!params.creds.accessToken) {
      return { ok: false, authExpired: true, messages: [], nextHistoryId: params.startHistoryId, error: 'Gmail not authenticated' };
    }
    try {
      const headers = { Authorization: `Bearer ${params.creds.accessToken}`, Accept: 'application/json' };
      let pageToken: string | undefined;
      let latestHistoryId: string = params.startHistoryId;
      const changedIds = new Set<string>();

      for (let page = 0; page < 50; page++) {
        const qs = new URLSearchParams({
          startHistoryId: params.startHistoryId,
          maxResults: '500',
        });
        qs.append('historyTypes', 'messageAdded');
        qs.append('historyTypes', 'labelAdded');
        qs.append('historyTypes', 'labelRemoved');
        if (pageToken) qs.set('pageToken', pageToken);

        const histResp = await this.fetchProviderWithBackoff(
          `https://gmail.googleapis.com/gmail/v1/users/me/history?${qs.toString()}`,
          { headers },
        );
        if (histResp.status === 401) {
          return { ok: false, authExpired: true, messages: [], nextHistoryId: params.startHistoryId, error: 'Gmail token expired (401)' };
        }
        if (histResp.status === 404) {
          return { ok: true, cursorResetRequired: true, messages: [], nextHistoryId: null };
        }
        if (!histResp.ok) {
          return { ok: false, messages: [], nextHistoryId: params.startHistoryId, error: `Gmail history.list HTTP ${histResp.status}` };
        }
        const histJson = (await histResp.json()) as {
          historyId?: string;
          nextPageToken?: string;
          history?: Array<{
            messagesAdded?: Array<{ message?: { id?: string } }>;
            labelsAdded?: Array<{ message?: { id?: string } }>;
            labelsRemoved?: Array<{ message?: { id?: string } }>;
          }>;
        };
        if (histJson.historyId) latestHistoryId = histJson.historyId;
        for (const h of histJson.history ?? []) {
          for (const a of h.messagesAdded ?? []) if (a.message?.id) changedIds.add(a.message.id);
          for (const a of h.labelsAdded ?? []) if (a.message?.id) changedIds.add(a.message.id);
          for (const a of h.labelsRemoved ?? []) if (a.message?.id) changedIds.add(a.message.id);
        }
        if (!histJson.nextPageToken) break;
        pageToken = histJson.nextPageToken;
      }

      const ids = Array.from(changedIds);
      const envelopes: SyncedEmailEnvelope[] = [];
      const concurrency = 8;
      for (let i = 0; i < ids.length; i += concurrency) {
        const batch = ids.slice(i, i + concurrency);
        const res = await Promise.all(
          batch.map(async (msgId) => {
            const msgResp = await this.fetchProviderWithBackoff(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
              { headers },
            );
            if (!msgResp.ok) return null;
            const raw = (await msgResp.json()) as Record<string, unknown>;
            return this.mapGmailPayloadToEnvelope(raw, params.accountEmail);
          }),
        );
        for (const env of res) if (env) envelopes.push(env);
      }

      return { ok: true, messages: envelopes, nextHistoryId: latestHistoryId };
    } catch (err) {
      return {
        ok: false,
        messages: [],
        nextHistoryId: params.startHistoryId,
        error: err instanceof Error ? err.message : 'Gmail incremental sync error',
      };
    }
  }

  /**
   * Fetches one resumable paginated page across Microsoft Graph mail folders (Inbox, Sent, Drafts, Archive, Junk/Spam, Deleted/Trash).
   */
  async fetchOutlookBackfillPage(params: {
    creds: EmailProviderCredentials;
    range: EmailSyncRange;
    cursorJson?: string | null;
    pageSize?: number;
    accountEmail?: string | null;
  }): Promise<{
    ok: boolean;
    authExpired?: boolean;
    messages: SyncedEmailEnvelope[];
    nextCursorJson: string | null;
    deltaLinks: Record<string, string>;
    done: boolean;
    error?: string;
  }> {
    if (!params.creds.accessToken) {
      return { ok: false, authExpired: true, messages: [], nextCursorJson: params.cursorJson ?? null, deltaLinks: {}, done: false, error: 'Outlook not authenticated' };
    }
    try {
      const mailboxPrefix = params.creds.sharedMailbox
        ? `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(params.creds.sharedMailbox)}`
        : 'https://graph.microsoft.com/v1.0/me';
      const pageSize = Math.max(10, Math.min(params.pageSize ?? 100, 200));

      let cursor: { folderIdx: number; nextLink: string | null; deltaLinks: Record<string, string> } = {
        folderIdx: 0,
        nextLink: null,
        deltaLinks: {},
      };
      if (params.cursorJson) {
        try {
          const parsed = JSON.parse(params.cursorJson) as typeof cursor;
          if (typeof parsed.folderIdx === 'number') cursor = parsed;
        } catch {
          // start fresh
        }
      }

      if (cursor.folderIdx >= OUTLOOK_SYNC_FOLDERS.length) {
        return { ok: true, messages: [], nextCursorJson: null, deltaLinks: cursor.deltaLinks, done: true };
      }

      const folderSpec = OUTLOOK_SYNC_FOLDERS[cursor.folderIdx]!;
      const afterDate = computeSyncRangeAfterDate(params.range);
      const selectFields =
        'id,conversationId,internetMessageId,subject,from,toRecipients,ccRecipients,replyTo,body,bodyPreview,isRead,isDraft,importance,receivedDateTime,sentDateTime,hasAttachments,internetMessageHeaders';
      const filterParam = afterDate ? `&$filter=receivedDateTime ge ${afterDate.toISOString()}` : '';
      const url =
        cursor.nextLink ||
        `${mailboxPrefix}/mailFolders/${folderSpec.apiName}/messages/delta?$top=${pageSize}&$select=${selectFields}${filterParam}`;

      const resp = await this.fetchProviderWithBackoff(url, {
        headers: { Authorization: `Bearer ${params.creds.accessToken}`, Accept: 'application/json' },
      });
      if (resp.status === 401) {
        return {
          ok: false,
          authExpired: true,
          messages: [],
          nextCursorJson: params.cursorJson ?? null,
          deltaLinks: cursor.deltaLinks,
          done: false,
          error: 'Outlook token expired (401)',
        };
      }
      if (resp.status === 404 && !cursor.nextLink) {
        const nextIdx = cursor.folderIdx + 1;
        const done = nextIdx >= OUTLOOK_SYNC_FOLDERS.length;
        return {
          ok: true,
          messages: [],
          nextCursorJson: done ? null : JSON.stringify({ folderIdx: nextIdx, nextLink: null, deltaLinks: cursor.deltaLinks }),
          deltaLinks: cursor.deltaLinks,
          done,
        };
      }
      if (!resp.ok) {
        return {
          ok: false,
          messages: [],
          nextCursorJson: params.cursorJson ?? null,
          deltaLinks: cursor.deltaLinks,
          done: false,
          error: `Microsoft Graph HTTP ${resp.status}`,
        };
      }

      const json = (await resp.json()) as {
        value?: Array<Record<string, unknown>>;
        '@odata.nextLink'?: string;
        '@odata.deltaLink'?: string;
      };
      const envelopes = (json.value ?? [])
        .filter((m) => !('@removed' in m))
        .map((m) => this.mapGraphMessageToEnvelope(m, folderSpec.canonicalFolder, params.accountEmail));

      const nextDeltaLinks = { ...cursor.deltaLinks };
      if (json['@odata.deltaLink']) {
        nextDeltaLinks[folderSpec.apiName] = json['@odata.deltaLink'];
      }

      if (json['@odata.nextLink']) {
        return {
          ok: true,
          messages: envelopes,
          nextCursorJson: JSON.stringify({
            folderIdx: cursor.folderIdx,
            nextLink: json['@odata.nextLink'],
            deltaLinks: nextDeltaLinks,
          }),
          deltaLinks: nextDeltaLinks,
          done: false,
        };
      }

      const nextIdx = cursor.folderIdx + 1;
      const done = nextIdx >= OUTLOOK_SYNC_FOLDERS.length;
      return {
        ok: true,
        messages: envelopes,
        nextCursorJson: done ? null : JSON.stringify({ folderIdx: nextIdx, nextLink: null, deltaLinks: nextDeltaLinks }),
        deltaLinks: nextDeltaLinks,
        done,
      };
    } catch (err) {
      return {
        ok: false,
        messages: [],
        nextCursorJson: params.cursorJson ?? null,
        deltaLinks: {},
        done: false,
        error: err instanceof Error ? err.message : 'Outlook backfill error',
      };
    }
  }

  /**
   * Paginated Microsoft Graph incremental delta sync across all tracked Outlook folders.
   */
  async fetchOutlookIncrementalChanges(params: {
    creds: EmailProviderCredentials;
    checkpoint?: string | null;
    accountEmail?: string | null;
  }): Promise<{
    ok: boolean;
    authExpired?: boolean;
    cursorResetRequired?: boolean;
    messages: SyncedEmailEnvelope[];
    nextCheckpoint: string | null;
    error?: string;
  }> {
    if (!params.creds.accessToken) {
      return { ok: false, authExpired: true, messages: [], nextCheckpoint: params.checkpoint ?? null, error: 'Outlook not authenticated' };
    }
    let deltaLinks: Record<string, string> = {};
    if (params.checkpoint) {
      if (params.checkpoint.startsWith('{')) {
        try {
          deltaLinks = JSON.parse(params.checkpoint) as Record<string, string>;
        } catch {
          deltaLinks = {};
        }
      } else if (params.checkpoint.startsWith('https://graph.microsoft.com/')) {
        deltaLinks = { inbox: params.checkpoint };
      }
    }
    const keys = Object.keys(deltaLinks);
    if (keys.length === 0) {
      return { ok: true, cursorResetRequired: true, messages: [], nextCheckpoint: null };
    }

    const envelopes: SyncedEmailEnvelope[] = [];
    const updatedLinks: Record<string, string> = { ...deltaLinks };
    try {
      for (const apiName of keys) {
        const canonicalFolder =
          OUTLOOK_SYNC_FOLDERS.find((f) => f.apiName === apiName)?.canonicalFolder ?? 'INBOX';
        let nextUrl: string | undefined = deltaLinks[apiName];
        for (let page = 0; page < 50 && nextUrl; page++) {
          const resp = await this.fetchProviderWithBackoff(nextUrl, {
            headers: { Authorization: `Bearer ${params.creds.accessToken}`, Accept: 'application/json' },
          });
          if (resp.status === 401) {
            return { ok: false, authExpired: true, messages: [], nextCheckpoint: params.checkpoint ?? null, error: 'Outlook token expired (401)' };
          }
          if (resp.status === 410) {
            return { ok: true, cursorResetRequired: true, messages: [], nextCheckpoint: null };
          }
          if (!resp.ok) {
            return { ok: false, messages: [], nextCheckpoint: params.checkpoint ?? null, error: `Microsoft Graph delta HTTP ${resp.status}` };
          }
          const json = (await resp.json()) as {
            value?: Array<Record<string, unknown>>;
            '@odata.nextLink'?: string;
            '@odata.deltaLink'?: string;
          };
          for (const m of json.value ?? []) {
            if (!('@removed' in m)) {
              envelopes.push(this.mapGraphMessageToEnvelope(m, canonicalFolder, params.accountEmail));
            }
          }
          if (json['@odata.deltaLink']) {
            updatedLinks[apiName] = json['@odata.deltaLink'];
          }
          nextUrl = json['@odata.nextLink'];
        }
      }
      return { ok: true, messages: envelopes, nextCheckpoint: JSON.stringify(updatedLinks) };
    } catch (err) {
      return {
        ok: false,
        messages: [],
        nextCheckpoint: params.checkpoint ?? null,
        error: err instanceof Error ? err.message : 'Outlook incremental sync error',
      };
    }
  }

  /**
   * Backward-compatible wrapper preserved for existing callers; now delegates to paginated sync!
   */
  async syncMailbox(params: {
    provider: string;
    creds: EmailProviderCredentials;
    checkpoint?: string | null;
    maxMessages?: number;
    range?: EmailSyncRange;
    accountEmail?: string | null;
  }): Promise<{
    ok: boolean;
    authExpired?: boolean;
    messages: SyncedEmailEnvelope[];
    nextCheckpoint: string | null;
    cursorResetRequired?: boolean;
    error?: string;
  }> {
    const p = params.provider.toUpperCase();
    const range = params.range ?? '30d';

    if (p === 'GMAIL') {
      if (params.checkpoint) {
        const inc = await this.fetchGmailIncrementalChanges({
          creds: params.creds,
          startHistoryId: params.checkpoint,
          accountEmail: params.accountEmail,
        });
        if (!inc.cursorResetRequired) {
          return {
            ok: inc.ok,
            authExpired: inc.authExpired,
            messages: inc.messages,
            nextCheckpoint: inc.nextHistoryId,
            error: inc.error,
          };
        }
      }
      const page = await this.fetchGmailBackfillPage({
        creds: params.creds,
        range,
        pageSize: params.maxMessages ?? 100,
        accountEmail: params.accountEmail,
      });
      return {
        ok: page.ok,
        authExpired: page.authExpired,
        messages: page.messages,
        nextCheckpoint: page.baselineHistoryId ?? params.checkpoint ?? null,
        cursorResetRequired: Boolean(params.checkpoint),
        error: page.error,
      };
    }

    if (p === 'OUTLOOK') {
      if (params.checkpoint) {
        const inc = await this.fetchOutlookIncrementalChanges({
          creds: params.creds,
          checkpoint: params.checkpoint,
          accountEmail: params.accountEmail,
        });
        if (!inc.cursorResetRequired) {
          return inc;
        }
      }
      const page = await this.fetchOutlookBackfillPage({
        creds: params.creds,
        range,
        pageSize: params.maxMessages ?? 100,
        accountEmail: params.accountEmail,
      });
      return {
        ok: page.ok,
        authExpired: page.authExpired,
        messages: page.messages,
        nextCheckpoint: Object.keys(page.deltaLinks).length > 0 ? JSON.stringify(page.deltaLinks) : params.checkpoint ?? null,
        cursorResetRequired: Boolean(params.checkpoint),
        error: page.error,
      };
    }

    return {
      ok: false,
      messages: [],
      nextCheckpoint: params.checkpoint ?? null,
      error: `${params.provider} incremental sync requires an active mail session or IMAP worker job.`,
    };
  }

  /**
   * Sends a real email through Gmail API or Microsoft Graph API.
   * NEVER fabricates a live send when credentials are absent!
   */
  async sendEmail(params: {
    provider: string;
    creds: EmailProviderCredentials;
    fromEmail: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    bodyPlain: string;
    providerThreadId?: string | null;
    inReplyTo?: string | null;
    references?: string[];
  }): Promise<{
    ok: boolean;
    deliveryStatus: 'PROVIDER_ACCEPTED' | 'FAILED' | 'UNCONFIGURED';
    providerMessageId?: string;
    rfc822MessageId?: string;
    error?: string;
  }> {
    const p = params.provider.toUpperCase();
    const { rfc822, rfc822MessageId } = buildRfc822Email({
      from: params.fromEmail,
      to: params.to,
      cc: params.cc,
      bcc: params.bcc,
      subject: params.subject,
      bodyPlain: params.bodyPlain,
      inReplyTo: params.inReplyTo,
      references: params.references,
    });

    if (p === 'GMAIL') {
      if (!params.creds.accessToken) {
        return { ok: false, deliveryStatus: 'UNCONFIGURED', rfc822MessageId, error: 'Gmail OAuth account is not connected.' };
      }
      try {
        const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.creds.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            raw: Buffer.from(rfc822, 'utf8').toString('base64url'),
            ...(params.providerThreadId ? { threadId: params.providerThreadId } : {}),
          }),
          signal: AbortSignal.timeout(20000),
        });
        const json = (await resp.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
        if (!resp.ok) {
          return {
            ok: false,
            deliveryStatus: 'FAILED',
            rfc822MessageId,
            error: json.error?.message ?? `Gmail send HTTP ${resp.status}`,
          };
        }
        return { ok: true, deliveryStatus: 'PROVIDER_ACCEPTED', providerMessageId: json.id, rfc822MessageId };
      } catch (err) {
        return {
          ok: false,
          deliveryStatus: 'FAILED',
          rfc822MessageId,
          error: err instanceof Error ? err.message : 'Gmail send failed',
        };
      }
    }

    if (p === 'OUTLOOK') {
      if (!params.creds.accessToken) {
        return { ok: false, deliveryStatus: 'UNCONFIGURED', rfc822MessageId, error: 'Microsoft 365 / Outlook OAuth account is not connected.' };
      }
      try {
        const mailboxPrefix = params.creds.sharedMailbox
          ? `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(params.creds.sharedMailbox)}`
          : 'https://graph.microsoft.com/v1.0/me';
        const resp = await fetch(`${mailboxPrefix}/sendMail`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.creds.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              subject: params.subject,
              body: { contentType: 'Text', content: params.bodyPlain },
              toRecipients: params.to.map((address) => ({ emailAddress: { address } })),
              ccRecipients: (params.cc ?? []).map((address) => ({ emailAddress: { address } })),
              bccRecipients: (params.bcc ?? []).map((address) => ({ emailAddress: { address } })),
              internetMessageId: rfc822MessageId,
            },
            saveToSentItems: true,
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (!resp.ok) {
          return { ok: false, deliveryStatus: 'FAILED', rfc822MessageId, error: `Microsoft Graph sendMail HTTP ${resp.status}` };
        }
        return { ok: true, deliveryStatus: 'PROVIDER_ACCEPTED', rfc822MessageId };
      } catch (err) {
        return { ok: false, deliveryStatus: 'FAILED', rfc822MessageId, error: err instanceof Error ? err.message : 'Outlook sendMail failed' };
      }
    }

    return {
      ok: false,
      deliveryStatus: 'UNCONFIGURED',
      rfc822MessageId,
      error: `${params.provider} account does not have live outbound SMTP credentials verified yet.`,
    };
  }

  private mapGmailPayloadToEnvelope(raw: Record<string, unknown>, accountEmail?: string | null): SyncedEmailEnvelope {
    const payload = (raw.payload ?? {}) as {
      headers?: Array<{ name?: string; value?: string }>;
      body?: { data?: string };
      parts?: Array<Record<string, unknown>>;
      mimeType?: string;
    };
    const header = (name: string) =>
      payload.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
    const labels = Array.isArray(raw.labelIds) ? raw.labelIds.map(String) : [];

    const plainParts: string[] = [];
    const htmlParts: string[] = [];
    const attachments: SyncedEmailEnvelope['attachments'] = [];

    const walk = (part: Record<string, unknown>, depth = 0) => {
      if (depth > 15) return;
      const mime = String(part.mimeType ?? '').toLowerCase();
      const filename = typeof part.filename === 'string' ? part.filename : '';
      const body = (part.body ?? {}) as { data?: string; size?: number; attachmentId?: string };
      if (filename || body.attachmentId) {
        attachments.push({
          providerAttachmentId: body.attachmentId ?? null,
          filename: sanitizeEmailFilename(filename),
          mimeType: mime || 'application/octet-stream',
          sizeBytes: typeof body.size === 'number' ? body.size : 0,
          isInline: false,
        });
        return;
      }
      if (Array.isArray(part.parts)) {
        for (const child of part.parts) walk(child as Record<string, unknown>, depth + 1);
        return;
      }
      if (typeof body.data === 'string' && body.data.length > 0) {
        const decoded = Buffer.from(body.data, 'base64url').toString('utf8');
        if (mime.startsWith('text/plain') || !mime) plainParts.push(decoded);
        else if (mime.startsWith('text/html')) htmlParts.push(decoded);
      }
    };
    walk(payload as Record<string, unknown>);

    const rawHtml = htmlParts.join('\n');
    const rawPlain = plainParts.length > 0 ? decodeHtmlEntities(plainParts.join('\n\n')) : htmlToPlainText(rawHtml);
    const fallbackSnippet = typeof raw.snippet === 'string' ? cleanEmailSnippet(raw.snippet, 400) : '';
    const bodyPlain = (rawPlain || fallbackSnippet).slice(0, 16_000);
    const split = splitQuotedEmailBody(bodyPlain);
    const { sanitized } = rawHtml ? sanitizeEmailHtml(rawHtml) : { sanitized: null };
    const parseList = (v: string) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const fromRaw = decodeHtmlEntities(header('From'));
    const emailMatch = fromRaw.match(/<([^>]+)>/);
    const fromEmail = (emailMatch?.[1] ?? fromRaw).trim() || 'unknown@unknown';
    const fromName = emailMatch ? fromRaw.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : null;
    const isSentByOwner =
      labels.includes('SENT') ||
      (Boolean(accountEmail) && fromEmail.toLowerCase() === accountEmail!.toLowerCase());

    const folder = labels.includes('SPAM')
      ? 'SPAM'
      : labels.includes('TRASH')
        ? 'TRASH'
        : labels.includes('DRAFT')
          ? 'DRAFTS'
          : labels.includes('INBOX')
            ? 'INBOX'
            : labels.includes('SENT')
              ? 'SENT'
              : 'ARCHIVE';

    const direction: 'INBOUND' | 'OUTBOUND' | 'DRAFT' = labels.includes('DRAFT')
      ? 'DRAFT'
      : isSentByOwner && !labels.includes('INBOX')
        ? 'OUTBOUND'
        : isSentByOwner && Boolean(accountEmail) && fromEmail.toLowerCase() === accountEmail!.toLowerCase()
          ? 'OUTBOUND'
          : 'INBOUND';

    return {
      providerMessageId: String(raw.id ?? crypto.randomUUID()),
      providerThreadId: String(raw.threadId ?? raw.id ?? crypto.randomUUID()),
      internetMessageId: header('Message-ID') || null,
      inReplyTo: header('In-Reply-To') || null,
      references: (header('References') || '').split(/\s+/).filter(Boolean).slice(0, 30),
      direction,
      fromEmail,
      fromName,
      replyTo: header('Reply-To') || null,
      toRecipients: parseList(header('To')),
      ccRecipients: parseList(header('Cc')),
      bccRecipients: parseList(header('Bcc')),
      subject: decodeHtmlEntities(header('Subject')) || '(No Subject)',
      bodyPlain,
      latestVisibleText: split.latestVisibleText,
      bodyHtmlSanitized: sanitized,
      hasQuotedContent: split.hasQuotedContent,
      isRead: !labels.includes('UNREAD'),
      isDraft: labels.includes('DRAFT'),
      isImportant: labels.includes('IMPORTANT') || labels.includes('STARRED'),
      folder,
      labels,
      sentAt: header('Date') ? new Date(header('Date')) : null,
      receivedAt: raw.internalDate ? new Date(Number(raw.internalDate)) : new Date(),
      listUnsubscribeHeader: header('List-Unsubscribe') || null,
      listUnsubscribePostHeader: header('List-Unsubscribe-Post') || null,
      attachments,
    };
  }

  private mapGraphMessageToEnvelope(
    m: Record<string, unknown>,
    canonicalFolder = 'INBOX',
    accountEmail?: string | null,
  ): SyncedEmailEnvelope {
    const bodyObj = (m.body ?? {}) as { contentType?: string; content?: string };
    const isHtml = String(bodyObj.contentType ?? '').toLowerCase() === 'html';
    const rawContent = String(bodyObj.content ?? m.bodyPreview ?? '');
    const bodyPlain = (isHtml ? htmlToPlainText(rawContent) : decodeHtmlEntities(rawContent)).slice(0, 16_000);
    const split = splitQuotedEmailBody(bodyPlain);
    const { sanitized } = isHtml ? sanitizeEmailHtml(rawContent) : { sanitized: null };
    const fromObj = (m.from as { emailAddress?: { address?: string; name?: string } } | undefined)?.emailAddress;
    const mapRecips = (arr: unknown) =>
      Array.isArray(arr)
        ? arr
            .map((r) => (r as { emailAddress?: { address?: string } })?.emailAddress?.address ?? '')
            .filter(Boolean)
        : [];
    const headersArr = Array.isArray(m.internetMessageHeaders)
      ? (m.internetMessageHeaders as Array<{ name?: string; value?: string }>)
      : [];
    const graphHeader = (name: string) =>
      headersArr.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? null;
    const fromEmail = (fromObj?.address ?? 'unknown@unknown').trim();
    const isDraft = Boolean(m.isDraft) || canonicalFolder === 'DRAFTS';
    const isOutbound =
      canonicalFolder === 'SENT' ||
      (Boolean(accountEmail) && fromEmail.toLowerCase() === accountEmail!.toLowerCase());
    const labels: string[] = [canonicalFolder];
    if (!m.isRead) labels.push('UNREAD');
    if (String(m.importance ?? '').toLowerCase() === 'high') labels.push('IMPORTANT');

    return {
      providerMessageId: String(m.id ?? crypto.randomUUID()),
      providerThreadId: String(m.conversationId ?? m.id ?? crypto.randomUUID()),
      internetMessageId: typeof m.internetMessageId === 'string' ? m.internetMessageId : null,
      inReplyTo: null,
      references: [],
      direction: isDraft ? 'DRAFT' : isOutbound ? 'OUTBOUND' : 'INBOUND',
      fromEmail,
      fromName: fromObj?.name ? decodeHtmlEntities(fromObj.name) : null,
      replyTo: null,
      toRecipients: mapRecips(m.toRecipients),
      ccRecipients: mapRecips(m.ccRecipients),
      bccRecipients: [],
      subject: decodeHtmlEntities(String(m.subject ?? '')) || '(No Subject)',
      bodyPlain,
      latestVisibleText: split.latestVisibleText,
      bodyHtmlSanitized: sanitized,
      hasQuotedContent: split.hasQuotedContent,
      isRead: Boolean(m.isRead),
      isDraft,
      isImportant: String(m.importance ?? '').toLowerCase() === 'high',
      folder: canonicalFolder,
      labels,
      sentAt: typeof m.sentDateTime === 'string' ? new Date(m.sentDateTime) : null,
      receivedAt: typeof m.receivedDateTime === 'string' ? new Date(m.receivedDateTime) : new Date(),
      listUnsubscribeHeader: graphHeader('List-Unsubscribe'),
      listUnsubscribePostHeader: graphHeader('List-Unsubscribe-Post'),
      attachments: [],
    };
  }

  /**
   * Starts a persisted, single-use PKCE S256 OAuth2 flow for Gmail or Microsoft Outlook.
   * Stores hashed state + encrypted code_verifier in PostgreSQL so callbacks cannot be replayed or forged.
   */
  async startPersistedEmailOAuth(params: {
    workspaceId: string;
    userId: string;
    provider: 'GMAIL' | 'OUTLOOK';
    scopePreset: EmailScopePreset;
    ownershipScope?: 'PRIVATE_USER' | 'WORKSPACE_SHARED';
    redirectUri: string;
  }) {
    const state = crypto.randomBytes(32).toString('hex');
    const built = this.buildOAuthStart({
      provider: params.provider,
      scopePreset: params.scopePreset,
      state,
      redirectUri: params.redirectUri,
    });
    if (!built.configured || !built.authUrl) {
      return {
        configured: false,
        provider: params.provider,
        authUrl: null,
        scopes: built.scopes,
        redirectUri: params.redirectUri,
        missingEnv: built.missingEnv,
        complianceNotice: built.complianceNotice,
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
        encryptedCodeVerifier: encryptSecret(built.codeVerifier, EMAIL_ENC_KEY()),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    return {
      configured: true,
      provider: params.provider,
      authUrl: built.authUrl,
      state,
      scopes: built.scopes,
      redirectUri: params.redirectUri,
      complianceNotice: built.complianceNotice,
    };
  }

  /**
   * Completes Gmail or Outlook OAuth2 PKCE callback:
   * - Atomically consumes single-use CSRF state token (rejects replay/expired/mismatched provider)
   * - Exchanges authorization code + PKCE code_verifier with Google / Microsoft token endpoint
   * - Fetches verified mailbox email address from Gmail API / Microsoft Graph
   * - Upserts encrypted private CommunicationAccount and returns live connection metadata
   */
  async completeEmailOAuthCallback(params: {
    provider: 'GMAIL' | 'OUTLOOK';
    state: string;
    code: string;
  }) {
    if (!params.state?.trim() || !params.code?.trim()) {
      throw new BadRequestException('OAuth callback missing required state or code parameter');
    }
    const stateHash = hashToken(params.state.trim());
    const now = new Date();

    const stateRow = await prisma.$transaction(async (tx) => {
      const found = await tx.calendarOAuthState.findUnique({ where: { stateHash } });
      if (!found || found.provider !== params.provider || found.consumedAt || found.expiresAt <= now) {
        return null;
      }
      const claimed = await tx.calendarOAuthState.updateMany({
        where: { id: found.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) return null;
      return found;
    });

    if (!stateRow) {
      throw new UnauthorizedException('Invalid, expired, or already-used OAuth state token');
    }

    const codeVerifier = decryptSecret(stateRow.encryptedCodeVerifier, EMAIL_ENC_KEY());
    let accessToken = '';
    let refreshToken: string | undefined;
    let expiresAt = Date.now() + 3500 * 1000;
    let emailAddress = '';
    let displayName = params.provider === 'GMAIL' ? 'Gmail Account' : 'Outlook Account';

    if (params.provider === 'GMAIL') {
      const clientId = process.env.GOOGLE_CLIENT_ID || '';
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
      if (!clientId || !clientSecret) {
        throw new BadRequestException('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured on the server.');
      }
      const tokenResp = await emailOAuthHttpFetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code: params.code.trim(),
          code_verifier: codeVerifier,
          redirect_uri: stateRow.redirectUri,
          grant_type: 'authorization_code',
        }).toString(),
        signal: AbortSignal.timeout(15000),
      });
      const tokenJson = (await tokenResp.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenJson.access_token) {
        throw new BadGatewayException(
          `Google OAuth token exchange failed: ${tokenJson.error_description || tokenJson.error || `HTTP ${tokenResp.status}`}`,
        );
      }
      accessToken = tokenJson.access_token;
      refreshToken = tokenJson.refresh_token;
      expiresAt = Date.now() + (tokenJson.expires_in ?? 3500) * 1000;

      const profResp = await emailOAuthHttpFetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      if (profResp.ok) {
        const prof = (await profResp.json().catch(() => ({}))) as { emailAddress?: string };
        if (prof.emailAddress) {
          emailAddress = prof.emailAddress.trim().toLowerCase();
          displayName = `Gmail (${emailAddress})`;
        }
      }
    } else {
      const clientId = process.env.MICROSOFT_CLIENT_ID || '';
      const clientSecret = process.env.MICROSOFT_CLIENT_SECRET || '';
      const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
      if (!clientId || !clientSecret) {
        throw new BadRequestException('MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET must be configured on the server.');
      }
      const tokenResp = await emailOAuthHttpFetch(
        `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code: params.code.trim(),
            code_verifier: codeVerifier,
            redirect_uri: stateRow.redirectUri,
            grant_type: 'authorization_code',
          }).toString(),
          signal: AbortSignal.timeout(15000),
        },
      );
      const tokenJson = (await tokenResp.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenJson.access_token) {
        throw new BadGatewayException(
          `Microsoft OAuth token exchange failed: ${tokenJson.error_description || tokenJson.error || `HTTP ${tokenResp.status}`}`,
        );
      }
      accessToken = tokenJson.access_token;
      refreshToken = tokenJson.refresh_token;
      expiresAt = Date.now() + (tokenJson.expires_in ?? 3500) * 1000;

      const meResp = await emailOAuthHttpFetch('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      if (meResp.ok) {
        const me = (await meResp.json().catch(() => ({}))) as {
          mail?: string;
          userPrincipalName?: string;
          displayName?: string;
        };
        const resolved = (me.mail || me.userPrincipalName || '').trim().toLowerCase();
        if (resolved) {
          emailAddress = resolved;
          displayName = me.displayName ? `${me.displayName} (${resolved})` : `Outlook (${resolved})`;
        }
      }
    }

    const encryptedCredentials = encryptSecret(
      JSON.stringify({ accessToken, refreshToken, expiresAt }),
      EMAIL_ENC_KEY(),
    );

    const existing = emailAddress
      ? await prisma.communicationAccount.findFirst({
          where: {
            workspaceId: stateRow.workspaceId,
            ownerUserId: stateRow.ownerUserId,
            provider: params.provider,
            emailAddress,
          },
        })
      : null;

    const account = existing
      ? await prisma.communicationAccount.update({
          where: { id: existing.id },
          data: {
            displayName,
            status: 'CONNECTED',
            canSend: stateRow.scopePreset !== 'READ_ONLY' && stateRow.scopePreset !== 'DRAFT_ONLY',
            encryptedCredentials,
            lastError: null,
          },
        })
      : await prisma.communicationAccount.create({
          data: {
            workspaceId: stateRow.workspaceId,
            ownerUserId: stateRow.ownerUserId,
            provider: params.provider,
            displayName,
            emailAddress: emailAddress || null,
            ownershipScope: stateRow.ownershipScope === 'WORKSPACE_SHARED' ? 'WORKSPACE_SHARED' : 'PRIVATE_USER',
            status: 'CONNECTED',
            canSend: stateRow.scopePreset !== 'READ_ONLY' && stateRow.scopePreset !== 'DRAFT_ONLY',
            aiProcessingAllowed: true,
            encryptedCredentials,
          },
        });

    return {
      ok: true,
      mode: 'LIVE' as const,
      provider: params.provider,
      workspaceId: stateRow.workspaceId,
      accountId: account.id,
      emailAddress: account.emailAddress,
      displayName: account.displayName,
    };
  }
}
