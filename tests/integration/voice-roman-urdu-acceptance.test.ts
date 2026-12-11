import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { createTazkoApp } from '../../apps/api/src/main.js';
import { deterministicTransliterateToRomanUrdu, hasNonLatinIndicOrUrduScript } from '../../apps/api/src/modules/voice/transcript-normalizer.service.js';

const runIntegration = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!runIntegration)('TAZKO Mandatory Roman Urdu Voice Acceptance Suite (Scenarios A–L, Real PostgreSQL)', () => {
  let app: NestFastifyApplication;
  let token = '';
  let otherToken = '';
  let wsId = '';
  let otherWsId = '';
  let zainabConvId = '';
  let zainabCustomerId = '';

  const uniq = `vru-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Farkhund Voice Owner',
        email: `${uniq}_owner@tazko.test`,
        password: 'StrongPassword!2026',
        workspaceName: `Voice QA ${uniq}`,
        businessCategory: 'ONLINE_BRAND',
      },
    });
    expect(reg.statusCode).toBe(201);
    token = reg.json().token;
    wsId = reg.json().workspace.id;

    // Second tenant for Scenario L isolation check
    const regOther = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Other Tenant',
        email: `${uniq}_other@tazko.test`,
        password: 'StrongPassword!2026',
        workspaceName: `Other Tenant ${uniq}`,
        businessCategory: 'ONLINE_BRAND',
      },
    });
    otherToken = regOther.json().token;
    otherWsId = regOther.json().workspace.id;

    // Seed Zainab Ali WhatsApp message (NOT connected live WhatsApp -> honest disconnected behavior on send!)
    const zainab = await prisma.customer.create({
      data: {
        workspaceId: wsId,
        name: 'Zainab Ali',
        phone: '+923001112233',
      },
    });
    zainabCustomerId = zainab.id;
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
        body: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.',
        deliveryStatus: 'DELIVERED',
      },
    });
  }, 30000);

  afterAll(async () => {
    if (wsId) await prisma.workspace.deleteMany({ where: { id: wsId } }).catch(() => {});
    if (otherWsId) await prisma.workspace.deleteMany({ where: { id: otherWsId } }).catch(() => {});
    await app?.close();
  });

  it('Scenario A: normalizes Devanagari Hindi & Urdu Perso-Arabic raw transcripts cleanly to Roman Urdu with ZERO Hindi/Urdu leakage', () => {
    const samples = [
      'मुझे व्हाट्सएप के लिए मैसेज बताओ।',
      'زینب علی کو بولوں کہ آپ کا جو سامان ہے وہ شام تک آپ کے گھر پہنچ جائے گا۔',
      'उसको रिप्लाई करो',
      'اس کے علاوہ کتنے میسجز آئے ہیں سارے پلیٹ فارمز سے؟',
    ];
    for (const s of samples) {
      const out = deterministicTransliterateToRomanUrdu(s);
      expect(out.length).toBeGreaterThan(5);
      expect(hasNonLatinIndicOrUrduScript(out)).toBe(false);
    }
    expect(deterministicTransliterateToRomanUrdu('मुझे व्हाट्सएप के लिए मैसेज बताओ।')).toContain('WhatsApp');
    expect(deterministicTransliterateToRomanUrdu('उसको रिप्लाई करो').toLowerCase()).toContain('usko reply karo');
    expect(deterministicTransliterateToRomanUrdu('زینب علی کو بولوں کہ آپ کا جو سامان ہے وہ شام تک آپ کے گھر پہنچ جائے گا۔')).toContain('Zainab Ali');
  });

  it('Scenario B & I: general conversation, greetings, capabilities, low-confidence noise ("The heat"), and language preference persistence execute ZERO business summary tools', async () => {
    const zeroBusinessPrompts = [
      { text: 'Assalam-o-Alaikum', expectedIntent: 'GREETING' },
      { text: 'Tum kya kaam kar sakte ho?', expectedIntent: 'ASSISTANT_CAPABILITIES' },
      { text: 'Roman Urdu mein baat karo', expectedIntent: 'LANGUAGE_PREFERENCE' },
      { text: 'Tum meri baat Hindi mein kyun likh rahe ho?', expectedIntent: 'WHY_HINDI_DIAGNOSTIC' },
      { text: 'Thank you', expectedIntent: 'GENERAL_CONVERSATION' },
      { text: 'Acha theek hai', expectedIntent: 'GENERAL_CONVERSATION' },
      { text: 'The heat', expectedIntent: 'CLARIFICATION_REQUIRED' },
    ];

    for (const item of zeroBusinessPrompts) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/voice/turn`,
        headers: { authorization: `Bearer ${token}` },
        payload: { utterance: item.text },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.detectedIntent).toBe(item.expectedIntent);
      const toolNames = (body.toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName);
      expect(toolNames).not.toContain('get_daily_business_summary');
      expect(toolNames).not.toContain('get_pending_orders');
      expect(toolNames).not.toContain('get_outstanding_credit_balances');
      expect(hasNonLatinIndicOrUrduScript(body.replyText)).toBe(false);
    }

    // Verify language preference actually persisted in PostgreSQL!
    const prefRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/voice/preferences`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(prefRes.statusCode).toBe(200);
    expect(prefRes.json().preferences.transcriptScript).toBe('ROMAN_URDU');
    expect(prefRes.json().preferences.aiResponseLanguage).toBe('ur-Latn');
  });

  it('Scenarios C, D, E, F, G, H, J, K & L: reproduces exact owner flow (Devanagari WhatsApp query -> "Usko reply karo" resolves Zainab Ali -> persistent draft survives unrelated turns & NEW session -> confirmation NEVER calls get_pending_orders & honestly reports WhatsApp disconnected -> email availability honest -> ambiguous confirmation blocked -> draft edit invalidates approval -> cross-tenant blocked)', async () => {
    // Turn 1 (Devanagari raw ASR!): "मुझे व्हाट्सएप के लिए मैसेज बताओ।"
    const t1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'मुझे व्हाट्सएप के लिए मैसेज बताओ।', turnId: 'rt_item_1' },
    });
    expect(t1.statusCode).toBe(201);
    const sessionId = t1.json().sessionId as string;
    expect(hasNonLatinIndicOrUrduScript(t1.json().normalizedTranscript)).toBe(false);
    expect(t1.json().normalizedTranscript).toContain('WhatsApp');
    expect(t1.json().replyText).toContain('Zainab Ali');
    expect(t1.json().detectedIntent).toBe('CHANNEL_BRIEFING');

    // Duplicate final event protection (same turnId MUST be ignored without duplicate execution!)
    const dup = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId, utterance: 'मुझे व्हाट्सएप के लिए मैसेज बताओ।', turnId: 'rt_item_1' },
    });
    expect(dup.json().duplicateIgnored).toBe(true);

    // Scenario C — Turn 2 (Devanagari): "उसको रिप्लाई करो" -> MUST resolve Zainab Ali from session memory!
    const t2 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId, utterance: 'उसको रिप्लाई करो' },
    });
    expect(t2.statusCode).toBe(201);
    expect(t2.json().detectedIntent).toBe('DRAFT_REPLY');
    expect(t2.json().actionItems.length).toBe(1);
    expect(t2.json().actionItems[0].recipientName).toBe('Zainab Ali');
    expect(t2.json().actionItems[0].sourceConversationId).toBe(zainabConvId);

    // Cancel first generic draft so Scenario D tests exact dictated message cleanly
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId, utterance: 'Draft cancel kar do' },
    });

    // Scenario D — Turn 3 (Urdu script raw ASR!): "زینب علی کو بولوں کہ آپ کا جو سامان ہے وہ شام تک آپ کے گھر پہنچ جائے گا۔"
    const t3 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        sessionId,
        utterance: 'زینب علی کو بولوں کہ آپ کا جو سامان ہے وہ شام تک آپ کے گھر پہنچ جائے گا۔',
      },
    });
    expect(t3.statusCode).toBe(201);
    expect(hasNonLatinIndicOrUrduScript(t3.json().normalizedTranscript)).toBe(false);
    expect(t3.json().detectedIntent).toBe('DRAFT_REPLY');
    expect(t3.json().actionItems).toHaveLength(1);
    const zainabDraft = t3.json().actionItems[0];
    expect(zainabDraft.recipientName).toBe('Zainab Ali');
    expect(zainabDraft.channel).toBe('WHATSAPP');
    expect(zainabDraft.status).toBe('PENDING_REVIEW');
    expect(zainabDraft.bodyPlain.toLowerCase()).toContain('saaman');

    // Scenario E — Ask unrelated language & greeting turns, then start a BRAND NEW session (omit sessionId!) & ask "Maine kya message draft kiya tha?"
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId, utterance: 'Roman Urdu mein baat karo' },
    });
    const newSessionRecover = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Maine kya message draft kiya tha?' },
    });
    expect(newSessionRecover.statusCode).toBe(201);
    expect(newSessionRecover.json().detectedIntent).toBe('DRAFT_LISTING');
    expect(newSessionRecover.json().actionItems.some((a: { id: string }) => a.id === zainabDraft.id)).toBe(true);
    expect(newSessionRecover.json().replyText).toContain('Zainab Ali');

    // Scenario F — Explicit Send Request ("Wohi message send karo") -> MUST NOT auto-send from voice,
    // MUST NOT call get_pending_orders, MUST route to visual approval & honestly note WhatsApp disconnected while preserving draft!
    const tConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: newSessionRecover.json().sessionId, utterance: 'Wohi message send karo' },
    });
    expect(tConfirm.statusCode).toBe(201);
    expect(tConfirm.json().detectedIntent).toBe('VISUAL_APPROVAL_REQUIRED');
    const confirmTools = (tConfirm.json().toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName);
    expect(confirmTools).not.toContain('get_pending_orders');
    expect(confirmTools).not.toContain('execute_approved_action');
    expect(confirmTools).toContain('request_visual_approval');
    expect(tConfirm.json().replyText.toLowerCase()).toContain('approve & send');
    expect(tConfirm.json().replyText.toLowerCase()).toContain('connected nahi hai');

    // Verify draft was PRESERVED in DB (NEVER auto-sent from voice!)
    const preserved = await prisma.communicationActionItem.findUnique({ where: { id: zainabDraft.id } });
    expect(preserved?.status).toBe('PENDING_REVIEW');

    // Scenario G — Overall Platform Briefing ("اس کے علاوہ کتنے میسجز آئے ہیں سارے پلیٹ فارمز سے؟")
    const tOverall = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'اس کے علاوہ کتنے میسجز آئے ہیں سارے پلیٹ فارمز سے؟' },
    });
    expect(tOverall.statusCode).toBe(201);
    expect(hasNonLatinIndicOrUrduScript(tOverall.json().normalizedTranscript)).toBe(false);
    expect(tOverall.json().detectedIntent).toBe('RECEIVED_MESSAGE_COUNT');
    expect(tOverall.json().toolsExecuted[0].toolName).toBe('get_overall_briefing');
    expect(tOverall.json().replyText).toContain('WHATSAPP');
    expect(tOverall.json().replyText).toContain('GMAIL');

    // Scenario H — Email Availability when NO email account is connected -> MUST say not connected, NEVER "no emails received"!
    const tEmail = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Koi email aayi hai mere paas?' },
    });
    expect(tEmail.statusCode).toBe(201);
    expect(tEmail.json().detectedIntent).toBe('EMAIL_AVAILABILITY');
    expect(tEmail.json().replyText.toLowerCase()).toContain('connected nahi hai');

    // Scenario J — Ambiguous Confirmation with 2 pending drafts -> MUST ask clarification instead of picking arbitrarily!
    const secondDraftTurn = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Email Ahmed and tell him the quotation is ready' },
    });
    expect(secondDraftTurn.statusCode).toBe(201);
    const emailDraftId = secondDraftTurn.json().actionItems[0].id as string;

    const ambigConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { utterance: 'Send kar do' },
    });
    expect(ambigConfirm.statusCode).toBe(201);
    expect(ambigConfirm.json().replyText).toContain('2 pending drafts');
    const ambigTools = (ambigConfirm.json().toolsExecuted as Array<{ toolName: string }>).map((t) => t.toolName);
    expect(ambigTools).not.toContain('execute_approved_action');

    // Scenario K — Draft Editing invalidates prior approval & increments version!
    await prisma.communicationActionItem.update({
      where: { id: emailDraftId },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    const tEdit = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/voice/turn`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: secondDraftTurn.json().sessionId, utterance: 'Isko short aur formal karo' },
    });
    expect(tEdit.statusCode).toBe(201);
    expect(tEdit.json().detectedIntent).toBe('DRAFT_EDITING');
    const edited = await prisma.communicationActionItem.findUnique({ where: { id: emailDraftId } });
    expect(edited?.status).toBe('PENDING_REVIEW');
    expect(edited?.version).toBeGreaterThanOrEqual(2);
    expect(edited?.approvalInvalidatedAt).not.toBeNull();

    // Scenario L — Security & Traceability Diagnostics: Tenant B CANNOT access Tenant A diagnostics or voice turns!
    const diagOwn = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/voice/diagnostics`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(diagOwn.statusCode).toBe(200);
    expect(diagOwn.json().diagnostics.length).toBeGreaterThan(5);

    const crossTenantDiag = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/voice/diagnostics`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(crossTenantDiag.statusCode).toBe(403);
  });
});
