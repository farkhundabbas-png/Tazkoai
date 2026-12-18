import { createTazkoApp } from '../../apps/api/src/main.js';
import { setCalendarHttpFetchForTests } from '../../apps/api/src/modules/executive-mail/calendar.service.js';
import {
  setOfflineTtsSynthesizerForTests,
  setUnsubscribeHttpFetchForTests,
} from '../../apps/api/src/modules/executive-mail/executive-mail.service.js';
import { processNextJob } from '../../apps/worker/src/main.js';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const RUN_DB_TESTS = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!RUN_DB_TESTS)('TAZKO Three-Mode Functional & Security Closure Suite (Negative + Positive)', () => {
  let app: NestFastifyApplication;
  let ownerToken = '';
  let ownerId = '';
  let wsId = '';
  let colleagueToken = '';
  let colleagueId = '';
  let privateAccountId = '';

  const origGoogleId = process.env.GOOGLE_CLIENT_ID;
  const origGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const suffix = Date.now();
    const regOwner = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Closure Owner',
        email: `closure_owner_${suffix}@tazko.test`,
        password: 'StrongPassword!123',
        workspaceName: `Closure Corp ${suffix}`,
        businessCategory: 'AGENCY_SERVICES',
      },
    });
    expect(regOwner.statusCode).toBe(201);
    ownerToken = regOwner.json().token;
    ownerId = regOwner.json().user.id;
    wsId = regOwner.json().workspace.id;

    const regCol = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Closure Colleague',
        email: `closure_col_${suffix}@tazko.test`,
        password: 'StrongPassword!123',
        workspaceName: `Colleague Space ${suffix}`,
        businessCategory: 'PERSONAL',
      },
    });
    expect(regCol.statusCode).toBe(201);
    colleagueToken = regCol.json().token;
    colleagueId = regCol.json().user.id;

    await prisma.workspaceMembership.create({
      data: { workspaceId: wsId, userId: colleagueId, role: 'AGENT' },
    });

    const acc = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/email/accounts`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {
        provider: 'GMAIL',
        displayName: 'Owner Private Gmail',
        emailAddress: `owner.private.${suffix}@acme.example`,
        ownershipScope: 'PRIVATE_USER',
      },
    });
    expect(acc.statusCode).toBe(201);
    privateAccountId = acc.json().account.id;
  });

  afterEach(() => {
    setCalendarHttpFetchForTests(null);
    setUnsubscribeHttpFetchForTests(null);
    setOfflineTtsSynthesizerForTests(null);
    if (origGoogleId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origGoogleId;
    if (origGoogleSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = origGoogleSecret;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('1. Calendar OAuth PKCE state integrity, real provider token exchange/sync/revocation, NO fake live IDs & concurrent booking lock', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';

    // A. Start OAuth -> persists single-use PKCE state in PostgreSQL
    const startRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/calendar/oauth/start?provider=GOOGLE_CALENDAR&scopePreset=READ_WRITE_EVENTS`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().configured).toBe(true);
    const state = startRes.json().state as string;
    expect(state).toBeTruthy();

    // B. Negative: forged state or wrong provider MUST be rejected (401)
    const badState = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/google_calendar/callback?state=forged_state_xyz&code=abc`,
    });
    expect(badState.statusCode).toBe(401);

    const wrongProvider = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/microsoft_calendar/callback?state=${encodeURIComponent(state)}&code=abc`,
    });
    expect(wrongProvider.statusCode).toBe(401);

    // C. Positive: complete real PKCE callback with mock provider HTTP transport verifying code_verifier is sent!
    let sawCodeVerifier = false;
    let liveBusyConflict = false;
    let rejectCreateEvent = false;
    let revokeCalled = false;

    setCalendarHttpFetchForTests((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        const bodyStr = String(init?.body ?? '');
        if (bodyStr.includes('code_verifier=')) sawCodeVerifier = true;
        return new Response(
          JSON.stringify({
            access_token: 'ya29.real_contract_access',
            refresh_token: '1//real_contract_refresh',
            expires_in: 3600,
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('googleapis.com/oauth2/v2/userinfo')) {
        return new Response(JSON.stringify({ email: 'exec.calendar@acme.example', name: 'Exec Cal' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/calendar/v3/calendars/primary/events') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'google_real_evt_sync_001',
                summary: 'Synced Board Prep',
                start: { dateTime: new Date(Date.now() + 72 * 3600 * 1000).toISOString(), timeZone: 'UTC' },
                end: { dateTime: new Date(Date.now() + 73 * 3600 * 1000).toISOString(), timeZone: 'UTC' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/calendar/v3/freeBusy')) {
        return new Response(
          JSON.stringify({
            calendars: {
              primary: {
                busy: liveBusyConflict
                  ? [{ start: new Date(Date.now() + 96 * 3600 * 1000).toISOString(), end: new Date(Date.now() + 97 * 3600 * 1000).toISOString() }]
                  : [],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/calendar/v3/calendars/primary/events') && init?.method === 'POST') {
        if (rejectCreateEvent) {
          return new Response(JSON.stringify({ error: { message: 'Provider quota/rejection' } }), { status: 503 });
        }
        return new Response(
          JSON.stringify({ id: 'gcal_authoritative_evt_999', hangoutLink: 'https://meet.google.com/abc-defg-hij' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('oauth2.googleapis.com/revoke')) {
        revokeCalled = true;
        return new Response('', { status: 200 });
      }
      return new Response('Unexpected URL: ' + url, { status: 500 });
    }) as typeof globalThis.fetch);

    const cbRes = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/google_calendar/callback?state=${encodeURIComponent(state)}&code=auth_code_123`,
    });
    expect(cbRes.statusCode).toBe(200);
    expect(sawCodeVerifier).toBe(true);
    expect(cbRes.json().account.status).toBe('CONNECTED');
    expect(cbRes.json().initialSync.syncedCount).toBe(1);
    const liveCalId = cbRes.json().account.id as string;

    // D. Negative: replaying the EXACT same OAuth state MUST fail (single-use!)
    const replayCb = await app.inject({
      method: 'GET',
      url: `/api/v1/oauth/google_calendar/callback?state=${encodeURIComponent(state)}&code=auth_code_123`,
    });
    expect(replayCb.statusCode).toBe(401);

    // E. Negative: provider rejects event creation -> MUST mark FAILED & throw 502 (NEVER synthetic live_evt_ or BOOKED!)
    const startA = new Date(Date.now() + 96 * 3600 * 1000).toISOString();
    const endA = new Date(Date.now() + 96.5 * 3600 * 1000).toISOString();
    const propFail = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calendar/proposals`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { calendarAccountId: liveCalId, title: 'Rejected Live Meeting', attendees: [], proposedStartAt: startA, proposedEndAt: endA },
    });
    expect(propFail.statusCode).toBe(201);
    rejectCreateEvent = true;

    // Also verify missing expectedVersion is rejected (400)!
    const missingVer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calendar/proposals/${propFail.json().proposal.id}/approve`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {},
    });
    expect(missingVer.statusCode).toBe(400);

    const failedBook = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calendar/proposals/${propFail.json().proposal.id}/approve`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { expectedVersion: 1 },
    });
    expect(failedBook.statusCode).toBe(502);
    const failedRow = await prisma.meetingProposal.findUniqueOrThrow({ where: { id: propFail.json().proposal.id } });
    expect(failedRow.status).toBe('FAILED');
    expect(failedRow.providerEventId).toBeNull();

    // F. Negative: live provider freeBusy reports conflict right before booking -> 409 STALE_CONFLICT!
    rejectCreateEvent = false;
    liveBusyConflict = true;
    const propConflict = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calendar/proposals`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { calendarAccountId: liveCalId, title: 'Live Busy Conflict', attendees: [], proposedStartAt: startA, proposedEndAt: endA },
    });
    const busyBook = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calendar/proposals/${propConflict.json().proposal.id}/approve`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { expectedVersion: 1 },
    });
    expect(busyBook.statusCode).toBe(409);

    // G. Positive + Concurrency Protection: 2 simultaneous approvals on the same proposal -> EXACTLY 1 succeeds with real provider ID!
    liveBusyConflict = false;
    const propConc = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calendar/proposals`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {
        calendarAccountId: liveCalId,
        title: 'Authoritative Live Meeting',
        attendees: [{ email: 'partner@acme.example' }],
        proposedStartAt: new Date(Date.now() + 120 * 3600 * 1000).toISOString(),
        proposedEndAt: new Date(Date.now() + 120.5 * 3600 * 1000).toISOString(),
      },
    });
    expect(propConc.statusCode).toBe(201);

    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/calendar/proposals/${propConc.json().proposal.id}/approve`,
        headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
        payload: { expectedVersion: 1 },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/calendar/proposals/${propConc.json().proposal.id}/approve`,
        headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
        payload: { expectedVersion: 1 },
      }),
    ]);
    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([201, 409]);
    const winner = r1.statusCode === 201 ? r1.json() : r2.json();
    expect(winner.deliveryMode).toBe('LIVE');
    expect(winner.proposal.providerEventId).toBe('gcal_authoritative_evt_999');

    // H. Disconnect revokes token at Google!
    const disc = await app.inject({
      method: 'DELETE',
      url: `/api/v1/workspaces/${wsId}/calendar/accounts/${liveCalId}`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
    });
    expect(disc.statusCode).toBe(200);
    expect(revokeCalled).toBe(true);
    expect(disc.json().revokedAtProvider).toBe(true);
  });

  it('2. Scheduled Sending Authorization: blocks PENDING_REVIEW, missing/stale version, guardrails & tampered worker dispatch', async () => {
    const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();

    // A. Negative: PENDING_REVIEW action MUST be rejected (403) and approvedAt MUST remain null!
    const unapproved = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId: ownerId,
        accountId: privateAccountId,
        channel: 'EMAIL',
        recipientName: 'Client',
        recipientAddress: 'client@example.com',
        subject: 'Unapproved Draft',
        bodyPlain: 'Clean message ready for review.',
        status: 'PENDING_REVIEW',
        idempotencyKey: `sched_unapproved_${Date.now()}`,
        version: 1,
      },
    });
    const resUnapproved = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/actions/${unapproved.id}/schedule`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { sendAtIso: futureIso, timezone: 'Asia/Karachi', expectedVersion: 1 },
    });
    expect(resUnapproved.statusCode).toBe(403);
    const checkUnapproved = await prisma.communicationActionItem.findUniqueOrThrow({ where: { id: unapproved.id } });
    expect(checkUnapproved.approvedAt).toBeNull();
    expect(checkUnapproved.status).toBe('PENDING_REVIEW');

    // B. Approve it, then test missing expectedVersion (400) and wrong expectedVersion (409)
    await prisma.communicationActionItem.update({
      where: { id: unapproved.id },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    const resNoVer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/actions/${unapproved.id}/schedule`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { sendAtIso: futureIso, timezone: 'Asia/Karachi' },
    });
    expect(resNoVer.statusCode).toBe(400);

    const resWrongVer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/actions/${unapproved.id}/schedule`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { sendAtIso: futureIso, timezone: 'Asia/Karachi', expectedVersion: 99 },
    });
    expect(resWrongVer.statusCode).toBe(409);

    // C. Valid schedule succeeds and creates binding hash; tampering with body afterward MUST block worker dispatch!
    const soonIso = new Date(Date.now() + 2000).toISOString();
    const resOk = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/actions/${unapproved.id}/schedule`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { sendAtIso: soonIso, timezone: 'Asia/Karachi', expectedVersion: 1 },
    });
    expect(resOk.statusCode).toBe(201);
    const jobId = resOk.json().jobId as string;
    expect(resOk.json().approvalBindingHash).toBeTruthy();

    // Tamper body directly in DB without incrementing version & make job immediately runnable
    await prisma.communicationActionItem.update({
      where: { id: unapproved.id },
      data: { bodyPlain: 'TAMPERED WIRE INSTRUCTIONS TO HACKER!' },
    });
    await prisma.backgroundJob.update({
      where: { id: jobId },
      data: { runAfter: new Date(Date.now() - 1000) },
    });

    // Drain jobs until our job completes
    for (let i = 0; i < 10; i++) {
      const processed = await processNextJob();
      const j = await prisma.backgroundJob.findUnique({ where: { id: jobId } });
      if (j?.status === 'COMPLETED' || !processed) break;
    }
    const afterJob = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(afterJob.lastError).toMatch(/tampered|content\/recipient/i);
    const afterAction = await prisma.communicationActionItem.findUniqueOrThrow({ where: { id: unapproved.id } });
    expect(afterAction.status).toBe('SCHEDULED'); // NEVER executed!
  });

  it('3. Actual Pre-Send Guardrail Enforcement on Direct Composer AND Action Queue Execution', async () => {
    // A. Direct Composer: forgotten attachment MUST block with 409 PRE_SEND_GUARDRAIL_BLOCK
    const blockedCompose = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/email/compose`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {
        accountId: privateAccountId,
        mode: 'NEW',
        to: ['buyer@example.com'],
        subject: 'Invoice',
        bodyPlain: 'Please see the attached invoice PDF for payment.',
        attachmentCount: 0,
      },
    });
    expect(blockedCompose.statusCode).toBe(409);
    expect(blockedCompose.json().code).toBe('PRE_SEND_GUARDRAIL_BLOCK');

    // B. Direct Composer: sensitive CNIC / password leak MUST also block!
    const blockedSecret = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/email/compose`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {
        accountId: privateAccountId,
        mode: 'NEW',
        to: ['buyer@example.com'],
        subject: 'Credentials',
        bodyPlain: 'Here is my CNIC 42101-1234567-1 and password: MySecretPass99',
        attachmentCount: 0,
      },
    });
    expect(blockedSecret.statusCode).toBe(409);
    expect(blockedSecret.json().warnings.some((w: { code: string }) => w.code === 'SENSITIVE_CONTENT_RISK')).toBe(true);

    // C. Direct Composer with explicit acknowledgeWarnings: true proceeds cleanly (without 409 block)
    const ackedCompose = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/email/compose`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {
        accountId: privateAccountId,
        mode: 'NEW',
        to: ['buyer@example.com'],
        subject: 'Invoice',
        bodyPlain: 'Please see the attached invoice PDF.',
        attachmentCount: 0,
        acknowledgeWarnings: true,
      },
    });
    expect(ackedCompose.statusCode).toBe(201);

    // D. Action Queue Execution: APPROVED email mentioning attachment MUST block unless acknowledgeWarnings: true
    const actionWithRisk = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId: ownerId,
        accountId: privateAccountId,
        channel: 'EMAIL',
        recipientName: 'Buyer',
        recipientAddress: 'buyer@example.com',
        subject: 'Contract',
        bodyPlain: 'Find attached the signed PDF.',
        status: 'APPROVED',
        approvedAt: new Date(),
        idempotencyKey: `guard_exec_${Date.now()}`,
        version: 1,
      },
    });
    const blockedExec = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${actionWithRisk.id}/execute`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { expectedVersion: 1 },
    });
    expect(blockedExec.statusCode).toBe(409);
    expect(blockedExec.json().code).toBe('PRE_SEND_GUARDRAIL_BLOCK');
  });

  it('4. Honest Safe Unsubscribe: separates Local Mute vs RFC 8058 One-Click, SSRF guard & mailto draft', async () => {
    // Seed 3 newsletters in Owner's private mailbox: (1) no header, (2) SSRF loopback URL, (3) valid RFC 8058 HTTPS, (4) mailto only
    const ingest = async (fromEmail: string, lu?: string, lup?: string) => {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/email/ingest`,
        headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
        payload: {
          accountId: privateAccountId,
          fromEmail,
          subject: `Newsletter from ${fromEmail}`,
          bodyPlain: 'Weekly newsletter digest.',
          listUnsubscribeHeader: lu,
          listUnsubscribePostHeader: lup,
        },
      });
      expect(r.statusCode).toBe(201);
      return r.json();
    };

    await ingest('noheader@promo.example');
    await ingest('ssrf@evil.example', '<https://127.0.0.1/internal-admin>', 'List-Unsubscribe=One-Click');
    await ingest('rfc8058@news.example', '<https://tazko.ai/unsubscribe-test>', 'List-Unsubscribe=One-Click');
    await ingest('mailto@digest.example', '<mailto:unsubscribe@digest.example?subject=RemoveMe>');

    // A. Local gatekeeper mute MUST NEVER report external UNSUBSCRIBED
    const localMute = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/screener/decide`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { senderEmail: 'noheader@promo.example', decision: 'UNSUBSCRIBED' },
    });
    expect(localMute.statusCode).toBe(201);
    expect(localMute.json().rule.decision).toBe('MUTED_NOISE');
    expect(localMute.json().rule.unsubscribeStatus).toBe('LOCAL_MUTE_ONLY');

    // B. Unsubscribe without confirmUnsubscribe: true MUST fail (400)
    const noConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/screener/unsubscribe`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { senderEmail: 'noheader@promo.example', confirmUnsubscribe: false },
    });
    expect(noConfirm.statusCode).toBe(400);

    // C. No List-Unsubscribe header -> honest UNSUPPORTED (never PROVIDER_ACCEPTED)
    const unsup = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/screener/unsubscribe`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { senderEmail: 'noheader@promo.example', confirmUnsubscribe: true },
    });
    expect(unsup.statusCode).toBe(201);
    expect(unsup.json().executionStatus).toBe('UNSUPPORTED');

    // D. SSRF loopback URL -> blocked with 403 Forbidden!
    const ssrfRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/screener/unsubscribe`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { senderEmail: 'ssrf@evil.example', confirmUnsubscribe: true },
    });
    expect(ssrfRes.statusCode).toBe(403);

    // E. Valid RFC 8058 HTTPS One-Click -> executes real POST & records PROVIDER_ACCEPTED
    let sawOneClickPost = false;
    setUnsubscribeHttpFetchForTests((async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' && String(init.body).includes('List-Unsubscribe=One-Click')) {
        sawOneClickPost = true;
      }
      return new Response('OK', { status: 200 });
    }) as typeof globalThis.fetch);

    const rfcRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/screener/unsubscribe`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { senderEmail: 'rfc8058@news.example', confirmUnsubscribe: true },
    });
    expect(rfcRes.statusCode).toBe(201);
    expect(sawOneClickPost).toBe(true);
    expect(rfcRes.json().executionStatus).toBe('PROVIDER_ACCEPTED');
    expect(rfcRes.json().rule.decision).toBe('UNSUBSCRIBED');

    // F. mailto: List-Unsubscribe -> queues explicit approval-gated draft (MAILTO_DRAFT_CREATED, NOT sent!)
    const mailtoRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/screener/unsubscribe`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { senderEmail: 'mailto@digest.example', confirmUnsubscribe: true },
    });
    expect(mailtoRes.statusCode).toBe(201);
    expect(mailtoRes.json().executionStatus).toBe('MAILTO_DRAFT_CREATED');
    expect(mailtoRes.json().draftActionId).toBeTruthy();
  });

  it('5. Offline Spoken Briefing (Honest Unavailable + Real Provider TTS in User Language + Privacy/Expiry) & Thread/Rider Proof', async () => {
    // A1. Negative: when NO TTS provider is configured, MUST report honest UNAVAILABLE (ZERO synthetic chime!)
    const cacheNoTts = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { optInEnabled: true, ttlMinutes: 60 },
    });
    expect(cacheNoTts.statusCode).toBe(201);
    expect(cacheNoTts.json().audioStatus).toBe('UNAVAILABLE');
    expect(cacheNoTts.json().audio).toBeNull();
    expect(cacheNoTts.json().audioUnavailableReason).toMatch(/No TTS-capable AI provider/i);
    expect(cacheNoTts.json().spokenScript).toBeTruthy();

    const dbNoTts = await prisma.offlineBriefingCache.findUniqueOrThrow({
      where: { workspaceId_ownerUserId: { workspaceId: wsId, ownerUserId: ownerId } },
    });
    expect(dbNoTts.audioBase64).toBeNull();
    expect(dbNoTts.audioSource).toBe('UNAVAILABLE');

    // A2. Positive: with configured Azure OpenAI TTS, synthesizes ACTUAL spokenScript in user's preferred language!
    await prisma.userVoicePreference.upsert({
      where: { userId: ownerId },
      create: { userId: ownerId, aiSpokenLanguage: 'ur', preferredVoice: 'coral' },
      update: { aiSpokenLanguage: 'ur', preferredVoice: 'coral' },
    });
    let capturedScript = '';
    let capturedVoice = '';
    let capturedLang = '';
    const fakeMp3Bytes = Buffer.from('ID3_REAL_SPOKEN_AZURE_OPENAI_TTS_PAYLOAD_URDU_BRIEFING');
    setOfflineTtsSynthesizerForTests(async (p) => {
      capturedScript = p.text;
      capturedVoice = p.voice ?? '';
      capturedLang = p.language;
      return {
        ok: true,
        provider: 'azure_openai',
        model: 'gpt-4o-mini-tts',
        mimeType: 'audio/mpeg',
        audioBuffer: fakeMp3Bytes,
      };
    });

    const cacheOn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { optInEnabled: true, ttlMinutes: 60 },
    });
    expect(cacheOn.statusCode).toBe(201);
    expect(capturedLang).toBe('ur');
    expect(capturedVoice).toBe('coral');
    expect(capturedScript).toContain('Assalam-o-Alaikum');
    expect(cacheOn.json().audioStatus).toBe('READY');
    expect(cacheOn.json().audio.source).toBe('PROVIDER_TTS');
    expect(cacheOn.json().audio.provider).toBe('azure_openai');
    expect(cacheOn.json().audio.mimeType).toBe('audio/mpeg');
    expect(cacheOn.json().audio.base64).toBe(fakeMp3Bytes.toString('base64'));

    // Also verify English language preference generates English spoken script!
    await prisma.userVoicePreference.update({
      where: { userId: ownerId },
      data: { aiSpokenLanguage: 'en', preferredVoice: 'alloy' },
    });
    const cacheEn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { optInEnabled: true, ttlMinutes: 60 },
    });
    expect(cacheEn.statusCode).toBe(201);
    expect(capturedLang).toBe('en');
    expect(capturedScript).toContain('TAZKO private executive briefing');

    // A3. Verify GET returns cached real spoken audio for owner, while colleague gets ZERO data!
    const ownerRead = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
    });
    expect(ownerRead.statusCode).toBe(200);
    expect(ownerRead.json().audioStatus).toBe('READY');
    expect(ownerRead.json().audio.base64).toBe(fakeMp3Bytes.toString('base64'));

    const colCache = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${colleagueToken}`, 'x-workspace-id': wsId },
    });
    expect(colCache.statusCode).toBe(200);
    expect(colCache.json().cached).toBe(false);
    expect(colCache.json().audio).toBeNull();

    // A4. Negative: AI Firewall locked blocks speech generation honestly!
    await prisma.workspace.update({ where: { id: wsId }, data: { aiEnabled: false } });
    const firewallBlocked = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { optInEnabled: true, ttlMinutes: 60 },
    });
    expect(firewallBlocked.statusCode).toBe(201);
    expect(firewallBlocked.json().audioStatus).toBe('UNAVAILABLE');
    expect(firewallBlocked.json().audio).toBeNull();
    expect(firewallBlocked.json().audioUnavailableReason).toMatch(/AI Firewall/i);
    await prisma.workspace.update({ where: { id: wsId }, data: { aiEnabled: true } });

    // A5. Expire owner's row -> GET MUST auto-purge it and return cached: false, expired: true!
    await prisma.offlineBriefingCache.update({
      where: { workspaceId_ownerUserId: { workspaceId: wsId, ownerUserId: ownerId } },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expiredRead = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
    });
    expect(expiredRead.statusCode).toBe(200);
    expect(expiredRead.json().cached).toBe(false);
    expect(expiredRead.json().expired).toBe(true);
    expect(expiredRead.json().audio).toBeNull();

    // B. Personal Mail full thread workflow: mark unread -> mark read -> archive
    const ingested = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/email/ingest`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: {
        accountId: privateAccountId,
        fromEmail: 'partner@acme.example',
        subject: 'Organize Thread Test',
        bodyPlain: 'Can we finalize the proposal today?',
      },
    });
    const threadId = ingested.json().threadId as string;

    const markUnread = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/email/threads/${threadId}/priority`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { isRead: false },
    });
    expect(markUnread.statusCode).toBe(200);
    expect(markUnread.json().thread.unreadCount).toBeGreaterThanOrEqual(1);

    const archiveThread = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/email/threads/${threadId}/priority`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { isArchived: true, isRead: true },
    });
    expect(archiveThread.statusCode).toBe(200);
    expect(archiveThread.json().thread.isArchived).toBe(true);
    expect(archiveThread.json().thread.unreadCount).toBe(0);

    // C. Rider Proof Photo Upload endpoint exists & enforces invalid token (404) + valid multipart PNG!
    const badRider = await app.inject({
      method: 'POST',
      url: '/api/v1/public/rider/invalid_token_xyz/proof',
    });
    expect(badRider.statusCode).toBe(404);

    // Create a real order + assign rider -> upload valid PNG delivery proof photo!
    const cust = await prisma.customer.create({
      data: { workspaceId: wsId, name: 'Proof Test Customer', phone: '+923001112233' },
    });
    const ord = await prisma.order.create({
      data: {
        workspaceId: wsId,
        customerId: cust.id,
        orderNumber: `ORD-PRF-${Date.now()}`,
        subtotal: 500,
        grandTotal: 500,
        status: 'OUT_FOR_DELIVERY',
      },
    });
    const rider = await prisma.rider.create({
      data: { workspaceId: wsId, name: 'Ali Rider', phone: '+923009998877' },
    });
    const assign = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/orders/${ord.id}/assign-rider`,
      headers: { Authorization: `Bearer ${ownerToken}`, 'x-workspace-id': wsId },
      payload: { riderId: rider.id },
    });
    expect(assign.statusCode).toBe(201);
    const riderToken = String(assign.json().riderPortalPath).split('/').pop()!;

    // Build minimal multipart/form-data body with real 1x1 PNG bytes
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea7d655450000000049454e44ae426082',
      'hex',
    );
    const boundary = '----TazkoRiderBoundary';
    const mpBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="delivery.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const uploadProof = await app.inject({
      method: 'POST',
      url: `/api/v1/public/rider/${encodeURIComponent(riderToken)}/proof`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: mpBody,
    });
    expect(uploadProof.statusCode).toBe(201);
    expect(uploadProof.json().ok).toBe(true);
    expect(uploadProof.json().proofUploaded).toBe(true);
    // Verify zero internal workspaceId leakage to unauthenticated rider caller AND persisted DB proofPhotoUrl!
    expect(JSON.stringify(uploadProof.json())).not.toContain(wsId);
    const updatedOrder = await prisma.order.findUniqueOrThrow({ where: { id: ord.id } });
    expect(updatedOrder.proofPhotoUrl).toBeTruthy();
  });
});
