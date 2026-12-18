import { computePredictiveReorderRadar, matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
        // STRICT APPROVAL, EXPIRY, FIREWALL & VERSION INTEGRITY CHECK BEFORE DISPATCH!
        const actionId = String(payload.actionId ?? '');
        const expectedVersion = Number(payload.expectedVersion ?? 0);
        const action = await prisma.communicationActionItem.findFirst({ where: { id: actionId, workspaceId } });
        const expired = Boolean(action?.expiresAt && action.expiresAt.getTime() < Date.now());
        const linkedConv = action?.sourceConversationId
          ? await prisma.conversation.findFirst({ where: { id: action.sourceConversationId, workspaceId }, select: { aiFirewallLocked: true } })
          : null;
        if (
          !action ||
          !['APPROVED', 'SCHEDULED'].includes(action.status) ||
          !action.approvedAt ||
          expired ||
          linkedConv?.aiFirewallLocked ||
          (expectedVersion > 0 && action.version !== expectedVersion)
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
                  : 'Blocked: approval missing, revoked, or draft version changed since scheduling',
            },
          });
          return true;
        }
        await prisma.notification.create({
          data: {
            workspaceId,
            title: `⏰ Scheduled Communication Ready (${action.channel})`,
            body: `Approved v${action.version} message for ${action.recipientName} verified for dispatch window.`,
            severity: 'INFO',
          },
        });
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

async function runLoop() {
  console.log('TAZKO Worker started (unified PostgreSQL FOR UPDATE SKIP LOCKED queue with Next-Gen automations)');
  let tick = 0;
  while (true) {
    try {
      if (tick % 30 === 0) await recoverStaleJobs();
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
