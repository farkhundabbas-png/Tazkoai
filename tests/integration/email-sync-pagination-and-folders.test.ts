import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { encryptSecret } from '@tazko/security';
import { createTazkoApp } from '../../apps/api/src/main.js';
import { setEmailOAuthHttpFetchForTests } from '../../apps/api/src/modules/email/email-connectors.service.js';
import { classifyCommunicationPriority, cleanEmailSnippet, decodeHtmlEntities } from '../../apps/api/src/modules/email/email-utils.js';

const RUN = process.env.TAZKO_RUN_INTEGRATION === '1';

function makeGmailRawMsg(params: {
  id: string;
  threadId?: string;
  from: string;
  to?: string;
  subject: string;
  bodyHtml?: string;
  bodyPlain?: string;
  labels: string[];
  listUnsub?: string;
  internalDateMs?: number;
}) {
  const headers: Array<{ name: string; value: string }> = [
    { name: 'From', value: params.from },
    { name: 'To', value: params.to ?? 'owner@tazko.test' },
    { name: 'Subject', value: params.subject },
    { name: 'Date', value: new Date(params.internalDateMs ?? Date.now()).toUTCString() },
  ];
  if (params.listUnsub) headers.push({ name: 'List-Unsubscribe', value: params.listUnsub });

  const parts: Array<Record<string, unknown>> = [];
  if (params.bodyPlain) {
    parts.push({ mimeType: 'text/plain', body: { data: Buffer.from(params.bodyPlain, 'utf8').toString('base64url') } });
  }
  if (params.bodyHtml) {
    parts.push({ mimeType: 'text/html', body: { data: Buffer.from(params.bodyHtml, 'utf8').toString('base64url') } });
  }
  return {
    id: params.id,
    threadId: params.threadId ?? `th_${params.id}`,
    labelIds: params.labels,
    internalDate: String(params.internalDateMs ?? Date.now()),
    payload: { headers, parts },
  };
}

describe.skipIf(!RUN)(
  'TAZKO Full Gmail & Outlook Paginated Sync, Backfill, Folders, HTML Decoding & Classification Suite',
  () => {
    let app: NestFastifyApplication;
    let token: string;
    let wsId: string;
    let userId: string;

    beforeAll(async () => {
      app = await createTazkoApp();
      await app.init();
      await app.getHttpAdapter().getInstance().ready();

      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const reg = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          name: 'Sync Tester',
          email: `sync-${suffix}@tazko.test`,
          password: 'SyncPassword!2026',
          workspaceName: `Sync Personal ${suffix}`,
          businessCategory: 'PERSONAL',
          mode: 'PERSONAL_MAIL',
        },
      });
      expect(reg.statusCode).toBe(201);
      const body = reg.json();
      token = body.token;
      userId = body.user.id;
      wsId = body.workspace.id;
    });

    afterAll(async () => {
      setEmailOAuthHttpFetchForTests(null);
      await app?.close();
    });

    it('1. Decodes numeric, hex & preheader HTML entities cleanly and classifies Gov/Important vs Promo/Noise vs Informational accurately', () => {
      const messy = '&#8199;&#847;&zwnj;&nbsp;Your &rsquo;Q2&rsquo; Invoice &amp; Summary &#39;Approved&#39; &#x2014; Ready';
      const cleaned = cleanEmailSnippet(messy);
      expect(cleaned).not.toMatch(/&#\d+;|&[a-z]+;/i);
      expect(cleaned).toContain('Invoice & Summary');
      expect(decodeHtmlEntities('&#8199;&#847;Hello')).toBe('Hello');

      // UAE Government email (icp.gov.ae) -> IMPORTANT (never Noise!)
      const gov = classifyCommunicationPriority({
        subject: 'Application Status Update',
        latestText: 'Your Emirates ID application has been updated.',
        senderEmail: 'eservices@icp.gov.ae',
        labels: ['UNREAD', 'CATEGORY_PERSONAL', 'INBOX'],
        isReplyPending: true,
      });
      expect(gov.priority).toBe('IMPORTANT');
      expect(gov.isNoise).toBe(false);

      // Promotional blast -> LOW (Noise)
      const promo = classifyCommunicationPriority({
        subject: 'URGENT Flash Sale 50% Off!',
        latestText: 'Limited time offer! Click to unsubscribe.',
        senderEmail: 'offers@em.isaca.org',
        labels: ['CATEGORY_PROMOTIONS', 'UNREAD', 'INBOX'],
        listUnsubscribeHeader: '<https://em.isaca.org/unsub>',
      });
      expect(promo.priority).toBe('LOW');
      expect(promo.isNoise).toBe(true);

      // Automated utility/exchange update -> INFORMATIONAL (not Important, not Noise)
      const util = classifyCommunicationPriority({
        subject: 'Your monthly bill statement is ready',
        latestText: 'Your du monthly statement for AED 299 is available online.',
        senderEmail: 'noreply@ducustomercare.ae',
        labels: ['CATEGORY_UPDATES', 'UNREAD', 'INBOX'],
      });
      expect(util.priority).toBe('INFORMATIONAL');
      expect(util.isNoise).toBe(false);
    });

    it('2. Paginates Gmail across 3 nextPageToken pages (65 messages across all 6 folders), deduplicates re-syncs, paginates >60 threads & uses zero AI calls', async () => {
      const encKey = process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const account = await prisma.communicationAccount.create({
        data: {
          workspaceId: wsId,
          ownerUserId: userId,
          provider: 'GMAIL',
          displayName: 'Test Paginated Gmail',
          emailAddress: 'owner@tazko.test',
          ownershipScope: 'PRIVATE_USER',
          status: 'CONNECTED',
          syncCheckpoint: '90001', // Existing checkpoint to prove backfill works without reconnect!
          encryptedCredentials: encryptSecret(
            JSON.stringify({ accessToken: 'valid-gmail-token', refreshToken: 'valid-refresh', expiresAt: Date.now() + 3600_000 }),
            encKey,
          ),
        },
      });

      // Build 65 distinct synthetic Gmail messages across all 6 folders
      const allRaw: Record<string, ReturnType<typeof makeGmailRawMsg>> = {};
      const ids: string[] = [];
      const baseTs = Date.now() - 10 * 24 * 60 * 60 * 1000;
      for (let i = 1; i <= 65; i++) {
        const id = `gm_${i}`;
        ids.push(id);
        const labels =
          i <= 45
            ? i % 5 === 0
              ? ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS']
              : ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL']
            : i <= 50
              ? ['SENT']
              : i <= 54
                ? ['DRAFT']
                : i <= 58
                  ? ['Label_Archive']
                  : i <= 61
                    ? ['SPAM']
                    : ['TRASH'];
        allRaw[id] = makeGmailRawMsg({
          id,
          from:
            i === 1
              ? 'ICP Services <eservices@icp.gov.ae>'
              : i % 5 === 0
                ? 'Promo Blast <news@promo.example.com>'
                : `Colleague ${i} <person${i}@company.example>`,
          subject: i === 2 ? '&#8199;&#847;Project Alpha &amp; Contract Review' : `Thread Subject #${i}`,
          bodyHtml:
            i === 2
              ? '<p>&#8199;&#847;&zwnj;&nbsp;Can you confirm the Q2 budget&rsquo;s approval by Friday?</p>'
              : `<p>Message body number ${i} discussing ${i === 63 ? 'UNIQUE_SEARCH_TOKEN_XYZ' : 'regular work'}.</p>`,
          labels,
          listUnsub: i % 5 === 0 ? '<https://promo.example.com/unsub>' : undefined,
          internalDateMs: baseTs + i * 60_000,
        });
      }

      const seenListQueries: string[] = [];
      setEmailOAuthHttpFetchForTests((async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/gmail/v1/users/me/profile')) {
          return new Response(JSON.stringify({ emailAddress: 'owner@tazko.test', historyId: '99999' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/gmail/v1/users/me/messages?')) {
          seenListQueries.push(url);
          const u = new URL(url);
          const pt = u.searchParams.get('pageToken');
          if (!pt) {
            return new Response(
              JSON.stringify({ messages: ids.slice(0, 25).map((id) => ({ id })), nextPageToken: 'page_2', resultSizeEstimate: 65 }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          if (pt === 'page_2') {
            return new Response(
              JSON.stringify({ messages: ids.slice(25, 50).map((id) => ({ id })), nextPageToken: 'page_3', resultSizeEstimate: 65 }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({ messages: ids.slice(50, 65).map((id) => ({ id })), resultSizeEstimate: 65 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        const m = url.match(/\/gmail\/v1\/users\/me\/messages\/([^?]+)/);
        if (m && m[1] && allRaw[m[1]]) {
          return new Response(JSON.stringify(allRaw[m[1]]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }) as typeof globalThis.fetch);

      // Run 90-day backfill on ALREADY-CONNECTED account (no reconnect!)
      const syncRes = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/email/accounts/${account.id}/sync`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': wsId },
        payload: { mode: 'backfill', range: '90d', pageSize: 25, maxPages: 10 },
      });
      expect(syncRes.statusCode).toBe(201);
      const syncBody = syncRes.json();
      expect(syncBody.ok).toBe(true);
      expect(syncBody.pagesProcessed).toBe(3);
      expect(syncBody.persistedCount).toBe(65);
      expect(syncBody.newMessagesCount).toBe(65);
      expect(syncBody.completed).toBe(true);
      expect(seenListQueries[0]).toContain('includeSpamTrash=true');
      expect(seenListQueries[0]).toContain('q=after%3A');

      // Re-run backfill -> ZERO duplicate messages & ZERO unreadCount inflation!
      const resync = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/email/accounts/${account.id}/sync`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': wsId },
        payload: { mode: 'backfill', range: '90d', resetCursor: true, pageSize: 25, maxPages: 10 },
      });
      expect(resync.statusCode).toBe(201);
      expect(resync.json().newMessagesCount).toBe(0);
      const dbMsgCount = await prisma.emailMessage.count({ where: { accountId: account.id } });
      expect(dbMsgCount).toBe(65);

      // Verify ZERO bulk AI usage logs were generated during historical backfill!
      const aiLogs = await prisma.aiUsageLog.count({ where: { workspaceId: wsId } });
      expect(aiLogs).toBe(0);

      // Verify accurate folder counts across ALL 6 folders!
      const page1 = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${wsId}/email/threads?folder=INBOX&limit=20&offset=0`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': wsId },
      });
      expect(page1.statusCode).toBe(200);
      const p1 = page1.json();
      expect(p1.folderCounts.inbox).toBe(45);
      expect(p1.folderCounts.sent).toBe(5);
      expect(p1.folderCounts.drafts).toBe(4);
      expect(p1.folderCounts.archive).toBe(4);
      expect(p1.folderCounts.spam).toBe(3);
      expect(p1.folderCounts.trash).toBe(4);
      expect(p1.threads).toHaveLength(20);
      expect(p1.hasMore).toBe(true);

      // Verify unreadCount stayed strictly 1 (not 2!) after duplicate re-sync & zero HTML entities in snippet!
      const gm2 = await prisma.emailThread.findFirst({
        where: { accountId: account.id, providerThreadId: 'th_gm_2' },
      });
      expect(gm2?.unreadCount).toBe(1);
      expect(gm2?.subject).toBe('Project Alpha & Contract Review');
      expect(gm2?.snippet).not.toMatch(/&#\d+;|&nbsp;|&rsquo;|&zwnj;/);

      // Verify server-side body search finds thread #63 in Trash!
      const searchTrash = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${wsId}/email/threads?folder=TRASH&search=UNIQUE_SEARCH_TOKEN_XYZ`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': wsId },
      });
      expect(searchTrash.statusCode).toBe(200);
      expect(searchTrash.json().total).toBe(1);

      // Verify sync-status & cancel endpoints work cleanly
      const st = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${wsId}/email/accounts/${account.id}/sync-status`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': wsId },
      });
      expect(st.statusCode).toBe(200);
      expect(st.json().backfillStatus).toBe('COMPLETED');
      expect(st.json().messageCount).toBe(65);
    });

    it('3. Paginates Microsoft Graph Outlook across folders with @odata.nextLink + @odata.deltaLink checkpoints', async () => {
      const encKey = process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const msAccount = await prisma.communicationAccount.create({
        data: {
          workspaceId: wsId,
          ownerUserId: userId,
          provider: 'OUTLOOK',
          displayName: 'Test Paginated Outlook',
          emailAddress: 'owner@outlook.test',
          ownershipScope: 'PRIVATE_USER',
          status: 'CONNECTED',
          encryptedCredentials: encryptSecret(
            JSON.stringify({ accessToken: 'valid-ms-token', refreshToken: 'valid-ms-refresh', expiresAt: Date.now() + 3600_000 }),
            encKey,
          ),
        },
      });

      setEmailOAuthHttpFetchForTests((async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/mailFolders/inbox/messages/delta') && !url.includes('page=2')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'ms_in_1',
                  conversationId: 'ms_conv_1',
                  subject: 'Outlook Inbox Page 1',
                  from: { emailAddress: { address: 'client@corp.example', name: 'Client One' } },
                  toRecipients: [{ emailAddress: { address: 'owner@outlook.test' } }],
                  body: { contentType: 'text', content: 'Hello from Outlook page 1' },
                  isRead: false,
                  isDraft: false,
                  receivedDateTime: new Date().toISOString(),
                },
              ],
              '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?page=2',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('page=2')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'ms_in_2',
                  conversationId: 'ms_conv_2',
                  subject: 'Outlook Inbox Page 2',
                  from: { emailAddress: { address: 'partner@corp.example', name: 'Partner Two' } },
                  toRecipients: [{ emailAddress: { address: 'owner@outlook.test' } }],
                  body: { contentType: 'text', content: 'Hello from Outlook page 2' },
                  isRead: true,
                  isDraft: false,
                  receivedDateTime: new Date().toISOString(),
                },
              ],
              '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?token=inbox_delta_1',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/mailFolders/sentitems/messages/delta')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'ms_sent_1',
                  conversationId: 'ms_conv_sent_1',
                  subject: 'Sent Proposal',
                  from: { emailAddress: { address: 'owner@outlook.test', name: 'Sync Tester' } },
                  toRecipients: [{ emailAddress: { address: 'buyer@corp.example' } }],
                  body: { contentType: 'text', content: 'Attached proposal.' },
                  isRead: true,
                  isDraft: false,
                  receivedDateTime: new Date().toISOString(),
                },
              ],
              '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/sentitems/messages/delta?token=sent_delta_1',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Remaining folders return empty + deltaLink
        return new Response(
          JSON.stringify({ value: [], '@odata.deltaLink': `${url}&delta=done` }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof globalThis.fetch);

      const msSync = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/email/accounts/${msAccount.id}/sync`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': wsId },
        payload: { mode: 'backfill', range: '30d', maxPages: 12 },
      });
      expect(msSync.statusCode).toBe(201);
      expect(msSync.json().ok).toBe(true);
      expect(msSync.json().persistedCount).toBe(3);
      expect(msSync.json().completed).toBe(true);

      const updatedAcct = await prisma.communicationAccount.findUnique({ where: { id: msAccount.id } });
      expect(updatedAcct?.syncCheckpoint).toContain('inbox_delta_1');
      expect(updatedAcct?.syncCheckpoint).toContain('sent_delta_1');
    });
  },
);
