import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, prisma } from '@tazko/database';
import { decryptSecret, encryptSecret } from '@tazko/security';
import {
  EmailConnectorsService,
  normalizeSyncRange,
  type EmailProviderCredentials,
  type EmailSyncRange,
  type SyncedEmailEnvelope,
} from './email-connectors.service.js';
import {
  classifyCommunicationPriority,
  cleanEmailSnippet,
  computeEmailContentHash,
  decodeHtmlEntities,
  sanitizeEmailFilename,
} from './email-utils.js';

const ENC_KEY = () =>
  process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/**
 * Durable, paginated, resumable Email Synchronization & Thread Aggregation Service.
 * - Handles Gmail & Microsoft Graph multi-page historical backfill (`7d | 30d | 90d | 1y | all`)
 * - Handles incremental delta/history sync without ever skipping messages or advancing checkpoints prematurely
 * - Handles OAuth token auto-refresh, rate-limit backoff, deduplication, cancellation & progress persistence
 * - NEVER sends every historical email to AI models (deterministic classification only; AI runs on demand)
 */
@Injectable()
export class EmailSyncService {
  private readonly logger = new Logger(EmailSyncService.name);

  constructor(@Inject(EmailConnectorsService) private readonly connectors: EmailConnectorsService) {}

  private decryptCreds(enc: string | null): EmailProviderCredentials {
    if (!enc) return {};
    try {
      return JSON.parse(decryptSecret(enc, ENC_KEY())) as EmailProviderCredentials;
    } catch {
      return {};
    }
  }

  private async ensureFreshCreds(
    account: { id: string; provider: string; encryptedCredentials: string | null },
    forceRefresh = false,
  ): Promise<{ ok: boolean; creds: EmailProviderCredentials; error?: string }> {
    const creds = this.decryptCreds(account.encryptedCredentials);
    const p = account.provider.toUpperCase();
    if (p !== 'GMAIL' && p !== 'OUTLOOK') return { ok: true, creds };

    const expiresSoon = typeof creds.expiresAt === 'number' && creds.expiresAt < Date.now() + 2 * 60_000;
    if (!forceRefresh && creds.accessToken && !expiresSoon) {
      return { ok: true, creds };
    }
    if (!creds.refreshToken) {
      if (creds.accessToken && !forceRefresh) return { ok: true, creds };
      return { ok: false, creds, error: 'OAuth session expired and no refresh token is stored — reconnect account.' };
    }

    const refreshed = await this.connectors.refreshOAuthToken(p, creds);
    if (!refreshed.ok || !refreshed.accessToken) {
      await prisma.communicationAccount.update({
        where: { id: account.id },
        data: { status: 'AUTH_EXPIRED', lastError: refreshed.error ?? 'Token refresh failed' },
      });
      return { ok: false, creds, error: refreshed.error ?? 'Token refresh failed' };
    }

    const nextCreds: EmailProviderCredentials = {
      ...creds,
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt ?? Date.now() + 3500 * 1000,
    };
    await prisma.communicationAccount.update({
      where: { id: account.id },
      data: {
        encryptedCredentials: encryptSecret(JSON.stringify(nextCreds), ENC_KEY()),
        status: 'CONNECTED',
        lastError: null,
      },
    });
    return { ok: true, creds: nextCreds };
  }

  /**
   * Computes canonical thread folder & flags authoritatively from the thread's actual messages
   * so re-syncing never inflates unreadCount/messageCount and archived/spam/trash threads never leak into Inbox.
   */
  async recomputeThreadAggregates(workspaceId: string, threadId: string) {
    const [thread, messages] = await Promise.all([
      prisma.emailThread.findUnique({ where: { id: threadId } }),
      prisma.emailMessage.findMany({
        where: { threadId },
        orderBy: { receivedAt: 'asc' },
      }),
    ]);
    if (!thread || messages.length === 0) return null;

    const latest = messages[messages.length - 1]!;
    const unreadCount = messages.filter((m) => !m.isRead && m.folder !== 'TRASH' && m.folder !== 'SPAM').length;
    const hasInbox = messages.some((m) => m.folder === 'INBOX');
    const hasSent = messages.some((m) => m.folder === 'SENT' || m.direction === 'OUTBOUND');
    const hasDraft = messages.some((m) => m.folder === 'DRAFTS' || m.isDraft);
    const allSpam = messages.every((m) => m.folder === 'SPAM');
    const allTrash = messages.every((m) => m.folder === 'TRASH');
    const hasSpam = allSpam || latest.folder === 'SPAM';
    const hasTrash = allTrash || latest.folder === 'TRASH';

    const folder = hasTrash
      ? 'TRASH'
      : hasSpam
        ? 'SPAM'
        : hasInbox
          ? 'INBOX'
          : hasDraft && !hasSent
            ? 'DRAFTS'
            : hasSent
              ? 'SENT'
              : 'ARCHIVE';

    const isArchived = folder === 'ARCHIVE';
    const isStarred = messages.some((m) => Array.isArray(m.labelsJson) && m.labelsJson.map(String).includes('STARRED'));
    const allLabels = Array.from(
      new Set(messages.flatMap((m) => (Array.isArray(m.labelsJson) ? m.labelsJson.map(String) : []))),
    );
    const participants = Array.from(
      new Set(
        messages.flatMap((m) => [
          m.fromEmail,
          ...(Array.isArray(m.toRecipientsJson) ? m.toRecipientsJson.map(String) : []),
        ]),
      ),
    ).filter(Boolean);

    // Deterministic priority based on latest message (never calls AI during sync!)
    const recipientProfile = await prisma.recipientProfile.findUnique({
      where: { workspaceId_emailOrHandle: { workspaceId, emailOrHandle: latest.fromEmail.toLowerCase() } },
    });
    const priorityInfo = classifyCommunicationPriority({
      subject: latest.subject,
      latestText: latest.latestVisibleText,
      senderEmail: latest.fromEmail,
      recipientCategory: recipientProfile?.category,
      isVipSender: recipientProfile?.isVip,
      labels: allLabels,
      listUnsubscribeHeader: latest.listUnsubscribeHeader,
      isReplyPending: latest.direction === 'INBOUND' && !latest.isDraft && folder === 'INBOX',
    });

    const cleanSnippet = cleanEmailSnippet(latest.latestVisibleText || latest.bodyPlain, 220);

    return prisma.emailThread.update({
      where: { id: threadId },
      data: {
        subject: decodeHtmlEntities(latest.subject) || thread.subject,
        participantsJson: participants as Prisma.InputJsonValue,
        snippet: cleanSnippet,
        messageCount: messages.length,
        unreadCount,
        folder,
        hasSent,
        hasDraft,
        isSpam: hasSpam,
        isTrash: hasTrash,
        isArchived,
        isStarred,
        labelsJson: allLabels as Prisma.InputJsonValue,
        ...(thread.priorityLockedByUser
          ? {}
          : { priority: priorityInfo.priority, priorityReason: priorityInfo.reason }),
        needsReply: latest.direction === 'INBOUND' && folder === 'INBOX' ? priorityInfo.needsReply : false,
        openQuestionsJson: priorityInfo.extractedQuestions as Prisma.InputJsonValue,
        deadlinesJson: priorityInfo.extractedDeadlines as Prisma.InputJsonValue,
        incrementalSummary: `${decodeHtmlEntities(latest.fromName || latest.fromEmail)}: ${cleanSnippet}`,
        lastMessageAt: latest.receivedAt,
      },
    });
  }

  /**
   * Idempotent, deduplicated envelope upsert.
   * Safe to run repeatedly on overlapping historical pages or incremental retries.
   */
  async upsertEmailEnvelope(
    workspaceId: string,
    accountId: string,
    env: SyncedEmailEnvelope,
    projectTag?: string,
    extraAttachments?: Array<{ filename: string; mimeType: string; sizeBytes: number; extractedText?: string }>,
  ) {
    const cleanSubject = decodeHtmlEntities(env.subject) || '(No Subject)';
    const cleanBodyPlain = decodeHtmlEntities(env.bodyPlain || '');
    const cleanLatestVisible = decodeHtmlEntities(env.latestVisibleText || cleanBodyPlain);
    const cleanFromName = env.fromName ? decodeHtmlEntities(env.fromName) : null;
    const cleanSnippet = cleanEmailSnippet(cleanLatestVisible, 220);

    const existingMsg = await prisma.emailMessage.findUnique({
      where: { accountId_providerMessageId: { accountId, providerMessageId: env.providerMessageId } },
      select: { id: true, threadId: true },
    });

    let threadId = existingMsg?.threadId;
    if (!threadId) {
      const existingThread = await prisma.emailThread.findUnique({
        where: { accountId_providerThreadId: { accountId, providerThreadId: env.providerThreadId } },
        select: { id: true },
      });
      if (existingThread) {
        threadId = existingThread.id;
      } else {
        const createdThread = await prisma.emailThread.create({
          data: {
            workspaceId,
            accountId,
            providerThreadId: env.providerThreadId,
            subject: cleanSubject,
            snippet: cleanSnippet,
            folder: env.folder || 'INBOX',
            hasSent: env.folder === 'SENT' || env.direction === 'OUTBOUND',
            hasDraft: env.folder === 'DRAFTS' || env.isDraft,
            isSpam: env.folder === 'SPAM',
            isTrash: env.folder === 'TRASH',
            isArchived: env.folder === 'ARCHIVE',
            labelsJson: env.labels as Prisma.InputJsonValue,
            projectTag: projectTag ?? null,
            lastMessageAt: env.receivedAt,
          },
        });
        threadId = createdThread.id;
      }
    } else if (projectTag) {
      await prisma.emailThread.update({ where: { id: threadId }, data: { projectTag } });
    }

    const contentHash = computeEmailContentHash({
      subject: cleanSubject,
      bodyPlain: cleanBodyPlain,
      fromEmail: env.fromEmail,
      receivedAt: env.receivedAt,
    });

    const msg = await prisma.emailMessage.upsert({
      where: { accountId_providerMessageId: { accountId, providerMessageId: env.providerMessageId } },
      create: {
        workspaceId,
        accountId,
        threadId,
        providerMessageId: env.providerMessageId,
        internetMessageId: env.internetMessageId ?? null,
        inReplyTo: env.inReplyTo ?? null,
        referencesJson: env.references as Prisma.InputJsonValue,
        direction: env.direction,
        fromEmail: env.fromEmail,
        fromName: cleanFromName,
        replyTo: env.replyTo ?? null,
        toRecipientsJson: env.toRecipients as Prisma.InputJsonValue,
        ccRecipientsJson: env.ccRecipients as Prisma.InputJsonValue,
        bccRecipientsJson: env.bccRecipients as Prisma.InputJsonValue,
        subject: cleanSubject,
        bodyPlain: cleanBodyPlain,
        latestVisibleText: cleanLatestVisible,
        bodyHtmlSanitized: env.bodyHtmlSanitized ?? null,
        hasQuotedContent: env.hasQuotedContent,
        isRead: env.isRead,
        isDraft: env.isDraft,
        isImportant: env.isImportant,
        folder: env.folder || 'INBOX',
        labelsJson: env.labels as Prisma.InputJsonValue,
        deliveryStatus: env.direction === 'DRAFT' ? 'DRAFT' : env.direction === 'OUTBOUND' ? 'SENT' : 'RECEIVED',
        sentAt: env.sentAt ?? null,
        receivedAt: env.receivedAt,
        contentHash,
        listUnsubscribeHeader: env.listUnsubscribeHeader ?? null,
        listUnsubscribePostHeader: env.listUnsubscribePostHeader ?? null,
      },
      update: {
        subject: cleanSubject,
        fromName: cleanFromName,
        bodyPlain: cleanBodyPlain,
        latestVisibleText: cleanLatestVisible,
        isRead: env.isRead,
        isDraft: env.isDraft,
        isImportant: env.isImportant,
        folder: env.folder || 'INBOX',
        labelsJson: env.labels as Prisma.InputJsonValue,
        ...(env.listUnsubscribeHeader ? { listUnsubscribeHeader: env.listUnsubscribeHeader } : {}),
        ...(env.listUnsubscribePostHeader ? { listUnsubscribePostHeader: env.listUnsubscribePostHeader } : {}),
      },
    });

    // Only insert attachment metadata on NEW message creation (prevents duplicate attachments on re-sync!)
    const createdAttachments: string[] = [];
    if (!existingMsg) {
      const attachmentsToCreate = extraAttachments ?? env.attachments;
      for (const att of attachmentsToCreate) {
        const createdAtt = await prisma.emailAttachment.create({
          data: {
            workspaceId,
            accountId,
            messageId: msg.id,
            providerAttachmentId: 'providerAttachmentId' in att ? (att.providerAttachmentId ?? null) : null,
            filename: sanitizeEmailFilename(att.filename),
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            isInline: 'isInline' in att ? Boolean(att.isInline) : false,
            extractedText: 'extractedText' in att ? (att.extractedText ?? null) : null,
          },
        });
        createdAttachments.push(createdAtt.id);
      }
    }

    const updatedThread = await this.recomputeThreadAggregates(workspaceId, threadId);
    return {
      threadId,
      messageId: msg.id,
      isNew: !existingMsg,
      priority: updatedThread?.priority ?? 'ROUTINE',
      priorityReason: updatedThread?.priorityReason ?? '',
      needsReply: updatedThread?.needsReply ?? false,
      attachmentIds: createdAttachments,
    };
  }

  /**
   * Executes incremental or resumable multi-page historical backfill synchronization for Gmail or Outlook.
   * Persists progress & resume cursor after EVERY page so sync survives restarts and supports cancellation.
   */
  async runAccountSync(params: {
    workspaceId: string;
    accountId: string;
    mode?: 'incremental' | 'backfill';
    range?: EmailSyncRange;
    resetCursor?: boolean;
    maxPages?: number;
    pageSize?: number;
  }): Promise<{
    ok: boolean;
    mode: 'incremental' | 'backfill';
    range: EmailSyncRange;
    persistedCount: number;
    newMessagesCount: number;
    pagesProcessed: number;
    completed: boolean;
    cancelled: boolean;
    hasMorePages: boolean;
    totalEstimated: number | null;
    cursorResetRequired: boolean;
    error: string | null;
  }> {
    const account = await prisma.communicationAccount.findFirst({
      where: { id: params.accountId, workspaceId: params.workspaceId },
    });
    if (!account) {
      return {
        ok: false,
        mode: params.mode ?? 'incremental',
        range: normalizeSyncRange(params.range),
        persistedCount: 0,
        newMessagesCount: 0,
        pagesProcessed: 0,
        completed: false,
        cancelled: false,
        hasMorePages: false,
        totalEstimated: null,
        cursorResetRequired: false,
        error: 'Email account not found',
      };
    }

    const provider = account.provider.toUpperCase();
    const effectiveRange = normalizeSyncRange(params.range ?? account.syncRange);
    const shouldBackfill =
      params.mode === 'backfill' ||
      !account.syncCheckpoint ||
      account.backfillStatus === 'SYNCING' ||
      account.backfillStatus === 'QUEUED' ||
      (Boolean(params.range) && params.range !== account.lastFullRangeSynced);
    const mode: 'incremental' | 'backfill' = shouldBackfill ? 'backfill' : 'incremental';
    const maxPages = Math.max(1, Math.min(params.maxPages ?? (mode === 'backfill' ? 20 : 10), 200));
    const pageSize = Math.max(10, Math.min(params.pageSize ?? 100, 200));

    let fresh = await this.ensureFreshCreds(account, false);
    if (!fresh.ok) {
      await prisma.communicationAccount.update({
        where: { id: account.id },
        data: { syncStatus: 'ERROR', backfillStatus: mode === 'backfill' ? 'ERROR' : account.backfillStatus, lastError: fresh.error },
      });
      return {
        ok: false,
        mode,
        range: effectiveRange,
        persistedCount: 0,
        newMessagesCount: 0,
        pagesProcessed: 0,
        completed: false,
        cancelled: false,
        hasMorePages: false,
        totalEstimated: account.backfillTotalEst ?? null,
        cursorResetRequired: false,
        error: fresh.error ?? 'Authentication failed',
      };
    }

    // Mark syncing started
    let currentPageToken = params.resetCursor ? null : account.backfillPageToken;
    let totalSyncedSoFar = params.resetCursor ? 0 : account.backfillSyncedCount;
    let totalEst: number | null = params.resetCursor ? null : account.backfillTotalEst;
    if (params.range && params.range !== account.syncRange) {
      currentPageToken = null;
      totalSyncedSoFar = 0;
      totalEst = null;
    }

    await prisma.communicationAccount.update({
      where: { id: account.id },
      data: {
        syncStatus: 'SYNCING',
        syncRange: effectiveRange,
        syncCancelRequested: false,
        lastError: null,
        ...(mode === 'backfill'
          ? {
              backfillStatus: 'SYNCING',
              backfillPageToken: currentPageToken,
              backfillSyncedCount: totalSyncedSoFar,
              backfillTotalEst: totalEst,
              backfillStartedAt: account.backfillStartedAt ?? new Date(),
            }
          : {}),
      },
    });

    let persistedCount = 0;
    let newMessagesCount = 0;
    let pagesProcessed = 0;
    let cursorResetRequired = false;

    try {
      // ---- INCREMENTAL MODE ----
      if (mode === 'incremental' && account.syncCheckpoint) {
        if (provider === 'GMAIL') {
          let inc = await this.connectors.fetchGmailIncrementalChanges({
            creds: fresh.creds,
            startHistoryId: account.syncCheckpoint,
            accountEmail: account.emailAddress,
          });
          if (inc.authExpired) {
            fresh = await this.ensureFreshCreds(account, true);
            if (fresh.ok) {
              inc = await this.connectors.fetchGmailIncrementalChanges({
                creds: fresh.creds,
                startHistoryId: account.syncCheckpoint,
                accountEmail: account.emailAddress,
              });
            }
          }
          if (inc.cursorResetRequired) {
            cursorResetRequired = true;
            // Fall through cleanly to backfill below without losing messages!
          } else if (!inc.ok) {
            await prisma.communicationAccount.update({
              where: { id: account.id },
              data: { syncStatus: 'ERROR', lastError: inc.error ?? 'Incremental sync failed' },
            });
            return {
              ok: false,
              mode: 'incremental',
              range: effectiveRange,
              persistedCount: 0,
              newMessagesCount: 0,
              pagesProcessed: 1,
              completed: false,
              cancelled: false,
              hasMorePages: false,
              totalEstimated: null,
              cursorResetRequired: false,
              error: inc.error ?? 'Incremental sync failed',
            };
          } else {
            for (const env of inc.messages) {
              const r = await this.upsertEmailEnvelope(params.workspaceId, account.id, env);
              persistedCount += 1;
              if (r.isNew) newMessagesCount += 1;
            }
            // Advance checkpoint ONLY after every changed message is durably persisted!
            await prisma.communicationAccount.update({
              where: { id: account.id },
              data: {
                syncStatus: 'OK',
                syncCheckpoint: inc.nextHistoryId ?? account.syncCheckpoint,
                lastSyncedAt: new Date(),
                lastError: null,
              },
            });
            return {
              ok: true,
              mode: 'incremental',
              range: effectiveRange,
              persistedCount,
              newMessagesCount,
              pagesProcessed: 1,
              completed: true,
              cancelled: false,
              hasMorePages: false,
              totalEstimated: null,
              cursorResetRequired: false,
              error: null,
            };
          }
        } else if (provider === 'OUTLOOK') {
          let inc = await this.connectors.fetchOutlookIncrementalChanges({
            creds: fresh.creds,
            checkpoint: account.syncCheckpoint,
            accountEmail: account.emailAddress,
          });
          if (inc.authExpired) {
            fresh = await this.ensureFreshCreds(account, true);
            if (fresh.ok) {
              inc = await this.connectors.fetchOutlookIncrementalChanges({
                creds: fresh.creds,
                checkpoint: account.syncCheckpoint,
                accountEmail: account.emailAddress,
              });
            }
          }
          if (inc.cursorResetRequired) {
            cursorResetRequired = true;
          } else if (!inc.ok) {
            await prisma.communicationAccount.update({
              where: { id: account.id },
              data: { syncStatus: 'ERROR', lastError: inc.error ?? 'Outlook incremental sync failed' },
            });
            return {
              ok: false,
              mode: 'incremental',
              range: effectiveRange,
              persistedCount: 0,
              newMessagesCount: 0,
              pagesProcessed: 1,
              completed: false,
              cancelled: false,
              hasMorePages: false,
              totalEstimated: null,
              cursorResetRequired: false,
              error: inc.error ?? 'Outlook incremental sync failed',
            };
          } else {
            for (const env of inc.messages) {
              const r = await this.upsertEmailEnvelope(params.workspaceId, account.id, env);
              persistedCount += 1;
              if (r.isNew) newMessagesCount += 1;
            }
            await prisma.communicationAccount.update({
              where: { id: account.id },
              data: {
                syncStatus: 'OK',
                syncCheckpoint: inc.nextCheckpoint ?? account.syncCheckpoint,
                lastSyncedAt: new Date(),
                lastError: null,
              },
            });
            return {
              ok: true,
              mode: 'incremental',
              range: effectiveRange,
              persistedCount,
              newMessagesCount,
              pagesProcessed: 1,
              completed: true,
              cancelled: false,
              hasMorePages: false,
              totalEstimated: null,
              cursorResetRequired: false,
              error: null,
            };
          }
        }
      }

      // ---- PAGINATED RESUMABLE HISTORICAL BACKFILL MODE ----
      let checkpointToPersist = cursorResetRequired ? null : account.syncCheckpoint;
      let hasMorePages = false;
      let cancelled = false;

      for (let page = 0; page < maxPages; page++) {
        // Check durable cancellation flag before every page
        const liveFlag = await prisma.communicationAccount.findUnique({
          where: { id: account.id },
          select: { syncCancelRequested: true },
        });
        if (liveFlag?.syncCancelRequested) {
          cancelled = true;
          break;
        }

        if (provider === 'GMAIL') {
          let pageRes = await this.connectors.fetchGmailBackfillPage({
            creds: fresh.creds,
            range: effectiveRange,
            pageToken: currentPageToken,
            pageSize,
            accountEmail: account.emailAddress,
          });
          if (pageRes.authExpired) {
            fresh = await this.ensureFreshCreds(account, true);
            if (fresh.ok) {
              pageRes = await this.connectors.fetchGmailBackfillPage({
                creds: fresh.creds,
                range: effectiveRange,
                pageToken: currentPageToken,
                pageSize,
                accountEmail: account.emailAddress,
              });
            }
          }
          if (!pageRes.ok) {
            await prisma.communicationAccount.update({
              where: { id: account.id },
              data: {
                syncStatus: 'ERROR',
                backfillStatus: 'ERROR',
                backfillPageToken: currentPageToken,
                backfillSyncedCount: totalSyncedSoFar,
                lastError: pageRes.error ?? 'Gmail backfill error',
              },
            });
            return {
              ok: false,
              mode: 'backfill',
              range: effectiveRange,
              persistedCount,
              newMessagesCount,
              pagesProcessed,
              completed: false,
              cancelled: false,
              hasMorePages: true,
              totalEstimated: totalEst,
              cursorResetRequired,
              error: pageRes.error ?? 'Gmail backfill error',
            };
          }

          if (!checkpointToPersist && pageRes.baselineHistoryId) {
            checkpointToPersist = pageRes.baselineHistoryId;
          }
          if (pageRes.resultSizeEstimate !== null && (totalEst === null || pageRes.resultSizeEstimate > totalEst)) {
            totalEst = pageRes.resultSizeEstimate;
          }

          for (const env of pageRes.messages) {
            const r = await this.upsertEmailEnvelope(params.workspaceId, account.id, env);
            persistedCount += 1;
            totalSyncedSoFar += 1;
            if (r.isNew) newMessagesCount += 1;
          }
          pagesProcessed += 1;
          currentPageToken = pageRes.nextPageToken;
          hasMorePages = Boolean(currentPageToken);

          // Persist resumable progress after EVERY page!
          await prisma.communicationAccount.update({
            where: { id: account.id },
            data: {
              syncCheckpoint: checkpointToPersist,
              backfillPageToken: currentPageToken,
              backfillSyncedCount: totalSyncedSoFar,
              backfillTotalEst: totalEst,
              lastSyncedAt: new Date(),
              lastError: null,
            },
          });

          if (!hasMorePages) break;
        } else if (provider === 'OUTLOOK') {
          let pageRes = await this.connectors.fetchOutlookBackfillPage({
            creds: fresh.creds,
            range: effectiveRange,
            cursorJson: currentPageToken,
            pageSize,
            accountEmail: account.emailAddress,
          });
          if (pageRes.authExpired) {
            fresh = await this.ensureFreshCreds(account, true);
            if (fresh.ok) {
              pageRes = await this.connectors.fetchOutlookBackfillPage({
                creds: fresh.creds,
                range: effectiveRange,
                cursorJson: currentPageToken,
                pageSize,
                accountEmail: account.emailAddress,
              });
            }
          }
          if (!pageRes.ok) {
            await prisma.communicationAccount.update({
              where: { id: account.id },
              data: {
                syncStatus: 'ERROR',
                backfillStatus: 'ERROR',
                backfillPageToken: currentPageToken,
                backfillSyncedCount: totalSyncedSoFar,
                lastError: pageRes.error ?? 'Outlook backfill error',
              },
            });
            return {
              ok: false,
              mode: 'backfill',
              range: effectiveRange,
              persistedCount,
              newMessagesCount,
              pagesProcessed,
              completed: false,
              cancelled: false,
              hasMorePages: true,
              totalEstimated: totalEst,
              cursorResetRequired,
              error: pageRes.error ?? 'Outlook backfill error',
            };
          }

          for (const env of pageRes.messages) {
            const r = await this.upsertEmailEnvelope(params.workspaceId, account.id, env);
            persistedCount += 1;
            totalSyncedSoFar += 1;
            if (r.isNew) newMessagesCount += 1;
          }
          pagesProcessed += 1;
          currentPageToken = pageRes.nextCursorJson;
          hasMorePages = !pageRes.done && Boolean(currentPageToken);
          if (Object.keys(pageRes.deltaLinks).length > 0) {
            checkpointToPersist = JSON.stringify(pageRes.deltaLinks);
          }

          await prisma.communicationAccount.update({
            where: { id: account.id },
            data: {
              syncCheckpoint: checkpointToPersist,
              backfillPageToken: currentPageToken,
              backfillSyncedCount: totalSyncedSoFar,
              lastSyncedAt: new Date(),
              lastError: null,
            },
          });

          if (!hasMorePages) break;
        } else {
          return {
            ok: false,
            mode: 'backfill',
            range: effectiveRange,
            persistedCount: 0,
            newMessagesCount: 0,
            pagesProcessed: 0,
            completed: false,
            cancelled: false,
            hasMorePages: false,
            totalEstimated: null,
            cursorResetRequired: false,
            error: `${provider} historical sync is not supported via REST API.`,
          };
        }
      }

      const completed = !cancelled && !hasMorePages;
      await prisma.communicationAccount.update({
        where: { id: account.id },
        data: {
          syncStatus: 'OK',
          backfillStatus: cancelled ? 'CANCELLED' : completed ? 'COMPLETED' : 'QUEUED',
          backfillPageToken: completed ? null : currentPageToken,
          backfillSyncedCount: totalSyncedSoFar,
          backfillTotalEst: completed ? totalSyncedSoFar : totalEst,
          ...(completed ? { backfillCompletedAt: new Date(), lastFullRangeSynced: effectiveRange } : {}),
          syncCancelRequested: false,
          lastSyncedAt: new Date(),
          lastError: null,
        },
      });

      // If more pages remain and not cancelled, queue durable continuation job for worker!
      if (hasMorePages && !cancelled) {
        await this.enqueueBackfillJob(params.workspaceId, account.id, effectiveRange, false);
      }

      return {
        ok: true,
        mode: 'backfill',
        range: effectiveRange,
        persistedCount,
        newMessagesCount,
        pagesProcessed,
        completed,
        cancelled,
        hasMorePages,
        totalEstimated: totalEst,
        cursorResetRequired,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mailbox sync failed';
      this.logger.error(`Sync error for account ${account.id}: ${msg}`);
      await prisma.communicationAccount.update({
        where: { id: account.id },
        data: {
          syncStatus: 'ERROR',
          backfillStatus: mode === 'backfill' ? 'ERROR' : account.backfillStatus,
          lastError: msg,
        },
      });
      return {
        ok: false,
        mode,
        range: effectiveRange,
        persistedCount,
        newMessagesCount,
        pagesProcessed,
        completed: false,
        cancelled: false,
        hasMorePages: Boolean(currentPageToken),
        totalEstimated: totalEst,
        cursorResetRequired,
        error: msg,
      };
    }
  }

  /**
   * Enqueues a durable PostgreSQL background job for resumable email backfill/sync.
   */
  async enqueueBackfillJob(workspaceId: string, accountId: string, range: EmailSyncRange, resetCursor = true) {
    if (resetCursor) {
      await prisma.communicationAccount.update({
        where: { id: accountId },
        data: {
          syncRange: range,
          backfillStatus: 'QUEUED',
          backfillPageToken: null,
          backfillSyncedCount: 0,
          backfillTotalEst: null,
          syncCancelRequested: false,
          lastError: null,
        },
      });
    }
    const existing = await prisma.backgroundJob.findFirst({
      where: {
        workspaceId,
        jobType: 'EMAIL_BACKFILL_SYNC',
        status: { in: ['QUEUED', 'PROCESSING'] },
        payload: { path: ['accountId'], equals: accountId },
      },
    });
    if (existing) return existing;

    return prisma.backgroundJob.create({
      data: {
        workspaceId,
        queue: 'email_sync',
        jobType: 'EMAIL_BACKFILL_SYNC',
        status: 'QUEUED',
        maxAttempts: 5,
        payload: { accountId, range, resetCursor: false },
      },
    });
  }

  /**
   * Re-cleans HTML entities, recomputes accurate folder/unread/message counts, and re-runs
   * deterministic Noise/Important classification across all stored threads for an account (zero AI calls).
   */
  async reclassifyAccountThreads(workspaceId: string, accountId: string): Promise<{ updatedThreads: number; updatedMessages: number }> {
    const messages = await prisma.emailMessage.findMany({
      where: { workspaceId, accountId },
      select: { id: true, threadId: true, subject: true, fromName: true, bodyPlain: true, latestVisibleText: true, folder: true, labelsJson: true },
    });

    let updatedMessages = 0;
    const threadIds = new Set<string>();
    for (const m of messages) {
      threadIds.add(m.threadId);
      const cleanSubj = decodeHtmlEntities(m.subject);
      const cleanName = m.fromName ? decodeHtmlEntities(m.fromName) : null;
      const cleanBody = decodeHtmlEntities(m.bodyPlain);
      const cleanVisible = decodeHtmlEntities(m.latestVisibleText);
      const labels = Array.isArray(m.labelsJson) ? m.labelsJson.map(String) : [];
      const fixedFolder = labels.includes('SPAM')
        ? 'SPAM'
        : labels.includes('TRASH')
          ? 'TRASH'
          : labels.includes('DRAFT')
            ? 'DRAFTS'
            : labels.includes('INBOX')
              ? 'INBOX'
              : labels.includes('SENT')
                ? 'SENT'
                : m.folder || 'ARCHIVE';

      if (
        cleanSubj !== m.subject ||
        cleanName !== m.fromName ||
        cleanBody !== m.bodyPlain ||
        cleanVisible !== m.latestVisibleText ||
        fixedFolder !== m.folder
      ) {
        await prisma.emailMessage.update({
          where: { id: m.id },
          data: {
            subject: cleanSubj,
            fromName: cleanName,
            bodyPlain: cleanBody,
            latestVisibleText: cleanVisible,
            folder: fixedFolder,
          },
        });
        updatedMessages += 1;
      }
    }

    let updatedThreads = 0;
    for (const tid of threadIds) {
      await this.recomputeThreadAggregates(workspaceId, tid);
      updatedThreads += 1;
    }
    return { updatedThreads, updatedMessages };
  }
}
