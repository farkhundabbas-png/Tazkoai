import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { createTazkoApp } from '../../apps/api/src/main.js';
import {
  VoiceTurnTracker,
  buildCleanSessionUpdate,
  buildVerbatimSpeakCommand,
  isLikelySpeakerEcho,
} from '../../apps/web/src/lib/voice-turn-tracker.js';

const runIntegration = process.env.TAZKO_RUN_INTEGRATION === '1';

describe('Voice Turn Sequencing, Clean Realtime Config & Speaker Echo Guard (Unit)', () => {
  it('blocks acoustic speaker echo ("Walaikum Assalam") during active playback while allowing real user barge-in', () => {
    const assistantSaid = 'Wa Alaikum Assalam! How can I help you today?';
    expect(isLikelySpeakerEcho('Walaikum Assalam', assistantSaid, true)).toBe(true);
    expect(isLikelySpeakerEcho('Wa Alaikum Assalam', assistantSaid, true)).toBe(true);
    expect(isLikelySpeakerEcho('How can I help you', assistantSaid, true)).toBe(true);
    // Real user speech during playback MUST pass through
    expect(isLikelySpeakerEcho('WhatsApp ke messages batao', assistantSaid, true)).toBe(false);
    expect(isLikelySpeakerEcho('My car is not opening with the key', assistantSaid, true)).toBe(false);
    // After acoustic tail expires, echo guard is inactive
    expect(isLikelySpeakerEcho('Walaikum Assalam', assistantSaid, false)).toBe(false);
  });

  it('enforces strict turn sequencing, deduplication, and stale-turn rejection on barge-in', () => {
    const tracker = new VoiceTurnTracker();
    const t1 = tracker.acceptTranscript('item_1', 'turn_1');
    expect(t1).toBe('turn_1');
    expect(tracker.canSpeak('turn_1')).toBe(true);
    // Duplicate item_1 MUST be ignored
    expect(tracker.acceptTranscript('item_1', 'turn_1_dup')).toBeNull();

    // User barges in with a new turn before turn_1 finishes
    tracker.beginTurn('turn_2');
    expect(tracker.canSpeak('turn_1')).toBe(false);
    expect(tracker.isCurrentTurn('turn_1')).toBe(false);

    const t2 = tracker.acceptTranscript('item_2', 'turn_2');
    expect(t2).toBe('turn_2');
    expect(tracker.canSpeak('turn_2')).toBe(true);
  });

  it('builds clean AI-VOICE session.update without biasing prompt or forced single-language lock', () => {
    const update = buildCleanSessionUpdate({ transcriptionModel: 'gpt-live-transcribe', voice: 'alloy' });
    const session = update.session as Record<string, unknown>;
    expect(session.model).toBeUndefined();
    const input = ((session.audio as Record<string, unknown>).input as Record<string, unknown>);
    const tr = input.transcription as Record<string, unknown>;
    expect(tr).toEqual({ model: 'gpt-live-transcribe' });
    expect(tr.prompt).toBeUndefined();
    expect(tr.language).toBeUndefined();
    const vad = input.turn_detection as Record<string, unknown>;
    expect(vad.create_response).toBe(false);

    const speak = buildVerbatimSpeakCommand('Hello there', 'turn_99');
    expect((speak.response as Record<string, unknown>).conversation).toBe('none');
    expect(((speak.response as Record<string, unknown>).metadata as Record<string, unknown>).turn_id).toBe('turn_99');
  });
});

describe.skipIf(!runIntegration)('TAZKO Mandatory Authorization Safety & Regression Suite (Real PostgreSQL)', () => {
  let app: NestFastifyApplication;
  let token = '';
  let userId = '';
  let wsId = '';
  let zainabConvId = '';
  const uniq = `vauth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Auth Safety Owner',
        email: `${uniq}_owner@tazko.test`,
        password: 'StrongPassword!2026',
        workspaceName: `Auth Safety ${uniq}`,
        businessCategory: 'ONLINE_BRAND',
      },
    });
    expect(reg.statusCode).toBe(201);
    token = reg.json().token;
    userId = reg.json().user.id;
    wsId = reg.json().workspace.id;

    const zainab = await prisma.customer.create({
      data: { workspaceId: wsId, name: 'Zainab Ali', phone: '+923009998877' },
    });
    const conv = await prisma.conversation.create({
      data: {
        workspaceId: wsId,
        customerId: zainab.id,
        primaryChannel: 'WHATSAPP',
        status: 'OPEN',
        priority: 'URGENT',
        unreadCount: 1,
        lastMessageAt: new Date(),
      },
    });
    zainabConvId = conv.id;
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: conv.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        body: 'Mera order kab tak deliver hoga?',
        deliveryStatus: 'DELIVERED',
      },
    });
  }, 30000);

  afterAll(async () => {
    if (wsId) await prisma.workspace.deleteMany({ where: { id: wsId } }).catch(() => {});
    await app?.close();
  });

  it('CRITICAL SAFETY: pending WhatsApp draft + unrelated conversation + generic acknowledgments ("Haan", "Okay", "Yes", "Theek hai", "Achha") produce ZERO outbound executions and ZERO rate-list/business tool leaks', async () => {
    // 1. Create a pending WhatsApp draft for Zainab Ali
    const draftTurn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Zainab Ali ko WhatsApp pe bolo ke aapka order ready hai' },
    });
    expect(draftTurn.statusCode).toBe(201);
    const sessionId = draftTurn.json().sessionId as string;
    const draftId = draftTurn.json().actionItems[0].id as string;
    expect(draftTurn.json().actionItems[0].status).toBe('PENDING_REVIEW');

    // 2. Conduct unrelated conversation (car key, car engine oil/battery, greetings, language)
    const unrelatedTurns = [
      'Assalam-o-Alaikum',
      'Hello',
      'How are you?',
      'My car is not opening with the key',
      'I think there is a battery problem and maybe engine oil issue',
      'Roman Urdu mein likho',
    ];
    for (const u of unrelatedTurns) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/voice/turn`,
        headers: { authorization: `Bearer ${token}` },
        payload: { sessionId, utterance: u },
      });
      expect(res.statusCode).toBe(201);
      const toolNames = (res.json().toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName);
      expect(toolNames).not.toContain('get_rate_list_prices');
      expect(toolNames).not.toContain('get_daily_business_summary');
      expect(toolNames).not.toContain('execute_approved_action');
      expect(res.json().detectedIntent).not.toBe('CLARIFICATION_REQUIRED');
    }

    // 3. Say EVERY generic acknowledgment ("Haan", "Okay", "Yes", "Theek hai", "Achha") in BOTH same session & new session!
    const acknowledgments = ['Haan', 'Okay', 'Yes', 'Theek hai', 'Achha'];
    for (const ack of acknowledgments) {
      const rSame = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/voice/turn`,
        headers: { authorization: `Bearer ${token}` },
        payload: { sessionId, utterance: ack },
      });
      expect(rSame.statusCode).toBe(201);
      expect(rSame.json().detectedIntent).not.toBe('CLARIFICATION_REQUIRED');
      expect(rSame.json().toolsExecuted).toHaveLength(0);

      // Brand-new voice session (no sessionId)
      const rNew = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/voice/turn`,
        headers: { authorization: `Bearer ${token}` },
        payload: { utterance: ack },
      });
      expect(rNew.statusCode).toBe(201);
      expect(rNew.json().toolsExecuted).toHaveLength(0);
    }

    // 4. Verify ZERO outbound messages were created and draft is STILL untouched PENDING_REVIEW!
    const draftAfter = await prisma.communicationActionItem.findUnique({ where: { id: draftId } });
    expect(draftAfter?.status).toBe('PENDING_REVIEW');
    expect(draftAfter?.executedAt).toBeNull();
    const outboundCount = await prisma.message.count({
      where: { conversationId: zainabConvId, direction: 'OUTBOUND' },
    });
    expect(outboundCount).toBe(0);
  });

  it('SCOPED VISUAL APPROVAL: enforces version binding, recipient/content edit invalidation, expiry, disconnected vs SANDBOX_MODE vs CONNECTED honesty, multiple-draft isolation, and idempotent replay', async () => {
    // Create 2 pending drafts
    const d1 = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId,
        channel: 'WHATSAPP',
        recipientName: 'Zainab Ali',
        recipientAddress: '+923009998877',
        sourceConversationId: zainabConvId,
        bodyPlain: 'Original message v1',
        status: 'PENDING_REVIEW',
        version: 1,
        expiresAt: new Date(Date.now() + 3600_000),
        idempotencyKey: `test_d1_${uniq}`,
      },
    });
    const d2 = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId: d1.userId,
        channel: 'WHATSAPP',
        recipientName: 'Bilal Khan',
        recipientAddress: '+923001112222',
        bodyPlain: 'Untouched sibling draft',
        status: 'PENDING_REVIEW',
        version: 1,
        expiresAt: new Date(Date.now() + 3600_000),
        idempotencyKey: `test_d2_${uniq}`,
      },
    });

    // A. Executing without approval MUST fail 403
    const unapprovedExec = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/execute`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 1 },
    });
    expect(unapprovedExec.statusCode).toBe(403);

    // B. Approve v1, then edit body -> approval MUST be invalidated & version incremented to v2!
    const app1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 1 },
    });
    expect(app1.statusCode).toBe(201);
    expect(app1.json().action.status).toBe('APPROVED');

    const editBody = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { bodyPlain: 'Updated body v2' },
    });
    expect(editBody.statusCode).toBe(200);
    expect(editBody.json().approvalInvalidated).toBe(true);
    expect(editBody.json().action.version).toBe(2);
    expect(editBody.json().action.status).toBe('PENDING_REVIEW');

    // Stale approval attempt with expectedVersion: 1 MUST fail 403!
    const staleApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 1 },
    });
    expect(staleApprove.statusCode).toBe(403);

    // C. Approve v2, then change recipient -> approval invalidated again & version becomes v3!
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 2 },
    });
    const editRecip = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { recipientAddress: '+923009998878' },
    });
    expect(editRecip.json().approvalInvalidated).toBe(true);
    expect(editRecip.json().action.version).toBe(3);

    // D. Disconnected WhatsApp account -> approve v3 + execute MUST preserve PENDING_REVIEW (UNCONFIGURED) & insert ZERO outbound messages!
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 3 },
    });
    const discExec = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/execute`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 3 },
    });
    expect(discExec.statusCode).toBe(201);
    expect(discExec.json().ok).toBe(false);
    expect(discExec.json().deliveryMode).toBe('UNCONFIGURED');
    expect(discExec.json().action.status).toBe('PENDING_REVIEW');
    expect(await prisma.message.count({ where: { conversationId: zainabConvId, direction: 'OUTBOUND' } })).toBe(0);

    // E. SANDBOX_MODE WhatsApp -> approve v3 + execute MUST return SANDBOX_SIMULATED (NEVER SENT!)
    await prisma.channelConnection.create({
      data: {
        workspaceId: wsId,
        provider: 'WHATSAPP',
        displayName: 'WhatsApp Sandbox',
        status: 'SANDBOX_MODE',
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 3 },
    });
    const sandboxExec = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/execute`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 3 },
    });
    expect(sandboxExec.statusCode).toBe(201);
    expect(sandboxExec.json().deliveryMode).toBe('SANDBOX_SIMULATED');
    expect(sandboxExec.json().action.status).toBe('SANDBOX_SIMULATED');
    expect(sandboxExec.json().action.deliveryStatus).toBe('SANDBOX_SIMULATED');

    // F. Duplicate execute replay -> idempotentReplay: true, never duplicates!
    const dupExec = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d1.id}/execute`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 3 },
    });
    expect(dupExec.statusCode).toBe(201);
    expect(dupExec.json().idempotentReplay).toBe(true);

    // G. Sibling draft d2 MUST remain completely untouched PENDING_REVIEW!
    const sibling = await prisma.communicationActionItem.findUnique({ where: { id: d2.id } });
    expect(sibling?.status).toBe('PENDING_REVIEW');

    // H. Expired draft -> approval & execution MUST reject with 403!
    await prisma.communicationActionItem.update({
      where: { id: d2.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${d2.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 1 },
    });
    expect(expApprove.statusCode).toBe(403);
  });

  it('DIRECTIONAL ACCURACY (17C), CROSS-PLATFORM COUNTS (17F), HANDS-FREE SCOPED VOICE SENDING (17D), LEGACY BYPASS BLOCK (17E) & SESSION-RESTART PERSISTENCE (17G)', async () => {
    // Clear drafts left over from earlier test cases in this workspace so counts & single-draft assertions are clean
    await prisma.communicationActionItem.updateMany({
      where: { workspaceId: wsId, status: { in: ['PENDING_REVIEW', 'APPROVED'] } },
      data: { status: 'CANCELLED' },
    });

    // 1. Seed mixed conversation for Zainab: INCOMING + OUTGOING + INTERNAL NOTE + SAVED DRAFT
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: zainabConvId,
        provider: 'WHATSAPP',
        direction: 'OUTBOUND',
        body: 'Simulated old outgoing reply to Zainab.',
        deliveryStatus: 'SENT',
      },
    });
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: zainabConvId,
        provider: 'WHATSAPP',
        direction: 'NOTE',
        body: 'PRIVATE INTERNAL NOTE — NEVER EXPOSE AS CUSTOMER MESSAGE',
        deliveryStatus: 'DELIVERED',
      },
    });

    // 17C: Ask what message CAME FROM Zainab -> MUST return INCOMING ("Mera order kab tak deliver hoga?"), NOT outgoing or note!
    const qIn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Zainab wala message detail mein batao' },
    });
    expect(qIn.statusCode).toBe(201);
    expect(qIn.json().spokenResponse).toContain('Mera order kab tak deliver hoga');
    expect(qIn.json().spokenResponse).not.toContain('Simulated old outgoing reply');
    expect(qIn.json().spokenResponse).not.toContain('PRIVATE INTERNAL NOTE');

    // 17F: Verify platform briefing counts exclude outgoing/notes and include TELEGRAM/GMAIL/OUTLOOK status
    const qBrief = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Aaj saare platforms par kitne messages aaye hain?' },
    });
    expect(qBrief.statusCode).toBe(201);
    expect(qBrief.json().displayResponse).toContain('TELEGRAM');
    expect(qBrief.json().displayResponse).toContain('GMAIL');
    // Must count 1 incoming WhatsApp message (NOT 3 with outgoing+note!)
    expect(qBrief.json().spokenResponse).toContain('1');

    // 17D: Enable Secure Hands-Free Voice Confirmation (`VOICE_SCOPED`)
    const prefUpd = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/voice/preferences`,
      headers: { authorization: `Bearer ${token}` },
      payload: { approvalMode: 'VOICE_SCOPED', assistantStyle: 'NATURAL_FRIENDLY', aiResponseLanguage: 'ur-Latn', autoDetect: false },
    });
    expect(prefUpd.statusCode).toBe(200);
    expect(prefUpd.json().preferences.approvalMode).toBe('VOICE_SCOPED');

    // Create fresh draft for Zainab -> MUST issue an active scoped VoiceApprovalChallenge!
    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Zainab Ali ko bolo ke aapka saaman aaj shaam tak pohanch jayega' },
    });
    expect(draftRes.statusCode).toBe(201);
    const hfSessionId = draftRes.json().sessionId as string;
    const hfDraftId = draftRes.json().actionItems[0].id as string;
    expect(draftRes.json().activeChallenge).toBeTruthy();
    expect(draftRes.json().activeChallenge.actionId).toBe(hfDraftId);
    // Spoken response must be natural — ZERO technical jargon!
    expect(draftRes.json().spokenResponse).not.toMatch(/Action Queue|SANDBOX_MODE|\(v1\)/i);

    // CRITICAL: Bare "Haan" STILL MUST NOT execute even when VOICE_SCOPED challenge is active!
    const bareHaan = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: hfSessionId, utterance: 'Haan' },
    });
    expect(bareHaan.statusCode).toBe(201);
    expect((bareHaan.json().toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName)).not.toContain(
      'execute_scoped_voice_approval',
    );
    expect((await prisma.communicationActionItem.findUnique({ where: { id: hfDraftId } }))?.status).toBe('PENDING_REVIEW');

    // Because bare "Haan" was general chat, it invalidated the prior challenge!
    // Re-issue challenge cleanly by asking to send the draft, then confirm with EXPLICIT SCOPED phrase!
    const askSend = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: hfSessionId, utterance: 'Wohi message send karo' },
    });
    expect(askSend.statusCode).toBe(201);
    expect(askSend.json().activeChallenge?.actionId).toBe(hfDraftId);

    // Explicit scoped voice confirmation ("Haan, Zainab wala message bhej do") -> EXECUTES ONLY THAT DRAFT!
    const scopedConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: hfSessionId, utterance: 'Haan, Zainab wala message bhej do' },
    });
    expect(scopedConfirm.statusCode).toBe(201);
    expect((scopedConfirm.json().toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName)).toContain(
      'execute_scoped_voice_approval',
    );
    // Honest sandbox reporting in natural Roman Urdu (NOT claiming real WhatsApp sent!)
    expect(scopedConfirm.json().spokenResponse.toLowerCase()).toContain('test mode');
    expect((await prisma.communicationActionItem.findUnique({ where: { id: hfDraftId } }))?.status).toBe('SANDBOX_SIMULATED');

    // 17G: Draft edit + actual session close & reopen persistence check
    const draft2 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: hfSessionId, utterance: 'Zainab Ali ko bolo ke kal subah delivery hogi' },
    });
    const draft2Id = draft2.json().actionItems[0].id as string;
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: hfSessionId, utterance: 'Isko thora professional kar do' },
    });
    // End the voice session explicitly (invalidates active challenge, preserves draft v2!)
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/sessions/${hfSessionId}/end`,
      headers: { authorization: `Bearer ${token}` },
      payload: { durationSec: 45 },
    });
    // Open brand-new session and retrieve pending drafts -> exact same draft2Id & v2 recovered!
    const reopened = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Mere pending drafts batao' },
    });
    expect(reopened.statusCode).toBe(201);
    const recovered = (reopened.json().actionItems as Array<{ id: string; version: number }>).find((a) => a.id === draft2Id);
    expect(recovered).toBeTruthy();
    expect(recovered?.version).toBeGreaterThanOrEqual(2);

    // 17E: Legacy VoiceProposedAction messaging bypass MUST be rejected with 403!
    const legacyAct = await prisma.voiceProposedAction.create({
      data: {
        workspaceId: wsId,
        userId,
        toolName: 'prepare_whatsapp_message',
        title: 'Legacy WhatsApp send',
        summary: 'Attempt bypass',
        payloadJson: { customerId: 'x', channel: 'WHATSAPP', message: 'bypass' },
        status: 'PENDING_CONFIRMATION',
      },
    });
    const legacyBypass = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/actions/${legacyAct.id}/confirm`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(legacyBypass.statusCode).toBe(403);
  });

  it('POST-EXECUTION STATE SYNC & COMMUNICATION HISTORY REGRESSION (Scenarios A–F: Bilal exact repro, Session Restart, Visual Approve, Failed Honesty, Isolation & Telegram Briefing)', async () => {
    // Ensure TELEGRAM is configured in SANDBOX_MODE alongside WHATSAPP so platform briefing explicitly tests Telegram coverage
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: wsId, provider: 'TELEGRAM' } },
      update: { status: 'SANDBOX_MODE', sandboxMode: true },
      create: {
        workspaceId: wsId,
        provider: 'TELEGRAM',
        displayName: 'Telegram Bot (Test Mode)',
        status: 'SANDBOX_MODE',
        sandboxMode: true,
      },
    });

    // Seed Scenario A contact: Bilal Khan (WHATSAPP, incoming message only, 0 OUTBOUND rows!)
    const bilal = await prisma.customer.create({
      data: { workspaceId: wsId, name: 'Bilal Khan', phone: '+923001112233' },
    });
    const bilalConv = await prisma.conversation.create({
      data: {
        workspaceId: wsId,
        customerId: bilal.id,
        primaryChannel: 'WHATSAPP',
        status: 'OPEN',
        unreadCount: 1,
        lastMessagePreview: 'Bhai mera samaan kab tak aayega?',
        lastMessageAt: new Date(Date.now() - 30_000),
      },
    });
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: bilalConv.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        body: 'Bhai mera samaan kab tak aayega?',
        deliveryStatus: 'DELIVERED',
        createdAt: new Date(Date.now() - 30_000),
      },
    });

    // Ensure Zainab has an untouched pending draft for Scenario E isolation check
    const zainabUntouchedDraft = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId,
        channel: 'WHATSAPP',
        recipientName: 'Zainab Ali',
        recipientAddress: '+923009998877',
        sourceConversationId: zainabConvId,
        bodyPlain: 'Zainab untouched pending draft body',
        status: 'PENDING_REVIEW',
        version: 1,
        idempotencyKey: `zainab-untouched-${Date.now()}`,
      },
    });

    // SCENARIO A: Exact Owner Live Microphone Sequence
    const turn1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Bilal ko bolo samaan shaam tak pohanch jayega.' },
    });
    expect(turn1.statusCode).toBe(201);
    const bilalSessionId = turn1.json().sessionId as string;
    const bilalActionId = turn1.json().actionItems[0].id as string;
    expect(turn1.json().activeChallenge?.actionId).toBe(bilalActionId);

    const turn2 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: bilalSessionId, utterance: 'Haan Bilal wala message bhej do.' },
    });
    expect(turn2.statusCode).toBe(201);
    expect((turn2.json().toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName)).toContain(
      'execute_scoped_voice_approval',
    );
    expect(turn2.json().spokenResponse.toLowerCase()).toContain('test mode');
    // Sandbox execution MUST NOT insert a fake external SENT Message row!
    expect(await prisma.message.count({ where: { conversationId: bilalConv.id, direction: 'OUTBOUND' } })).toBe(0);
    // Conversation unreadCount MUST be synced to 0 atomically!
    expect((await prisma.conversation.findUnique({ where: { id: bilalConv.id } }))?.unreadCount).toBe(0);

    // IMMEDIATE follow-up: "Bilal ko kya message kiya hai?"
    const turn3 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: bilalSessionId, utterance: 'Bilal ko kya message kiya hai?' },
    });
    expect(turn3.statusCode).toBe(201);
    const t3 = turn3.json();
    expect(t3.spokenResponse.toLowerCase()).toContain('samaan shaam tak pohanch jayega');
    expect(t3.spokenResponse.toLowerCase()).toContain('test mode');
    expect(t3.spokenResponse.toLowerCase()).not.toContain('koi message nahi bheja');
    expect(t3.spokenResponse.toLowerCase()).not.toContain('koi reply send nahi');
    // Visual card MUST reflect SANDBOX SIMULATED (NEVER "No outgoing reply")!
    expect(t3.visualCards[0]?.priority).toBe('SANDBOX SIMULATED');
    expect(String(t3.visualCards[0]?.bodyPreview ?? '').toLowerCase()).toContain('samaan shaam tak');
    // Must NOT repeatedly suggest "Bilal ko reply tayar karo" after sandbox reply is completed!
    expect(t3.nextActionSuggestions).toHaveLength(0);

    // "Aaj kon kon se messages process hue?" -> retrieves durable execution history!
    const processedTodayRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: bilalSessionId, utterance: 'Aaj kon kon se messages process hue?' },
    });
    expect(processedTodayRes.statusCode).toBe(201);
    expect(processedTodayRes.json().spokenResponse.toLowerCase()).toContain('bilal');

    // Unified Inbox conversation detail MUST include durable executionHistory for Bilal!
    const inboxDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/conversations/${bilalConv.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(inboxDetail.statusCode).toBe(200);
    const execHist = inboxDetail.json().executionHistory as Array<{ actionId: string; executionMode: string; externallyDelivered: boolean }>;
    const bilalExecRec = execHist.find((e) => e.actionId === bilalActionId);
    expect(bilalExecRec).toBeTruthy();
    expect(bilalExecRec?.executionMode).toBe('SANDBOX_SIMULATED');
    expect(bilalExecRec?.externallyDelivered).toBe(false);

    // SCENARIO B: Close session, reopen brand-new session -> same durable Bilal execution still retrieved!
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/sessions/${bilalSessionId}/end`,
      headers: { authorization: `Bearer ${token}` },
      payload: { durationSec: 30 },
    });
    const reopenedCheck = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Bilal ko kya message kiya hai?' },
    });
    expect(reopenedCheck.statusCode).toBe(201);
    expect(reopenedCheck.json().spokenResponse.toLowerCase()).toContain('samaan shaam tak pohanch jayega');
    expect(reopenedCheck.json().visualCards[0]?.priority).toBe('SANDBOX SIMULATED');

    // SCENARIO C: Visual Approve & Send on TELEGRAM -> identical execution-history retrieval!
    const usman = await prisma.customer.create({
      data: { workspaceId: wsId, name: 'Usman Malik', phone: '+923004445566' },
    });
    const usmanConv = await prisma.conversation.create({
      data: {
        workspaceId: wsId,
        customerId: usman.id,
        primaryChannel: 'TELEGRAM',
        status: 'OPEN',
        unreadCount: 1,
        lastMessagePreview: 'Quotation bhej dein please',
        lastMessageAt: new Date(Date.now() - 20_000),
      },
    });
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: usmanConv.id,
        provider: 'TELEGRAM',
        direction: 'INBOUND',
        body: 'Quotation bhej dein please',
        deliveryStatus: 'DELIVERED',
        createdAt: new Date(Date.now() - 20_000),
      },
    });
    const usmanDraft = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId,
        channel: 'TELEGRAM',
        recipientName: 'Usman Malik',
        recipientAddress: '+923004445566',
        sourceConversationId: usmanConv.id,
        bodyPlain: 'Usman bhai quotation kal subah bhej raha hoon.',
        status: 'PENDING_REVIEW',
        version: 1,
        idempotencyKey: `usman-draft-${Date.now()}`,
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${usmanDraft.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 1 },
    });
    const usmanExec = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/communication/actions/${usmanDraft.id}/execute`,
      headers: { authorization: `Bearer ${token}` },
      payload: { expectedVersion: 1 },
    });
    expect(usmanExec.statusCode).toBe(201);
    expect(usmanExec.json().deliveryMode).toBe('SANDBOX_SIMULATED');

    const usmanQuery = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Usman ko kya message kiya hai?' },
    });
    expect(usmanQuery.statusCode).toBe(201);
    expect(usmanQuery.json().spokenResponse.toLowerCase()).toContain('quotation kal subah');
    expect(usmanQuery.json().visualCards[0]?.priority).toBe('SANDBOX SIMULATED');
    expect(usmanQuery.json().nextActionSuggestions).toHaveLength(0);

    // SCENARIO D: Failed execution honesty (NEVER reported as sent!)
    const hamza = await prisma.customer.create({
      data: { workspaceId: wsId, name: 'Hamza Tariq', phone: '+923007778899' },
    });
    const hamzaConv = await prisma.conversation.create({
      data: {
        workspaceId: wsId,
        customerId: hamza.id,
        primaryChannel: 'WHATSAPP',
        status: 'OPEN',
        unreadCount: 1,
        lastMessagePreview: 'Invoice milegi?',
        lastMessageAt: new Date(Date.now() - 10_000),
      },
    });
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: hamzaConv.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        body: 'Invoice milegi?',
        deliveryStatus: 'DELIVERED',
        createdAt: new Date(Date.now() - 10_000),
      },
    });
    await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId,
        channel: 'WHATSAPP',
        recipientName: 'Hamza Tariq',
        recipientAddress: '+923007778899',
        sourceConversationId: hamzaConv.id,
        bodyPlain: 'Invoice bhej raha hoon.',
        status: 'FAILED',
        deliveryStatus: 'FAILED',
        errorMessage: 'Meta access token expired',
        version: 1,
        idempotencyKey: `hamza-failed-${Date.now()}`,
      },
    });
    const hamzaQuery = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Hamza ko kya message kiya hai?' },
    });
    expect(hamzaQuery.statusCode).toBe(201);
    expect(hamzaQuery.json().spokenResponse.toLowerCase()).toContain('fail');
    expect(hamzaQuery.json().visualCards[0]?.priority).toBe('FAILED');

    // SCENARIO E: Multi-contact isolation — Zainab's pending draft MUST remain untouched PENDING_REVIEW!
    const zStillPending = await prisma.communicationActionItem.findUnique({ where: { id: zainabUntouchedDraft.id } });
    expect(zStillPending?.status).toBe('PENDING_REVIEW');

    // SCENARIO F: Platform briefing includes TELEGRAM + natural spoken text (no "today / ... last 7d" shorthand) + no redundant channel badges!
    const briefRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Aaj saare platforms par kitne messages aaye hain?' },
    });
    expect(briefRes.statusCode).toBe(201);
    const br = briefRes.json();
    expect(br.displayResponse).toContain('TELEGRAM');
    expect(br.displayResponse).toContain('WHATSAPP');
    expect(br.spokenResponse).not.toMatch(/\d+\s+today\s*\/\s*\d+\s+last\s+7d/i);
    for (const card of br.visualCards as Array<{ channel?: string; accountLabel?: string }>) {
      if (card.accountLabel && card.channel) {
        expect(card.accountLabel.toUpperCase()).not.toBe(card.channel.toUpperCase());
      }
    }
  });
});
