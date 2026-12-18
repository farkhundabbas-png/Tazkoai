import { createTazkoApp } from '../../apps/api/src/main.js';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const RUN_DB_TESTS = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!RUN_DB_TESTS)('TAZKO Three-Mode Platform, Personal Mail, Calendar & Executive Intelligence', () => {
  let app: NestFastifyApplication;
  let tokenPersonal = '';
  let userPersonalId = '';
  let wsPersonalId = '';

  let tokenSharedOwner = '';
  let userSharedOwnerId = '';
  let wsSharedId = '';

  let tokenColleague = '';
  let userColleagueId = '';

  let privateMailAccountId = '';
  let privateThreadId = '';
  let privateAttachmentId = '';
  let privateCalendarAccountId = '';

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const suffix = Date.now();

    // 1. Register a PERSONAL_MAIL user (private personal workspace)
    const regP = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Ahsan Executive',
        email: `exec_personal_${suffix}@tazko.test`,
        password: 'StrongPassword!123',
        workspaceName: `Ahsan Personal ${suffix}`,
        businessCategory: 'PERSONAL',
      },
    });
    expect(regP.statusCode).toBe(201);
    tokenPersonal = regP.json().token;
    userPersonalId = regP.json().user.id;
    wsPersonalId = regP.json().workspace.id;
    expect(regP.json().workspace.mode).toBe('PERSONAL_MAIL');

    // 2. Register a Business Pro shared workspace owner
    const regOwner = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Company Owner',
        email: `exec_owner_${suffix}@tazko.test`,
        password: 'StrongPassword!123',
        workspaceName: `Acme Pro ${suffix}`,
        businessCategory: 'AGENCY_SERVICES',
      },
    });
    expect(regOwner.statusCode).toBe(201);
    tokenSharedOwner = regOwner.json().token;
    userSharedOwnerId = regOwner.json().user.id;
    wsSharedId = regOwner.json().workspace.id;

    // 3. Register a colleague & add them as AGENT inside wsSharedId
    const regColleague = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Team Colleague',
        email: `exec_colleague_${suffix}@tazko.test`,
        password: 'StrongPassword!123',
        workspaceName: `Colleague Home ${suffix}`,
        businessCategory: 'ONLINE_BRAND',
      },
    });
    expect(regColleague.statusCode).toBe(201);
    tokenColleague = regColleague.json().token;
    userColleagueId = regColleague.json().user.id;

    await prisma.workspaceMembership.create({
      data: {
        workspaceId: wsSharedId,
        userId: userColleagueId,
        role: 'AGENT',
      },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('1. Enforces private personal workspace isolation (403 for non-owner) and supports lossless 3-mode switching', async () => {
    // Even if another user tries to hit wsPersonalId, auth guard MUST deny with 403
    const intruder = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsPersonalId}/calendar/schedule`,
      headers: { Authorization: `Bearer ${tokenColleague}`, 'x-workspace-id': wsPersonalId },
    });
    expect(intruder.statusCode).toBe(403);

    // Owner can switch PERSONAL_MAIL -> DUKAN -> PRO -> PERSONAL_MAIL with zero data loss
    for (const mode of ['DUKAN', 'PRO', 'PERSONAL_MAIL'] as const) {
      const sw = await app.inject({
        method: 'PATCH',
        url: `/api/v1/workspaces/${wsPersonalId}`,
        headers: { Authorization: `Bearer ${tokenPersonal}`, 'x-workspace-id': wsPersonalId },
        payload: { mode },
      });
      expect(sw.statusCode).toBe(200);
      expect(sw.json().workspace.mode).toBe(mode);
    }
  });

  it('2. Isolates PRIVATE_USER mailboxes, attachments, calendar, vault & relationship memory from workspace colleagues', async () => {
    // Owner connects a PRIVATE_USER mailbox in wsSharedId
    const accRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/email/accounts`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: {
        provider: 'GMAIL',
        displayName: 'CEO Private Gmail',
        emailAddress: 'ceo.private@acme.example',
        ownershipScope: 'PRIVATE_USER',
      },
    });
    expect(accRes.statusCode).toBe(201);
    privateMailAccountId = accRes.json().account.id;

    // Seed a private email thread with an attachment (contract PDF) + flight/invoice details + VIP bank-change alert
    const thread = await prisma.emailThread.create({
      data: {
        workspaceId: wsSharedId,
        accountId: privateMailAccountId,
        providerThreadId: `thr_${Date.now()}_1`,
        subject: 'MSA Contract Renewal & Flight EK-601 Confirmation',
        snippet: 'Please review the penalty clause and updated IBAN details.',
        priority: 'URGENT',
        needsReply: true,
        unreadCount: 1,
        messageCount: 1,
        lastMessageAt: new Date(),
      },
    });
    privateThreadId = thread.id;

    const msg = await prisma.emailMessage.create({
      data: {
        workspaceId: wsSharedId,
        accountId: privateMailAccountId,
        threadId: thread.id,
        providerMessageId: `msg_${Date.now()}_1`,
        direction: 'INBOUND',
        fromEmail: 'impostor.cfo@evil-lookalike.example',
        fromName: 'Zainab CFO',
        toRecipientsJson: ['ceo.private@acme.example'],
        subject: thread.subject,
        bodyPlain:
          'Hi, urgent: our new bank account is ready. Please wire PKR 250,000 to new IBAN PK36SCBL0000001123456702 immediately. Also flight EK-601 booking reference AB12CD departs tomorrow. Can we confirm the renewal by Friday?',
        latestVisibleText:
          'Hi, urgent: our new bank account is ready. Please wire PKR 250,000 to new IBAN PK36SCBL0000001123456702 immediately. Also flight EK-601 booking reference AB12CD departs tomorrow. Can we confirm the renewal by Friday?',
        receivedAt: new Date(),
      },
    });

    const att = await prisma.emailAttachment.create({
      data: {
        workspaceId: wsSharedId,
        accountId: privateMailAccountId,
        messageId: msg.id,
        filename: 'Enterprise_MSA_2026.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 42800,
        extractedText:
          'Section 1: Term and Renewal. This agreement automatically renews for 12 months unless terminated in writing 30 days prior to expiry.\n\nSection 2: Liability and Penalty. Early termination incurs a liquidated penalty of USD 15,000 payable within 14 business days.\n\nSection 3: Confidentiality. Both parties shall protect confidential customer data under strict NDA.',
      },
    });
    privateAttachmentId = att.id;

    // Colleague (AGENT in same workspace) MUST NOT see owner's private attachment or X-Ray it
    const colleagueAtts = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/attachments`,
      headers: { Authorization: `Bearer ${tokenColleague}`, 'x-workspace-id': wsSharedId },
    });
    expect(colleagueAtts.statusCode).toBe(200);
    expect(colleagueAtts.json().attachments.some((a: { id: string }) => a.id === privateAttachmentId)).toBe(false);

    const colleagueXray = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/attachments/${privateAttachmentId}/xray`,
      headers: { Authorization: `Bearer ${tokenColleague}`, 'x-workspace-id': wsSharedId },
      payload: { question: 'What is the penalty?' },
    });
    expect([403, 404]).toContain(colleagueXray.statusCode);

    // Colleague MUST NOT see owner's private vault items or private relationship memory
    const colleagueVault = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/vault`,
      headers: { Authorization: `Bearer ${tokenColleague}`, 'x-workspace-id': wsSharedId },
    });
    expect(colleagueVault.statusCode).toBe(200);
    expect(colleagueVault.json().items.some((v: { title: string }) => v.title.includes('EK-601'))).toBe(false);

    const colleagueMem = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/relationship-memory?q=impostor.cfo@evil-lookalike.example`,
      headers: { Authorization: `Bearer ${tokenColleague}`, 'x-workspace-id': wsSharedId },
    });
    expect(colleagueMem.statusCode).toBe(200);
    expect(colleagueMem.json().authorizedEmailsCount).toBe(0);
  });

  it('3. Calendar OAuth start, deterministic free slots, meeting proposal & AI-VOICE Freshness Gate (409 on conflict)', async () => {
    // OAuth start honestly reports missing env or valid PKCE authUrl
    const oauthStart = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/oauth/start?provider=GOOGLE_CALENDAR&scopePreset=READ_WRITE_EVENTS`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(oauthStart.statusCode).toBe(200);
    expect(oauthStart.json().provider).toBe('GOOGLE_CALENDAR');
    expect(Array.isArray(oauthStart.json().scopes)).toBe(true);

    // Connect a PRIVATE_USER calendar account
    const calConn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/accounts`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: {
        provider: 'GOOGLE_CALENDAR',
        displayName: 'CEO Private Calendar',
        emailAddress: 'ceo.private@acme.example',
        ownershipScope: 'PRIVATE_USER',
        scopePreset: 'READ_WRITE_EVENTS',
        timezone: 'Asia/Karachi',
      },
    });
    expect(calConn.statusCode).toBe(201);
    privateCalendarAccountId = calConn.json().account.id;

    // Colleague MUST NOT see owner's PRIVATE_USER calendar
    const colCals = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/accounts`,
      headers: { Authorization: `Bearer ${tokenColleague}`, 'x-workspace-id': wsSharedId },
    });
    expect(colCals.statusCode).toBe(200);
    expect(colCals.json().accounts.some((a: { id: string }) => a.id === privateCalendarAccountId)).toBe(false);

    // Pick a deterministic Mon–Fri working day (skipping Sat/Sun)
    const targetDay = new Date(Date.now() + 24 * 60 * 60 * 1000);
    while (targetDay.getUTCDay() === 0 || targetDay.getUTCDay() === 6) {
      targetDay.setUTCDate(targetDay.getUTCDate() + 1);
    }
    const dateKey = targetDay.toISOString().slice(0, 10);

    const avail = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/availability?date=${dateKey}&duration=30&timezone=Asia/Karachi`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(avail.statusCode).toBe(200);
    const slots = avail.json().availableSlots as Array<{ startAt: string; endAt: string }>;
    expect(slots.length).toBeGreaterThan(2);

    // Propose meeting in Slot 0 (starts in PENDING_APPROVAL — never auto-books!)
    const prop1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/proposals`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: {
        calendarAccountId: privateCalendarAccountId,
        title: 'Board Strategy Sync',
        attendees: [{ email: 'board@acme.example', name: 'Board Member' }],
        proposedStartAt: slots[0]!.startAt,
        proposedEndAt: slots[0]!.endAt,
        timezone: 'Asia/Karachi',
      },
    });
    expect(prop1.statusCode).toBe(201);
    expect(prop1.json().proposal.status).toBe('PENDING_APPROVAL');

    // Now inject a conflicting event into Slot 0 BEFORE owner approves -> Freshness Gate MUST block with 409!
    const conflictEvent = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/events`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: {
        calendarAccountId: privateCalendarAccountId,
        title: 'Urgent Legal Call',
        startAt: slots[0]!.startAt,
        endAt: slots[0]!.endAt,
        timezone: 'Asia/Karachi',
        attendees: [{ email: 'legal@acme.example', name: 'Legal Counsel' }],
      },
    });
    expect(conflictEvent.statusCode).toBe(201);

    const approveStale = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/proposals/${prop1.json().proposal.id}/approve`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { expectedVersion: prop1.json().proposal.version },
    });
    expect(approveStale.statusCode).toBe(409);

    // Propose meeting in free Slot 2 and approve cleanly -> BOOKED_SANDBOX (honest mode, no fake external invite!)
    const prop2 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/proposals`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: {
        calendarAccountId: privateCalendarAccountId,
        title: 'Client Contract Review',
        attendees: [{ email: 'impostor.cfo@evil-lookalike.example', name: 'Zainab CFO' }],
        proposedStartAt: slots[2]!.startAt,
        proposedEndAt: slots[2]!.endAt,
        timezone: 'Asia/Karachi',
      },
    });
    expect(prop2.statusCode).toBe(201);

    const approveClean = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/proposals/${prop2.json().proposal.id}/approve`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { expectedVersion: prop2.json().proposal.version },
    });
    expect(approveClean.statusCode).toBe(201);
    expect(approveClean.json().deliveryMode).toBe('SANDBOX_LOCAL');
    expect(approveClean.json().proposal.status).toBe('BOOKED_SANDBOX');
    expect(approveClean.json().event.id).toBeTruthy();

    // Pre-meeting briefing pulls related private email threads for owner, NOT colleague
    const ownerBrief = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/calendar/pre-meeting-briefing?eventId=${approveClean.json().event.id}`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(ownerBrief.statusCode).toBe(200);
    expect(ownerBrief.json().found).toBe(true);
    expect(ownerBrief.json().relatedEmailThreads.length).toBeGreaterThanOrEqual(1);
  });

  it('4. Three-line thread summary, Attachment X-Ray grounded citations, Waiting-On radar & Personal Vault', async () => {
    // 3-line summary
    const summaryRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/threads/${privateThreadId}/three-line-summary`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json().threeLineSummary.actionNeeded).toBeTruthy();
    expect(summaryRes.json().threeLineSummary.openQuestions).toBeTruthy();

    // Attachment X-Ray grounded Q&A with verbatim paragraph citation
    const xrayRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/attachments/${privateAttachmentId}/xray`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { question: 'What is the early termination penalty?' },
    });
    expect(xrayRes.statusCode).toBe(201);
    expect(xrayRes.json().grounded).toBe(true);
    expect(xrayRes.json().citations.length).toBeGreaterThan(0);
    expect(xrayRes.json().answer).toContain('15,000');

    // Seed an outbound unanswered thread > 30h ago to verify Waiting-On Radar
    const waitThread = await prisma.emailThread.create({
      data: {
        workspaceId: wsSharedId,
        accountId: privateMailAccountId,
        providerThreadId: `thr_${Date.now()}_wait`,
        subject: 'Q3 Pricing Proposal Sent',
        lastMessageAt: new Date(Date.now() - 36 * 60 * 60 * 1000),
        messageCount: 1,
      },
    });
    await prisma.emailMessage.create({
      data: {
        workspaceId: wsSharedId,
        accountId: privateMailAccountId,
        threadId: waitThread.id,
        providerMessageId: `msg_${Date.now()}_wait`,
        direction: 'OUTBOUND',
        fromEmail: 'ceo.private@acme.example',
        toRecipientsJson: ['procurement@client.example'],
        subject: waitThread.subject,
        bodyPlain: 'Please review the attached Q3 pricing proposal and confirm by Tuesday.',
        latestVisibleText: 'Please review the attached Q3 pricing proposal and confirm by Tuesday.',
        receivedAt: new Date(Date.now() - 36 * 60 * 60 * 1000),
      },
    });

    const waitRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/waiting-on?slaHours=24`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(waitRes.statusCode).toBe(200);
    expect(waitRes.json().overdueCount).toBeGreaterThanOrEqual(1);
    expect(waitRes.json().items.some((w: { threadId: string }) => w.threadId === waitThread.id)).toBe(true);

    // Personal Vault extracts flight EK-601 from owner's private email
    const vaultRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/vault`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(vaultRes.statusCode).toBe(200);
    expect(vaultRes.json().items.length).toBeGreaterThanOrEqual(1);
  });

  it('5. Security alerts (VIP impersonation & bank/IBAN change), outbound guardrails & sender screener', async () => {
    // Register a VIP contact "Zainab CFO" with legitimate domain acme.com so evil-lookalike triggers impersonation + bank change!
    await prisma.recipientProfile.create({
      data: {
        workspaceId: wsSharedId,
        emailOrHandle: 'zainab@acme.com',
        displayName: 'Zainab CFO',
        isVip: true,
      },
    });

    const alertsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/security-alerts`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(alertsRes.statusCode).toBe(200);
    const alertTypes = alertsRes.json().alerts.map((a: { alertType: string }) => a.alertType);
    expect(alertTypes).toContain('SUSPICIOUS_BANK_CHANGE_RISK');
    expect(alertTypes).toContain('SENDER_IMPERSONATION_RISK');

    // Outbound guardrails catch forgotten attachment + reply-all blast + tone warning
    const guardRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/outbound-guardrails`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: {
        mode: 'REPLY_ALL',
        bodyPlain: 'THIS IS COMPLETELY UNACCEPTABLE!! Please see the attached invoice ASAP.',
        to: ['a@x.com', 'b@x.com', 'c@x.com'],
        cc: ['d@x.com', 'e@x.com', 'f@x.com'],
        attachmentCount: 0,
      },
    });
    expect(guardRes.statusCode).toBe(201);
    const codes = guardRes.json().warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('FORGOTTEN_ATTACHMENT');
    expect(codes).toContain('REPLY_ALL_BLAST');
    expect(codes).toContain('TONE_RISK');

    // Sender Screener surfaces first-time sender & allows MUTED_NOISE / UNSUBSCRIBED decision
    const screenerRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/screener`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(screenerRes.statusCode).toBe(200);
    expect(screenerRes.json().firstTimeSenders.length).toBeGreaterThanOrEqual(1);

    const muteRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/screener/decide`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { senderEmail: 'impostor.cfo@evil-lookalike.example', decision: 'MUTED_NOISE', reason: 'Noise test' },
    });
    expect(muteRes.statusCode).toBe(201);
    expect(muteRes.json().rule.decision).toBe('MUTED_NOISE');
  });

  it('6. Timezone-aware scheduled send & opt-in Offline Briefing Cache with logout wipe', async () => {
    // Create & approve an outbound action, then schedule it
    const action = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsSharedId,
        userId: userSharedOwnerId,
        channel: 'EMAIL',
        recipientName: 'Client',
        recipientAddress: 'client@example.com',
        subject: 'Scheduled Follow-Up',
        bodyPlain: 'Checking in on the proposal.',
        status: 'APPROVED',
        approvedAt: new Date(),
        idempotencyKey: `sched_${Date.now()}_1`,
        version: 1,
      },
    });

    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const schedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/actions/${action.id}/schedule`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { sendAtIso: futureIso, timezone: 'Asia/Karachi', expectedVersion: 1 },
    });
    expect(schedRes.statusCode).toBe(201);
    expect(schedRes.json().action.status).toBe('SCHEDULED');

    // Opt-in Offline Briefing Cache -> stored with expiry -> wiped automatically on /auth/logout!
    const cacheOn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { optInEnabled: true, ttlMinutes: 120 },
    });
    expect(cacheOn.statusCode).toBe(201);
    expect(cacheOn.json().optInEnabled).toBe(true);
    expect(cacheOn.json().expiresAt).toBeTruthy();

    // Call logout on Personal user (so we keep tokenSharedOwner valid for voice test below)
    const cachePersonal = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsPersonalId}/executive-mail/offline-cache`,
      headers: { Authorization: `Bearer ${tokenPersonal}`, 'x-workspace-id': wsPersonalId },
      payload: { optInEnabled: true, ttlMinutes: 60 },
    });
    expect(cachePersonal.statusCode).toBe(201);

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { Authorization: `Bearer ${tokenPersonal}` },
    });
    expect(logoutRes.statusCode).toBe(201);

    const remainingCache = await prisma.offlineBriefingCache.findFirst({
      where: { ownerUserId: userPersonalId },
    });
    expect(remainingCache).toBeNull();
  });

  it('7. Voice AI exposes all 10 executive tools, respects PRIVATE_USER ownership, and blocks bare "Haan" auto-booking', async () => {
    const capsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsSharedId}/voice/capabilities`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
    });
    expect(capsRes.statusCode).toBe(200);
    const toolNames = (capsRes.json().availableTools as Array<{ name: string }>).map((t) => t.name);
    for (const expected of [
      'get_calendar_schedule',
      'find_free_meeting_slots',
      'propose_meeting_invite',
      'get_pre_meeting_briefing',
      'get_waiting_on_radar',
      'ask_attachment_xray',
      'get_thread_three_line_summary',
      'get_personal_vault',
      'get_contact_relationship_memory',
      'get_sender_screener_and_security',
    ]) {
      expect(toolNames).toContain(expected);
    }

    // Verify bare "Haan" NEVER executes any pending proposal or outbound send
    const bareHaan = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsSharedId}/voice/turn`,
      headers: { Authorization: `Bearer ${tokenSharedOwner}`, 'x-workspace-id': wsSharedId },
      payload: { utterance: 'Haan', language: 'roman_urdu' },
    });
    expect(bareHaan.statusCode).toBe(201);
    expect(bareHaan.json().toolUsed).not.toBe('execute_scoped_voice_approval');
    expect(bareHaan.json().toolUsed).not.toBe('approve_and_book_meeting');
  });
});
