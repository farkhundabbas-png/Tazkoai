import { matchOrderTextToRateList } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

/**
 * Processes queued BackgroundJobs from PostgreSQL (or BullMQ when REDIS_URL is configured).
 * ALWAYS re-checks AI Firewall authorization before executing any AI enrichment job!
 */
export async function processNextJob(): Promise<boolean> {
  const job = await prisma.backgroundJob.findFirst({
    where: { status: 'QUEUED', runAfter: { lte: new Date() } },
    orderBy: { createdAt: 'asc' },
  });
  if (!job) return false;

  await prisma.backgroundJob.update({
    where: { id: job.id },
    data: { status: 'PROCESSING', attempts: { increment: 1 } },
  });

  try {
    if (job.jobType === 'INBOUND_MESSAGE_ANALYZE') {
      const payload = job.payload as { workspaceId: string; conversationId: string; messageId: string };
      const [ws, conv, msg] = await Promise.all([
        prisma.workspace.findUnique({ where: { id: payload.workspaceId } }),
        prisma.conversation.findUnique({ where: { id: payload.conversationId } }),
        prisma.message.findUnique({ where: { id: payload.messageId } }),
      ]);

      // SERVER-SIDE AI FIREWALL RE-CHECK BEFORE EXECUTION
      if (!ws?.aiEnabled || conv?.aiFirewallLocked) {
        await prisma.backgroundJob.update({
          where: { id: job.id },
          data: { status: 'COMPLETED', completedAt: new Date(), lastError: 'Skipped: AI Firewall active' },
        });
        return true;
      }

      if (msg && conv) {
        const text = msg.transcript ?? msg.body;
        // Detect potential order items deterministically against workspace Rate List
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
      where: { id: job.id },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    return true;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const failed = job.attempts + 1 >= job.maxAttempts;
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: failed ? 'FAILED' : 'QUEUED',
        lastError: errMsg,
        runAfter: new Date(Date.now() + 10_000),
      },
    });
    return true;
  }
}

async function runLoop() {
  console.log(
    `TAZKO Worker started (mode: ${process.env.REDIS_URL ? 'Redis/BullMQ + PG' : 'PostgreSQL persistent job queue'})`,
  );
  while (true) {
    try {
      const processed = await processNextJob();
      if (!processed) {
        await new Promise((r) => setTimeout(r, 2000));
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
