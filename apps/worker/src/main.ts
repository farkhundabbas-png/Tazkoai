import { matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

/**
 * Unified Reliable PostgreSQL Transactional Job Queue Worker:
 * - Atomic job claim via `FOR UPDATE SKIP LOCKED` (safe for multi-worker concurrency!)
 * - Exponential backoff (`5s * 2^(attempts-1)`) + Dead-letter status (`FAILED`) after maxAttempts
 * - Automatic stale-lock recovery (PROCESSING jobs older than 5m are requeued)
 * - Strict server-side AI Firewall re-check before executing any AI job
 */
export async function recoverStaleJobs(): Promise<number> {
  const staleThreshold = new Date(Date.now() - 5 * 60 * 1000);
  const res = await prisma.backgroundJob.updateMany({
    where: { status: 'PROCESSING', updatedAt: { lt: staleThreshold } },
    data: { status: 'QUEUED', lastError: 'Recovered stale worker lock' },
  });
  return res.count;
}

export async function processNextJob(): Promise<boolean> {
  const claimed = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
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
    if (claimed.jobType === 'INBOUND_MESSAGE_ANALYZE') {
      const payload = claimed.payload as { workspaceId: string; conversationId: string; messageId: string };
      const [ws, conv, msg] = await Promise.all([
        prisma.workspace.findUnique({ where: { id: payload.workspaceId } }),
        prisma.conversation.findUnique({ where: { id: payload.conversationId } }),
        prisma.message.findUnique({ where: { id: payload.messageId } }),
      ]);

      // SERVER-SIDE AI FIREWALL RE-CHECK BEFORE EXECUTION
      if (!ws?.aiEnabled || conv?.aiFirewallLocked) {
        await prisma.backgroundJob.update({
          where: { id: claimed.id },
          data: { status: 'COMPLETED', completedAt: new Date(), lastError: 'Skipped: AI Firewall active' },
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
  console.log('TAZKO Worker started (unified PostgreSQL FOR UPDATE SKIP LOCKED queue with exponential backoff)');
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
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runLoop().catch((err) => {
    console.error('Worker failed to start:', err);
    process.exit(1);
  });
}
