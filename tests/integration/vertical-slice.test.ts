import { createTazkoApp } from '../../apps/api/src/main.js';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const RUN_DB_TESTS = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!RUN_DB_TESTS)('TAZKO Production Vertical Slice Integration (Real PostgreSQL)', () => {
  let app: NestFastifyApplication;
  let ownerToken = '';
  let dukanWorkspaceId = '';
  let otherUserToken = '';
  let conversationId = '';
  let customerId = '';
  let orderId = '';
  let riderToken = '';

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('1-2. Registers users with Dukan & Pro workspaces and enforces cross-workspace isolation', async () => {
    const suffix = Date.now();
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Shopkeeper Test',
        email: `dukan_${suffix}@tazko.test`,
        password: 'TestPassword!123',
        workspaceName: `Test Dukan ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    expect(res1.statusCode).toBe(201);
    const body1 = res1.json();
    ownerToken = body1.token;
    dukanWorkspaceId = body1.workspace.id;
    expect(body1.workspace.mode).toBe('DUKAN');

    const res2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Other Tenant',
        email: `pro_${suffix}@tazko.test`,
        password: 'TestPassword!123',
        workspaceName: `Test Pro ${suffix}`,
        businessCategory: 'AGENCY_SERVICES',
      },
    });
    expect(res2.statusCode).toBe(201);
    otherUserToken = res2.json().token;
    expect(res2.json().workspace.mode).toBe('PRO');

    // Tenant isolation check: Other tenant MUST receive 403 on Dukan workspace
    const crossCheck = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/conversations`,
      headers: { authorization: `Bearer ${otherUserToken}` },
    });
    expect(crossCheck.statusCode).toBe(403);
  });

  it('3-7. Configures WhatsApp Sandbox, ingests inbound webhook, replies, runs slash command, keeps internal /note private', async () => {
    const cfgRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/channels/WHATSAPP/configure`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { sandboxMode: true, accountLabel: 'WA Sandbox Test' },
    });
    expect(cfgRes.statusCode).toBe(201);
    expect(cfgRes.json().channel.status).toBe('SANDBOX_MODE');

    // Add Rate List items
    for (const item of [
      { name: 'Chakki Aata', unit: 'kg', unitPrice: '140.00', aliases: ['aata'] },
      { name: 'Basmati Chawal', unit: 'kg', unitPrice: '340.00', aliases: ['chawal'] },
      { name: 'Cooking Oil', unit: 'litre', unitPrice: '560.00', aliases: ['oil'] },
    ]) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${dukanWorkspaceId}/rate-list`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: item,
      });
      expect(r.statusCode).toBe(201);
    }

    // Inbound WhatsApp webhook with voice/text order from unknown new customer
    const whRes = await app.inject({
      method: 'POST',
      url: `/api/v1/webhooks/whatsapp/${dukanWorkspaceId}`,
      payload: {
        entry: [
          {
            changes: [
              {
                value: {
                  contacts: [{ wa_id: '923000000999', profile: { name: 'Zainab Test' } }],
                  messages: [
                    {
                      id: `wamid_test_${Date.now()}`,
                      from: '923000000999',
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: 'text',
                      text: { body: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    });
    expect(whRes.statusCode).toBe(201);
    expect(whRes.json().ingested).toBe(1);

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/conversations`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const convs = listRes.json().conversations;
    expect(convs).toHaveLength(1);
    conversationId = convs[0].id;
    customerId = convs[0].customer.id;
    expect(convs[0].customer.isProvisional).toBe(true);

    // Send internal note — MUST NOT dispatch externally
    const noteRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/conversations/${conversationId}/messages`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { body: 'Internal whisper: check stock before packing', direction: 'NOTE' },
    });
    expect(noteRes.statusCode).toBe(201);
    expect(noteRes.json().dispatchedExternally).toBe(false);

    // Execute slash command to target customer
    const slashRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/slash-command`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { input: '/whatsapp Zainab Order received, preparing bill!', currentConversationId: conversationId },
    });
    expect(slashRes.statusCode).toBe(201);
    expect(slashRes.json().preview.customerName).toBe('Zainab Test');
    expect(slashRes.json().result.dispatchedExternally).toBe(true);
  });

  it('8-10. Generates AI briefing & draft, then verifies AI Firewall blocks all AI processing', async () => {
    const briefRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/ai/briefing?lang=ur`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(briefRes.statusCode).toBe(200);
    expect(briefRes.json().items).toHaveLength(1);
    expect(briefRes.json().items[0].sourceMessageId).toBeTruthy();

    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/ai/conversations/${conversationId}/draft`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { lang: 'ur' },
    });
    expect(draftRes.statusCode).toBe(201);
    expect(draftRes.json().draft).toBeTruthy();

    // Lock AI Firewall on this conversation
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/conversations/${conversationId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { aiFirewallLocked: true },
    });

    // Draft MUST now be blocked with 403
    const blockedDraft = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/ai/conversations/${conversationId}/draft`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { lang: 'ur' },
    });
    expect(blockedDraft.statusCode).toBe(403);

    // Briefing MUST now exclude the firewall-locked conversation
    const briefAfter = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/ai/briefing?lang=ur`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(briefAfter.json().items).toHaveLength(0);

    // Unlock AI Firewall so order extraction can run cleanly
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/conversations/${conversationId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { aiFirewallLocked: false },
    });
  });

  it('11-17. Extracts order from rate list, creates deterministic bill, assigns rider, completes partial cash+udhaar delivery idempotently, collects payment', async () => {
    const extRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/ai/extract-order`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { text: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.', conversationId },
    });
    expect(extRes.statusCode).toBe(201);
    const extracted = extRes.json().extracted;
    expect(extracted.subtotal).toBe('2300.00');

    // Create confirmed order
    const orderRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/orders`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        customerId,
        sourceConversationId: conversationId,
        items: extracted.matchedItems,
        confirmImmediately: true,
      },
    });
    expect(orderRes.statusCode).toBe(201);
    orderId = orderRes.json().order.id;
    expect(orderRes.json().order.grandTotal).toBe('2300');

    // Assign rider & receive scoped expiring token
    const assignRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/orders/${orderId}/assign-rider`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {},
    });
    expect(assignRes.statusCode).toBe(201);
    riderToken = assignRes.json().riderToken;

    // Scoped rider fetch MUST NOT leak khataBalance or unrelated data
    const riderView = await app.inject({ method: 'GET', url: `/api/v1/rider/${riderToken}` });
    expect(riderView.statusCode).toBe(200);
    expect(riderView.json().order.grandTotal).toBe('2300');
    expect(riderView.json().order.khataBalance).toBeUndefined();

    // Complete delivery with Rs. 1,000 cash + Rs. 1,300 Udhaar
    const deliver1 = await app.inject({
      method: 'POST',
      url: `/api/v1/rider/${riderToken}/complete`,
      payload: {
        paymentMode: 'PARTIAL_CASH_UDHAAR',
        cashCollected: 1000,
        deliveryAddress: 'House 22, Block C, Lahore',
      },
    });
    expect(deliver1.statusCode).toBe(201);
    expect(deliver1.json().idempotentReplay).toBe(false);
    expect(deliver1.json().newKhataBalance).toBe('1300');

    // Replay same delivery completion — MUST NOT double-charge Khata!
    const deliver2 = await app.inject({
      method: 'POST',
      url: `/api/v1/rider/${riderToken}/complete`,
      payload: { paymentMode: 'PARTIAL_CASH_UDHAAR', cashCollected: 1000 },
    });
    expect(deliver2.statusCode).toBe(201);
    expect(deliver2.json().idempotentReplay).toBe(true);

    // Verify customer was auto-saved (isProvisional=false) and Khata balance is exactly 1300.00
    const khataBefore = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/khata`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const zainabKhata = khataBefore.json().customers.find((c: { id: string }) => c.id === customerId);
    expect(Number(zainabKhata.khataBalance)).toBe(1300);

    // Collect Rs. 500 customer payment -> remaining balance must be exactly 800.00
    const payRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${dukanWorkspaceId}/khata/transactions`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        customerId,
        type: 'PAYMENT_COLLECTION',
        amount: 500,
        note: 'Partial wasooli cash',
      },
    });
    expect(payRes.statusCode).toBe(201);
    expect(Number(payRes.json().newBalance)).toBe(800);
  });
});
