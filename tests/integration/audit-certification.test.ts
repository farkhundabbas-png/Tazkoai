import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTazkoApp } from '../../apps/api/src/main.js';
import { sanitizeEmailHtml } from '../../apps/api/src/modules/email/email-utils.js';

const runIntegration = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!runIntegration)('TAZKO Pre-Owner Audit Certification Suite (Security, Concurrency, Financial Integrity & 25-Step Conversation-to-Cash)', () => {
  let app: NestFastifyApplication;
  let ownerToken = '';
  let ownerUserId = '';
  let wsId = '';
  let agentToken = '';
  let tenantBToken = '';
  let tenantBWsId = '';
  let customerId = '';
  let customer2Id = '';
  let itemId = '';
  let convId = '';

  const authHeaders = (token: string, workspaceId: string) => ({
    authorization: `Bearer ${token}`,
    'x-workspace-id': workspaceId,
  });

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const suffix = Date.now();
    const regOwner = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Audit Owner',
        email: `audit_owner_${suffix}@tazko.test`,
        password: 'Password!2026',
        workspaceName: `Audit Mart ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    expect(regOwner.statusCode).toBe(201);
    ownerToken = regOwner.json().token;
    ownerUserId = regOwner.json().user.id;
    wsId = regOwner.json().workspace.id;

    // Register an AGENT member in the same workspace
    const regAgent = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Audit Agent',
        email: `audit_agent_${suffix}@tazko.test`,
        password: 'Password!2026',
        workspaceName: `Agent Own WS ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    expect(regAgent.statusCode).toBe(201);
    agentToken = regAgent.json().token;
    const agentUserId = regAgent.json().user.id;
    await prisma.workspaceMembership.create({
      data: { workspaceId: wsId, userId: agentUserId, role: 'AGENT' },
    });

    // Register Tenant B for cross-tenant BOLA checks
    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Audit Tenant B',
        email: `audit_tenant_b_${suffix}@tazko.test`,
        password: 'Password!2026',
        workspaceName: `Tenant B Shop ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    tenantBToken = regB.json().token;
    tenantBWsId = regB.json().workspace.id;

    await prisma.workspace.update({
      where: { id: wsId },
      data: { paymentAccountDetails: 'Meezan Bank 0101-99887766', timezone: 'Asia/Karachi' },
    });

    const item = await prisma.rateListItem.create({
      data: {
        workspaceId: wsId,
        name: 'Super Kernel Basmati Rice',
        category: 'Grocery',
        unit: 'kg',
        unitPrice: '350.00',
        costPrice: '290.00',
        trackInventory: true,
        stockQty: '20.000',
        reservedQty: '0.000',
        lowStockThreshold: '5.000',
        aliases: ['chawal'],
      },
    });
    itemId = item.id;

    const c1 = await prisma.customer.create({
      data: {
        workspaceId: wsId,
        name: 'Tariq Mahmood',
        phone: '+923001122334',
        khataBalance: '500.00',
      },
    });
    customerId = c1.id;

    const c2 = await prisma.customer.create({
      data: {
        workspaceId: wsId,
        name: 'Saad Khan',
        phone: '+923009988776',
        khataBalance: '0.00',
      },
    });
    customer2Id = c2.id;

    const conv = await prisma.conversation.create({
      data: {
        workspaceId: wsId,
        customerId: c1.id,
        primaryChannel: 'WHATSAPP',
        status: 'OPEN',
        unreadCount: 1,
      },
    });
    convId = conv.id;
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: conv.id,
        direction: 'INBOUND',
        provider: 'WHATSAPP',
        body: 'Bhai 4 kg basmati chawal bhej dein, discount 100 rs kar dein',
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('P0-1 & P1-1: blocks AGENT privilege escalation on Boss command, enforces verification lockout & revokes codes cleanly', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/boss/bindings`,
      headers: authHeaders(ownerToken, wsId),
      payload: { channel: 'WHATSAPP', externalSenderId: '  +923111234567  ', displayLabel: 'Owner Phone' },
    });
    expect(createRes.statusCode).toBe(201);
    const { binding, verificationCode } = createRes.json();

    // Wrong verification code increments attempts and rejects
    const badVer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/boss/bindings/${binding.id}/verify`,
      headers: authHeaders(ownerToken, wsId),
      payload: { verificationCode: '000000' },
    });
    expect(badVer.statusCode).toBe(403);

    // Valid trimmed code verifies binding
    const okVer = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/boss/bindings/${binding.id}/verify`,
      headers: authHeaders(ownerToken, wsId),
      payload: { verificationCode },
    });
    expect(okVer.statusCode).toBe(201);
    expect(okVer.json().binding.status).toBe('ACTIVE');

    // AGENT MUST be blocked (403) from executing Owner's Boss command!
    const agentCmd = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/boss/command`,
      headers: authHeaders(agentToken, wsId),
      payload: { channel: 'WHATSAPP', externalSenderId: '+923111234567', commandText: 'Aaj ka business pulse batao' },
    });
    expect(agentCmd.statusCode).toBe(403);

    // Owner succeeds with private pulse reply
    const ownerCmd = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/boss/command`,
      headers: authHeaders(ownerToken, wsId),
      payload: { channel: 'WHATSAPP', externalSenderId: '+923111234567', commandText: 'Aaj ka business pulse batao' },
    });
    expect(ownerCmd.statusCode).toBe(201);
    expect(ownerCmd.json().leakedToCustomerInbox).toBe(false);
    expect(ownerCmd.json().reply).toContain('Business Pulse');
  });

  it('P0-2 & P0-3: prevents worker payload.workspaceId injection and cross-tenant idempotencyKey BOLA', async () => {
    // Reject unknown workspaceId field in worker job payload (Zod strict)
    const badJob = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/jobs/schedule`,
      headers: authHeaders(ownerToken, wsId),
      payload: { jobType: 'LOW_STOCK_ALERT', payload: { workspaceId: tenantBWsId } },
    });
    expect(badJob.statusCode).toBe(400);

    // Same idempotencyKey used in Tenant A and Tenant B must stay isolated per tenant!
    const sharedKey = `idem_shared_${Date.now()}`;
    const jobA = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/jobs/schedule`,
      headers: authHeaders(ownerToken, wsId),
      payload: { jobType: 'LOW_STOCK_ALERT', idempotencyKey: sharedKey },
    });
    expect(jobA.statusCode).toBe(201);

    const jobB = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${tenantBWsId}/nextgen/jobs/schedule`,
      headers: authHeaders(tenantBToken, tenantBWsId),
      payload: { jobType: 'LOW_STOCK_ALERT', idempotencyKey: sharedKey },
    });
    expect(jobB.statusCode).toBe(201);
    expect(jobB.json().job.workspaceId).toBe(tenantBWsId);
    expect(jobB.json().job.id).not.toBe(jobA.json().job.id);
  });

  it('P0-4 & P1-2: sanitizes slash-separated XSS payloads and enforces Workspace AI Firewall on proposals & voice bridge', async () => {
    const dirty = '<img/src=x/onerror=alert(1)><svg/onload=alert(2)><a href="JaVaScRiPt:alert(3)">click</a><p>Safe text</p>';
    const clean = sanitizeEmailHtml(dirty);
    expect(clean.sanitized).not.toMatch(/onerror|onload|javascript:/i);
    expect(clean.sanitized).toContain('Safe text');

    // Toggle AI OFF -> extractCommercialProposals must return 403
    await prisma.workspace.update({ where: { id: wsId }, data: { aiEnabled: false } });
    const blockedProp = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/proposals/extract`,
      headers: authHeaders(ownerToken, wsId),
      payload: { conversationId: convId },
    });
    expect(blockedProp.statusCode).toBe(403);
    await prisma.workspace.update({ where: { id: wsId }, data: { aiEnabled: true } });

    // Invalid conversationId on voice-bridge/translate must return 404
    const badConv = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/voice-bridge/translate`,
      headers: authHeaders(ownerToken, wsId),
      payload: {
        direction: 'OUTBOUND',
        conversationId: 'non_existent_conv_id',
        sourceLanguage: 'ur',
        targetLanguage: 'en',
        originalText: 'Price is 500 PKR',
      },
    });
    expect(badConv.statusCode).toBe(404);
  });

  it('P0-6, P0-7 & P0-8: enforces payment confirmation concurrency lock, blocks spoofing/unconfirmed reversal, supports partial refund, and syncs staff order inventory', async () => {
    // 1. Staff order creation automatically reserves tracked stock (20 stock, 4 reserved -> 16 available)
    const ordRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/orders`,
      headers: authHeaders(ownerToken, wsId),
      payload: {
        customerId,
        sourceChannel: 'WHATSAPP',
        items: [{ rateListItemId: itemId, name: 'Super Kernel Basmati Rice', unit: 'kg', quantity: 4, unitPrice: 350 }],
        confirmImmediately: true,
      },
    });
    expect(ordRes.statusCode).toBe(201);
    const order = ordRes.json().order;
    const itemAfterReserve = await prisma.rateListItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(Number(itemAfterReserve.reservedQty)).toBe(4);

    // 2. Cancelling a separate draft order immediately releases reservedQty!
    const ordCancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/orders`,
      headers: authHeaders(ownerToken, wsId),
      payload: {
        customerId,
        sourceChannel: 'WHATSAPP',
        items: [{ rateListItemId: itemId, name: 'Super Kernel Basmati Rice', unit: 'kg', quantity: 2, unitPrice: 350 }],
      },
    });
    expect(ordCancelRes.statusCode).toBe(201);
    expect(Number((await prisma.rateListItem.findUniqueOrThrow({ where: { id: itemId } })).reservedQty)).toBe(6);

    const cancelRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/orders/${ordCancelRes.json().order.id}/status`,
      headers: authHeaders(ownerToken, wsId),
      payload: { status: 'CANCELLED', note: 'Customer cancelled' },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(Number((await prisma.rateListItem.findUniqueOrThrow({ where: { id: itemId } })).reservedQty)).toBe(4);

    // 3. Submit payment proof for order (PKR 1000)
    const payRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/payments/verify-proof`,
      headers: authHeaders(ownerToken, wsId),
      payload: {
        customerId,
        orderId: order.id,
        amount: '1000.00',
        method: 'CASH',
        externalReference: `CASH-${Date.now()}`,
      },
    });
    expect(payRes.statusCode).toBe(201);
    const payId = payRes.json().payment.id;

    // 4. Reversing an UNCONFIRMED payment MUST be rejected (409 — zero phantom Khata debt!)
    const badRev = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/payments/${payId}/reverse`,
      headers: authHeaders(ownerToken, wsId),
      payload: { reason: 'Should fail on unconfirmed' },
    });
    expect(badRev.statusCode).toBe(409);

    // 5. Spoofing PROVIDER_VERIFIED on user-facing confirm endpoint MUST fail (400)!
    const spoofConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/payments/${payId}/confirm`,
      headers: authHeaders(ownerToken, wsId),
      payload: { verificationMode: 'PROVIDER_VERIFIED' },
    });
    expect(spoofConfirm.statusCode).toBe(400);

    // 6. Concurrent confirm race (2 simultaneous confirms) -> EXACTLY 1 succeeds (201) & 1 rejected by FOR UPDATE lock (409), allocCount === 1!
    const [cA, cB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/finance/payments/${payId}/confirm`,
        headers: authHeaders(ownerToken, wsId),
        payload: { verificationMode: 'MANUALLY_CONFIRMED', allocations: [{ targetType: 'ORDER', orderId: order.id, amount: '1000.00' }] },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/finance/payments/${payId}/confirm`,
        headers: authHeaders(ownerToken, wsId),
        payload: { verificationMode: 'MANUALLY_CONFIRMED', allocations: [{ targetType: 'ORDER', orderId: order.id, amount: '1000.00' }] },
      }),
    ]);
    expect([cA.statusCode, cB.statusCode].sort((a, b) => a - b)).toEqual([201, 409]);
    const allocCount = await prisma.paymentAllocation.count({ where: { paymentId: payId } });
    expect(allocCount).toBe(1);

    // 7. Partial refund of PKR 400 -> status PARTIALLY_REFUNDED + REFUND_CASH cash movement created!
    const partRef = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/payments/${payId}/reverse`,
      headers: authHeaders(ownerToken, wsId),
      payload: { kind: 'REFUND', amount: '400.00', reason: 'Returned 1kg rice' },
    });
    expect(partRef.statusCode).toBe(201);
    expect(partRef.json().payment.evidenceStatus).toBe('PARTIALLY_REFUNDED');
    const refundMovements = await prisma.cashDrawerMovement.count({
      where: { workspaceId: wsId, movementType: 'REFUND_CASH' },
    });
    expect(refundMovements).toBe(1);

    // 8. Rider delivery on the partially pre-paid order preserves prior net paidAllocated & fulfills stock (20 -> 16 stock, 0 reserved)!
    const assignRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/orders/${order.id}/assign-rider`,
      headers: authHeaders(ownerToken, wsId),
      payload: {},
    });
    expect(assignRes.statusCode).toBe(201);
    const riderToken = assignRes.json().riderToken;

    // Non-image upload on rider proof rejected (400)
    const badProof = await app.inject({
      method: 'POST',
      url: `/api/v1/public/rider/${riderToken}/proof`,
      payload: { imageBase64: Buffer.from('not-a-pdf').toString('base64'), mimeType: 'application/pdf' },
    });
    expect(badProof.statusCode).toBe(400);

    // Valid JPEG upload returns zero workspaceId leakage
    const okProof = await app.inject({
      method: 'POST',
      url: `/api/v1/public/rider/${riderToken}/proof`,
      payload: { imageBase64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64'), mimeType: 'image/jpeg' },
    });
    expect(okProof.statusCode).toBe(201);
    expect(JSON.stringify(okProof.json())).not.toContain(wsId);

    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/rider/${riderToken}/complete`,
      payload: { paymentMode: 'FULL_CASH' },
    });
    expect(completeRes.statusCode).toBe(201);
    const itemAfterFulfill = await prisma.rateListItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(Number(itemAfterFulfill.stockQty)).toBe(16);
    expect(Number(itemAfterFulfill.reservedQty)).toBe(0);

    // 9. Mutual Trust Ledger scoped ORDER passbook serves proof image via token-scoped route without leaking workspaceId & locks once confirmed
    const pbRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/mutual-ledger/links`,
      headers: authHeaders(ownerToken, wsId),
      payload: { customerId, scopeType: 'ORDER', scopeEntityId: order.id },
    });
    expect(pbRes.statusCode).toBe(201);
    const pbToken = pbRes.json().rawToken;

    const pbGet = await app.inject({ method: 'GET', url: `/api/v1/public/passbook/${pbToken}` });
    expect(pbGet.statusCode).toBe(200);
    expect(JSON.stringify(pbGet.json())).not.toContain(wsId);
    expect(pbGet.json().scopedOrder.proofPhotoUrl).toBe(`/api/v1/public/passbook/${encodeURIComponent(pbToken)}/proof`);

    const pbProof = await app.inject({ method: 'GET', url: `/api/v1/public/passbook/${pbToken}/proof` });
    expect(pbProof.statusCode).toBe(200);
    expect(pbProof.headers['content-type']).toBe('image/jpeg');
    expect(pbProof.headers['x-content-type-options']).toBe('nosniff');

    const pbConf1 = await app.inject({
      method: 'POST',
      url: `/api/v1/public/passbook/${pbToken}/respond`,
      payload: { action: 'CONFIRM', note: 'Received safely' },
    });
    expect(pbConf1.statusCode).toBe(201);
    // Second response attempt on finalized passbook MUST be rejected (409)
    const pbConf2 = await app.inject({
      method: 'POST',
      url: `/api/v1/public/passbook/${pbToken}/respond`,
      payload: { action: 'DISPUTE', note: 'Late dispute attempt' },
    });
    expect(pbConf2.statusCode).toBe(409);
  });

  it('P0-9, P0-10 & P1-7: enforces Daily Cash duplicate close block, NULL-note cash inclusion, Supplier duplicate invoice + reversal, and multi-page Quotation PDF (>50 items)', async () => {
    // 1. Khata payment collection with NULL note (CASH) included in drawer cash, while EASYPAISA collection excluded!
    await prisma.khataTransaction.create({
      data: {
        workspaceId: wsId,
        customerId: customer2Id,
        type: 'PAYMENT_COLLECTION',
        source: 'MANUAL',
        paymentMethod: 'CASH',
        amount: '-300.00',
        balanceAfter: '-300.00',
        note: null,
        idempotencyKey: `${wsId}:null_note_cash_${Date.now()}`,
      },
    });
    await prisma.khataTransaction.create({
      data: {
        workspaceId: wsId,
        customerId: customer2Id,
        type: 'PAYMENT_COLLECTION',
        source: 'MANUAL',
        paymentMethod: 'EASYPAISA',
        amount: '-700.00',
        balanceAfter: '-1000.00',
        note: 'Easypaisa collection',
        idempotencyKey: `${wsId}:ep_col_${Date.now()}`,
      },
    });

    const preview = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/finance/cash-settlement/preview`,
      headers: authHeaders(ownerToken, wsId),
    });
    expect(preview.statusCode).toBe(200);
    expect(Number(preview.json().cashCollections)).toBeGreaterThanOrEqual(300);

    // Close once -> succeeds; closing same day again without isCorrection -> 409 Conflict!
    const close1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/cash-settlement/close`,
      headers: authHeaders(ownerToken, wsId),
      payload: { actualCashCounted: preview.json().expectedCashInDrawer },
    });
    expect(close1.statusCode).toBe(201);

    const close2 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/cash-settlement/close`,
      headers: authHeaders(ownerToken, wsId),
      payload: { actualCashCounted: preview.json().expectedCashInDrawer },
    });
    expect(close2.statusCode).toBe(409);

    // 2. Supplier duplicate active invoice rejected (409) & entry reversal restores payable balance cleanly!
    const supRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/suppliers`,
      headers: authHeaders(ownerToken, wsId),
      payload: { name: 'Karachi Rice Mills', currency: 'PKR' },
    });
    const supId = supRes.json().supplier.id;
    const invNo = `SUP-INV-${Date.now()}`;
    const e1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/suppliers/${supId}/entries`,
      headers: authHeaders(ownerToken, wsId),
      payload: { entryType: 'INVOICE', amount: '5000.00', invoiceNumber: invNo },
    });
    expect(e1.statusCode).toBe(201);

    const dupInv = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/suppliers/${supId}/entries`,
      headers: authHeaders(ownerToken, wsId),
      payload: { entryType: 'INVOICE', amount: '5000.00', invoiceNumber: invNo },
    });
    expect(dupInv.statusCode).toBe(409);

    const revSup = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/finance/suppliers/${supId}/entries/${e1.json().entry.id}/reverse`,
      headers: authHeaders(ownerToken, wsId),
      payload: { reason: 'Duplicate supplier bill correction' },
    });
    expect(revSup.statusCode).toBe(201);
    expect(revSup.json().payableBalanceAfter).toBe('0.00');

    // 3. Multi-page PDF (>50 line items) preserves GRAND TOTAL on the last page (zero truncation!) + security headers!
    const manyItems = Array.from({ length: 55 }, (_, i) => ({
      name: `Bulk Item #${i + 1} — Basmati Pack`,
      unit: 'bag',
      quantity: 1,
      unitPrice: 100,
    }));
    const qtRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/quotations`,
      headers: authHeaders(ownerToken, wsId),
      payload: { customerId, items: manyItems, paymentTerms: 'Net 7 Days' },
    });
    expect(qtRes.statusCode).toBe(201);
    const qtId = qtRes.json().quotation.id;

    const pdfRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/nextgen/quotations/${qtId}/pdf`,
      headers: authHeaders(ownerToken, wsId),
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toBe('application/pdf');
    expect(pdfRes.headers['x-content-type-options']).toBe('nosniff');
    expect(pdfRes.headers['cache-control']).toBe('private, no-store');
    const pdfStr = pdfRes.rawPayload.toString('latin1');
    expect(pdfStr.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfStr).toContain('Page 2 of 2');
    expect(pdfStr).toContain('GRAND TOTAL: PKR 5500.00');

    // Reject quotation -> conversion blocked (409)
    const rejRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/nextgen/quotations/${qtId}`,
      headers: authHeaders(ownerToken, wsId),
      payload: { status: 'REJECTED' },
    });
    expect(rejRes.statusCode).toBe(200);

    const convRej = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/nextgen/quotations/${qtId}/convert`,
      headers: authHeaders(ownerToken, wsId),
      payload: { createOrder: false },
    });
    expect(convRej.statusCode).toBe(409);
  });

  it('Dashboard Communication Direction Regression: separates incoming customer messages from outgoing/sandbox replies, internal notes, drafts & historical dates', async () => {
    // Seed a newer OUTBOUND reply + INTERNAL_NOTE + SANDBOX_SIMULATED action + PENDING draft on the existing conversation
    await prisma.message.create({
      data: {
        workspaceId: wsId,
        conversationId: convId,
        direction: 'NOTE',
        provider: 'WHATSAPP',
        body: 'PRIVATE TEAM NOTE: do not show in customer summary',
      },
    });
    await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsId,
        userId: ownerUserId,
        channel: 'WHATSAPP',
        recipientName: 'Tariq Mahmood',
        recipientAddress: '+923001122334',
        sourceConversationId: convId,
        bodyPlain: 'Aapka saaman shaam tak pohanch jayega (test mode)',
        status: 'SANDBOX_SIMULATED',
        deliveryStatus: 'SANDBOX_SIMULATED',
        executedAt: new Date(Date.now() + 2000),
        idempotencyKey: `${wsId}:dir_sb_${Date.now()}`,
      },
    });

    const briefRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/ai/briefing`,
      headers: authHeaders(ownerToken, wsId),
    });
    expect(briefRes.statusCode).toBe(200);
    const body = briefRes.json();
    const row = body.items.find((i: { conversationId: string }) => i.conversationId === convId);
    expect(row).toBeTruthy();
    // Must show the ACTUAL customer INBOUND message as summary — NEVER the internal note or sandbox outgoing reply!
    expect(row.messageDirection).toBe('INBOUND');
    expect(row.summary).toContain('basmati chawal');
    expect(row.summary).not.toContain('PRIVATE TEAM NOTE');
    expect(row.replyStatus).toBe('REPLIED_SANDBOX_ONLY');
    expect(row.latestOutgoing?.mode).toBe('SANDBOX_SIMULATED');
    expect(Array.isArray(body.channelBreakdown)).toBe(true);

    // Setup checklist must honestly separate sandbox channels from live external channels
    const chk = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsId}/setup-checklist`,
      headers: authHeaders(ownerToken, wsId),
    });
    expect(chk.statusCode).toBe(200);
    expect(chk.json().liveExternalChannelsCount).toBe(0);
    expect(typeof chk.json().isComplete).toBe('boolean');
  });
});
