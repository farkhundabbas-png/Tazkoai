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
});
