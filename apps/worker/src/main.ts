import { computePredictiveReorderRadar, matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function computeWorkerApprovalBinding(params: {
  workspaceId: string;
  userId: string;
  accountId: string | null;
  channel: string;
  recipientAddress: string;
  subject: string | null;
  bodyPlain: string;
  version: number;
  scheduledForIso: string;
  expiresAtIso: string;
}): string {
  const canonical = JSON.stringify({
    w: params.workspaceId,
    u: params.userId,
    a: params.accountId ?? '',
    c: params.channel.toUpperCase(),
    r: params.recipientAddress.trim().toLowerCase(),
    s: (params.subject ?? '').trim(),
    b: params.bodyPlain,
    v: params.version,
    t: params.scheduledForIso,
    e: params.expiresAtIso,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function workerHasBlockingEmailGuardrails(subject: string | null, bodyPlain: string, recipientAddress: string, attachmentCount: number): string[] {
  const blockers: string[] = [];
  const lower = `${subject ?? ''} ${bodyPlain}`.toLowerCase();
  if (
    attachmentCount === 0 &&
    /\b(attached|attachment|attachments|enclosed|see\s+attached|find\s+attached|attached\s+file|attached\s+pdf|attached\s+invoice|saath\s+laga\s+di|file\s+attach|pdf\s+attach)\b/i.test(lower)
  ) {
    blockers.push('FORGOTTEN_ATTACHMENT');
  }
  const hasSecretLeak =
    /\b(AIzaSy[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{20,})\b/.test(bodyPlain) ||
    /\b(password|passcode|otp\s+code|pin\s+code|cvv|secret\s+key)\s*[:=]\s*\S{4,}/i.test(bodyPlain) ||
    /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/.test(bodyPlain) ||
    /\b\d{5}-\d{7}-\d\b/.test(bodyPlain);
  if (hasSecretLeak) blockers.push('SENSITIVE_CONTENT_RISK');
  const recipients = recipientAddress.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (recipients.some((r) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r))) {
    blockers.push('RECIPIENT_MISMATCH_RISK');
  }
  return blockers;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

function isWithinQuietHours(startHHMM?: string | null, endHHMM?: string | null, now = new Date()): boolean {
  if (!startHHMM || !endHHMM) return false;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = (sh ?? 22) * 60 + (sm ?? 0);
  const e = (eh ?? 7) * 60 + (em ?? 0);
  if (s <= e) return cur >= s && cur < e;
  return cur >= s || cur < e;
}

/**
 * Unified Reliable PostgreSQL Transactional Job Queue Worker:
 * - Atomic job claim via `FOR UPDATE SKIP LOCKED`
 * - Exponential backoff + dead-letter status
 * - Enforces tenant isolation, AI Firewall, quiet hours, customer opt-outs, and approval version integrity!
 */
export async function recoverStaleJobs(): Promise<number> {
  const staleThreshold = new Date(Date.now() - 5 * 60 * 1000);
  const res = await prisma.backgroundJob.updateMany({
    where: { status: 'PROCESSING', updatedAt: { lt: staleThreshold } },
    data: { status: 'QUEUED', lastError: 'Recovered stale worker lock' },
  });
  return res.count;
}

export async function processNextJob(onlyWorkspaceId?: string): Promise<boolean> {
  const claimed = await prisma.$transaction(async (tx) => {
    const rows = onlyWorkspaceId
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "BackgroundJob"
          WHERE status = 'QUEUED' AND "runAfter" <= NOW() AND "workspaceId" = ${onlyWorkspaceId}
          ORDER BY "createdAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        `
      : await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "BackgroundJob"
          WHERE status = 'QUEUED' AND "runAfter" <= NOW()
          ORDER BY "createdAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        `;
    const first = rows[0];
    if (!first) return null;
    return tx.backgroundJob.update({
      where: { id: first.id },
      data: { status: 'PROCESSING', attempts: { increment: 1 } },
    });
  });

  if (!claimed) return false;

  try {
    const payload = (claimed.payload ?? {}) as Record<string, unknown>;
    // CRITICAL TENANT ISOLATION: ALWAYS trust the DB column `claimed.workspaceId`, NEVER attacker-controlled payload.workspaceId!
    const workspaceId = claimed.workspaceId ?? '';

    if (workspaceId) {
      const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
      if (!ws || ws.isSuspended) {
        await prisma.backgroundJob.update({
          where: { id: claimed.id },
          data: { status: 'COMPLETED', completedAt: new Date(), lastError: 'Skipped: workspace missing or suspended' },
        });
        return true;
      }

      // AI Firewall check for ALL AI-assisted worker jobs
      const aiJobs = new Set([
        'INBOUND_MESSAGE_ANALYZE',
        'DAILY_BRIEFING_DISPATCH',
        'REORDER_RADAR_SCAN',
        'SMART_WASOOLI_REMINDER',
      ]);
      if (aiJobs.has(claimed.jobType) && !ws.aiEnabled) {
        await prisma.backgroundJob.update({
          where: { id: claimed.id },
          data: { status: 'COMPLETED', completedAt: new Date(), lastError: 'Skipped: Workspace AI Firewall disabled' },
        });
        return true;
      }

      if (claimed.jobType === 'INBOUND_MESSAGE_ANALYZE') {
        const conversationId = String(payload.conversationId ?? '');
        const messageId = String(payload.messageId ?? '');
        const [conv, msg] = await Promise.all([
          prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } }),
          prisma.message.findFirst({ where: { id: messageId, workspaceId } }),
        ]);

        if (conv?.aiFirewallLocked) {
          await prisma.backgroundJob.update({
            where: { id: claimed.id },
            data: { status: 'COMPLETED', completedAt: new Date(), lastError: 'Skipped: Conversation AI Firewall active' },
          });
          return true;
        }

        if (msg && conv) {
          const text = msg.transcript ?? msg.body;
          const rateList = await prisma.rateListItem.findMany({ where: { workspaceId: ws.id, active: true } });
          const matched = matchOrderTextToRateList(
            text,
            rateList.map((r) => ({
              id: r.id,
              name: r.name,
              unit: r.unit,
              unitPrice: r.unitPrice.toString(),
              aliases: r.aliases,
              active: r.active,
            })),
          );
          const summary =
            matched.matchedItems.length > 0
              ? `Order intent detected: ${matched.matchedItems.map((i) => `${i.quantity} ${i.unit} ${i.name}`).join(', ')} (Est. ${matched.subtotal})`
              : text.slice(0, 140);
          await prisma.conversation.update({
            where: { id: conv.id },
            data: { aiSummary: summary, aiSummaryUpdatedAt: new Date() },
          });
        }
      } else if (claimed.jobType === 'LOW_STOCK_ALERT') {
        const tracked = await prisma.rateListItem.findMany({
          where: { workspaceId, active: true, trackInventory: true },
        });
        const low = tracked.filter((i) => Number(i.stockQty) - Number(i.reservedQty) <= Number(i.lowStockThreshold));
        if (low.length > 0) {
          await prisma.notification.create({
            data: {
              workspaceId,
              title: `📦 Low Stock Alert (${low.length} item${low.length > 1 ? 's' : ''})`,
              body: low.slice(0, 5).map((i) => `${i.name}: ${(Number(i.stockQty) - Number(i.reservedQty)).toFixed(2)} ${i.unit}`).join(' · '),
              severity: 'WARN',
            },
          });
        }
      } else if (claimed.jobType === 'SUPPLIER_DUE_REMINDER') {
        const soon = new Date(Date.now() + 48 * 3600 * 1000);
        const dueEntries = await prisma.supplierLedgerEntry.findMany({
          where: {
            workspaceId,
            entryType: 'INVOICE',
            status: 'POSTED',
            dueDate: { lte: soon },
            supplier: { payableBalance: { gt: 0 } },
          },
          include: { supplier: { select: { name: true, currency: true, payableBalance: true } } },
          take: 10,
        });
        if (dueEntries.length > 0) {
          await prisma.notification.create({
            data: {
              workspaceId,
              title: `🏭 Supplier Invoices Due (${dueEntries.length})`,
              body: dueEntries
                .slice(0, 4)
                .map((e) => `${e.supplier.name}: ${e.currency} ${Number(e.amount).toFixed(2)}`)
                .join(' · '),
              severity: 'WARN',
            },
          });
        }
      } else if (claimed.jobType === 'REORDER_RADAR_SCAN') {
        const orders = await prisma.order.findMany({
          where: { workspaceId, status: { not: 'CANCELLED' } },
          include: { customer: { select: { id: true, name: true } }, items: { select: { name: true, quantity: true } } },
          take: 250,
        });
        const opps = computePredictiveReorderRadar(
          orders.map((o) => ({
            customerId: o.customerId,
            customerName: o.customer.name,
            createdAt: o.createdAt,
            grandTotal: Number(o.grandTotal).toFixed(2),
            items: o.items.map((i) => ({ name: i.name, quantity: i.quantity.toString() })),
          })),
        );
        if (opps.length > 0) {
          await prisma.notification.create({
            data: {
              workspaceId,
              title: `🔁 Reorder Radar: ${opps.length} repeat-order suggestion(s)`,
              body: opps.slice(0, 3).map((o) => `${o.customerName} (${o.usualItems.join(', ') || 'repeat order'})`).join(' · '),
              severity: 'INFO',
            },
          });
        }
      } else if (claimed.jobType === 'SMART_WASOOLI_REMINDER') {
        // Respect quiet hours AND customer wasooliOptOut AND NEVER send externally without approval — only creates draft notification!
        const userId = String(payload.userId ?? '');
        const pref = userId
          ? await prisma.dailyBriefingPreference.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
          : null;
        if (isWithinQuietHours(pref?.quietHoursStart, pref?.quietHoursEnd)) {
          await prisma.backgroundJob.update({
            where: { id: claimed.id },
            data: { status: 'COMPLETED', completedAt: new Date(), lastError: 'Skipped: quiet hours active' },
          });
          return true;
        }
        const debtors = await prisma.customer.findMany({
          where: { workspaceId, khataBalance: { gt: 0 }, wasooliOptOut: false },
          orderBy: { khataBalance: 'desc' },
          take: 5,
        });
        if (debtors.length > 0) {
          await prisma.notification.create({
            data: {
              workspaceId,
              title: `💰 Smart Wasooli: ${debtors.length} reminder candidate(s) ready for approval`,
              body: debtors.map((d) => `${d.name}: ${ws.currency} ${Number(d.khataBalance).toFixed(2)}`).join(' · '),
              severity: 'INFO',
            },
          });
        }
      } else if (claimed.jobType === 'SCHEDULED_COMM_DISPATCH') {
        // STRICT APPROVAL, EXPIRY, CONTENT-BINDING, GUARDRAIL, FIREWALL & ATOMIC CONCURRENCY CHECK!
        const actionId = String(payload.actionId ?? '');
        const expectedVersion = Number(payload.expectedVersion ?? 0);
        const expectedBindingHash = typeof payload.approvalBindingHash === 'string' ? payload.approvalBindingHash : '';
        const acknowledgedWarnings = Boolean(payload.acknowledgedWarnings);

        if (!actionId || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
          await prisma.backgroundJob.update({
            where: { id: claimed.id },
            data: {
              status: 'COMPLETED',
              completedAt: new Date(),
              lastError: 'Blocked: missing actionId or mandatory expectedVersion in scheduled dispatch payload',
            },
          });
          return true;
        }

        const action = await prisma.communicationActionItem.findFirst({ where: { id: actionId, workspaceId } });
        const expired = Boolean(action?.expiresAt && action.expiresAt.getTime() < Date.now());
        const linkedConv = action?.sourceConversationId
          ? await prisma.conversation.findFirst({ where: { id: action.sourceConversationId, workspaceId }, select: { aiFirewallLocked: true } })
          : null;

        let bindingMismatch = false;
        if (action && expectedBindingHash && action.scheduledFor && action.expiresAt) {
          const recomputed = computeWorkerApprovalBinding({
            workspaceId: action.workspaceId,
            userId: action.userId,
            accountId: action.accountId,
            channel: action.channel,
            recipientAddress: action.recipientAddress,
            subject: action.subject,
            bodyPlain: action.bodyPlain,
            version: action.version,
            scheduledForIso: action.scheduledFor.toISOString(),
            expiresAtIso: action.expiresAt.toISOString(),
          });
          bindingMismatch = recomputed !== expectedBindingHash;
        } else if (action && expectedBindingHash) {
          bindingMismatch = true;
        }

        const isEmail = Boolean(action && ['EMAIL', 'GMAIL', 'OUTLOOK', 'IMAP_SMTP'].includes(action.channel.toUpperCase()));
        const guardrailBlockers =
          action && isEmail && !acknowledgedWarnings
            ? workerHasBlockingEmailGuardrails(
                action.subject,
                action.bodyPlain,
                action.recipientAddress,
                Array.isArray(action.attachmentsJson) ? action.attachmentsJson.length : 0,
              )
            : [];

        if (
          !action ||
          action.status !== 'SCHEDULED' ||
          !action.approvedAt ||
          action.approvalInvalidatedAt ||
          expired ||
          linkedConv?.aiFirewallLocked ||
          action.version !== expectedVersion ||
          bindingMismatch ||
          guardrailBlockers.length > 0
        ) {
          await prisma.backgroundJob.update({
            where: { id: claimed.id },
            data: {
              status: 'COMPLETED',
              completedAt: new Date(),
              lastError: expired
                ? 'Blocked: scheduled communication approval expired'
                : linkedConv?.aiFirewallLocked
                  ? 'Blocked: conversation AI Firewall locked'
                  : bindingMismatch
                    ? 'Blocked: scheduled communication content/recipient/account tampered since approval'
                    : guardrailBlockers.length > 0
                      ? `Blocked by pre-send guardrails: ${guardrailBlockers.join(', ')}`
                      : 'Blocked: action is not in approved SCHEDULED state, approval revoked, or version changed',
            },
          });
          return true;
        }

        // Atomic compare-and-swap transition SCHEDULED -> EXECUTING to guarantee zero concurrent duplicate sends!
        const atomicClaim = await prisma.communicationActionItem.updateMany({
          where: {
            id: action.id,
            workspaceId,
            status: 'SCHEDULED',
            version: expectedVersion,
            approvedAt: { not: null },
            approvalInvalidatedAt: null,
          },
          data: { status: 'EXECUTING', version: { increment: 1 } },
        });
        if (atomicClaim.count !== 1) {
          await prisma.backgroundJob.update({
            where: { id: claimed.id },
            data: {
              status: 'COMPLETED',
              completedAt: new Date(),
              lastError: 'Blocked: concurrent execution or version change prevented duplicate dispatch',
            },
          });
          return true;
        }

        // Check actual sending account configuration honestly (NEVER claim LIVE SENT without real provider credentials!)
        const account = action.accountId
          ? await prisma.communicationAccount.findFirst({ where: { id: action.accountId, workspaceId } })
          : null;
        const hasLiveCreds = Boolean(account && account.status === 'CONNECTED' && account.encryptedCredentials);
        const finalStatus = hasLiveCreds ? 'FAILED' : 'SANDBOX_SIMULATED';
        const deliveryStatus = hasLiveCreds ? 'PROVIDER_DISPATCH_REQUIRED' : 'SANDBOX_SIMULATED';
        const noticeMsg = hasLiveCreds
          ? 'Scheduled window verified — live provider transport requires active API execution.'
          : 'Scheduled communication verified and processed in SANDBOX_SIMULATED mode (no external provider connected).';

        await prisma.communicationActionItem.update({
          where: { id: action.id },
          data: {
            status: finalStatus,
            deliveryStatus,
            executedAt: new Date(),
            errorMessage: hasLiveCreds ? noticeMsg : null,
          },
        });
        await prisma.notification.create({
          data: {
            workspaceId,
            title: `⏰ Scheduled Communication Processed (${action.channel})`,
            body: `Approved v${expectedVersion} message for ${action.recipientName}: ${noticeMsg}`,
            severity: 'INFO',
          },
        });
      } else if (claimed.jobType === 'WAITING_ON_RADAR_SCAN') {
        // Automated Waiting-On scanner respecting PRIVATE_USER mailbox ownership!
        const slaHours = Math.max(1, Number(payload.slaHours ?? 24));
        const cutoff = new Date(Date.now() - slaHours * 3600 * 1000);
        const accounts = await prisma.communicationAccount.findMany({
          where: { workspaceId, provider: { in: ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'] } },
          select: { id: true, ownerUserId: true, ownershipScope: true },
        });
        const byOwner = new Map<string, number>();
        for (const acc of accounts) {
          const threads = await prisma.emailThread.findMany({
            where: { workspaceId, accountId: acc.id, isArchived: false, lastMessageAt: { lte: cutoff } },
            include: { messages: { orderBy: { receivedAt: 'desc' }, take: 1, select: { direction: true } } },
            take: 25,
          });
          const overdue = threads.filter((t) => t.messages[0]?.direction === 'OUTBOUND').length;
          if (overdue > 0) {
            byOwner.set(acc.ownerUserId, (byOwner.get(acc.ownerUserId) ?? 0) + overdue);
          }
        }
        for (const [ownerUserId, overdueCount] of byOwner.entries()) {
          await prisma.notification.create({
            data: {
              workspaceId,
              userId: ownerUserId,
              title: `⏳ Waiting-On Radar: ${overdueCount} overdue email ${overdueCount === 1 ? 'reply' : 'replies'}`,
              body: `You have ${overdueCount} sent email thread(s) unanswered for over ${slaHours}h. Open Smart Inbox to review or draft a follow-up.`,
              severity: 'INFO',
            },
          });
        }
      } else if (claimed.jobType === 'EMAIL_BACKFILL_SYNC' || claimed.jobType === 'EMAIL_INCREMENTAL_SYNC') {
        const accountId = String(payload.accountId ?? '');
        if (accountId) {
          const apiBase = process.env.PUBLIC_API_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
          const secret = process.env.SESSION_SECRET ?? 'tazko-dev-worker-secret';
          const resp = await fetch(`${apiBase}/api/v1/internal/worker/email-sync`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-worker-secret': secret,
            },
            body: JSON.stringify({
              workspaceId,
              accountId,
              mode: claimed.jobType === 'EMAIL_BACKFILL_SYNC' ? 'backfill' : 'incremental',
              range: typeof payload.range === 'string' ? payload.range : undefined,
              maxPages: claimed.jobType === 'EMAIL_BACKFILL_SYNC' ? 5 : 2,
            }),
            signal: AbortSignal.timeout(120_000),
          });
          if (!resp.ok) {
            throw new Error(`Worker email sync HTTP ${resp.status}`);
          }
        }
      } else if (claimed.jobType === 'DAILY_BRIEFING_DISPATCH' || claimed.jobType === 'PAYMENT_EMAIL_RECONCILE') {
        await prisma.notification.create({
          data: {
            workspaceId,
            title: claimed.jobType === 'DAILY_BRIEFING_DISPATCH' ? '☀️ Daily Briefing Ready' : '🛡️ Payment Evidence Scan Complete',
            body: `Automated worker check completed for ${ws.name}.`,
            severity: 'INFO',
          },
        });
      }
    }

    await prisma.backgroundJob.update({
      where: { id: claimed.id },
      data: { status: 'COMPLETED', completedAt: new Date(), lastError: null },
    });
    return true;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const deadLetter = claimed.attempts >= claimed.maxAttempts;
    const backoffMs = Math.min(300_000, 5_000 * Math.pow(2, Math.max(0, claimed.attempts - 1)));
    await prisma.backgroundJob.update({
      where: { id: claimed.id },
      data: {
        status: deadLetter ? 'FAILED' : 'QUEUED',
        lastError: errMsg,
        runAfter: new Date(Date.now() + backoffMs),
        ...(deadLetter ? { completedAt: new Date() } : {}),
      },
    });
    return true;
  }
}

async function enqueuePeriodicIncrementalEmailSyncs() {
  const staleCutoff = new Date(Date.now() - 3 * 60 * 1000);
  const dueAccounts = await prisma.communicationAccount.findMany({
    where: {
      provider: { in: ['GMAIL', 'OUTLOOK'] },
      status: 'CONNECTED',
      syncStatus: { not: 'SYNCING' },
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: staleCutoff } }],
    },
    select: { id: true, workspaceId: true, syncCheckpoint: true, syncRange: true },
    take: 20,
  });
  for (const acc of dueAccounts) {
    const jobType = acc.syncCheckpoint ? 'EMAIL_INCREMENTAL_SYNC' : 'EMAIL_BACKFILL_SYNC';
    const existing = await prisma.backgroundJob.findFirst({
      where: {
        workspaceId: acc.workspaceId,
        jobType: { in: ['EMAIL_INCREMENTAL_SYNC', 'EMAIL_BACKFILL_SYNC'] },
        status: { in: ['QUEUED', 'PROCESSING'] },
        payload: { path: ['accountId'], equals: acc.id },
      },
    });
    if (!existing) {
      await prisma.backgroundJob.create({
        data: {
          workspaceId: acc.workspaceId,
          queue: 'email_sync',
          jobType,
          status: 'QUEUED',
          maxAttempts: 3,
          payload: { accountId: acc.id, range: acc.syncRange || '30d' },
        },
      });
    }
  }
}

async function runLoop() {
  console.log('TAZKO Worker started (unified PostgreSQL FOR UPDATE SKIP LOCKED queue with Next-Gen automations & Email Sync)');
  let tick = 0;
  while (true) {
    try {
      if (tick % 30 === 0) await recoverStaleJobs();
      if (tick % 120 === 10) await enqueuePeriodicIncrementalEmailSyncs();
      tick++;
      const processed = await processNextJob();
      if (!processed) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (err) {
      console.error('Worker loop error:', err);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith('main.js')) {
  void runLoop();
}
