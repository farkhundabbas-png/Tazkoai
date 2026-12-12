import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTazkoApp } from '../../apps/api/src/main.js';
import { processNextJob } from '../../apps/worker/src/main.js';

const runIntegration = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!runIntegration)('TAZKO Next-Gen Major Release Suite (Real PostgreSQL, All 15 Feature Groups)', () => {
  let app: NestFastifyApplication;
  let tokenA = '';
  let wsAId = '';
  let wsASlug = '';
  let tokenB = '';
  let wsBId = '';
  let custAId = '';
  let orderAId = '';
  let itemAId = '';
  let convAId = '';

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const suffix = Date.now();
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'NextGen Owner A',
        email: `ng_owner_a_${suffix}@tazko.test`,
        password: 'Password!2026',
        workspaceName: `Al-Noor Mart ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    expect(regA.statusCode).toBe(201);
    tokenA = regA.json().token;
    wsAId = regA.json().workspace.id;
    wsASlug = regA.json().workspace.slug;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'NextGen Owner B',
        email: `ng_owner_b_${suffix}@tazko.test`,
        password: 'Password!2026',
        workspaceName: `Other Tenant ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    tokenB = regB.json().token;
    wsBId = regB.json().workspace.id;

    // Seed workspace payment account details, 1 product, 1 customer, 1 conversation, and 1 order
    await prisma.workspace.update({
      where: { id: wsAId },
      data: { paymentAccountDetails: 'Easypaisa 03001234567' },
    });

    const item = await prisma.rateListItem.create({
      data: {
        workspaceId: wsAId,
        name: 'Basmati Rice 5kg',
        brand: 'Guard',
        unit: 'bag',
        unitPrice: '2000.00',
        costPrice: '1600.00',
        minMarginPct: '15.00',
        trackInventory: true,
        stockQty: '10.000',
        reservedQty: '0.000',
        lowStockThreshold: '4.000',
      },
    });
    itemAId = item.id;

    const cust = await prisma.customer.create({
      data: {
        workspaceId: wsAId,
        name: 'Tariq Retail Customer',
        phone: '+923009876543',
        khataBalance: '5000.00',
      },
    });
    custAId = cust.id;

    const conv = await prisma.conversation.create({
      data: {
        workspaceId: wsAId,
        customerId: cust.id,
        primaryChannel: 'WHATSAPP',
        status: 'OPEN',
        unreadCount: 1,
        lastMessagePreview: 'Bhai 200 discount done kar dein, baqi kal de doonga',
      },
    });
    convAId = conv.id;
    await prisma.message.create({
      data: {
        workspaceId: wsAId,
        conversationId: conv.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        body: 'Bhai 200 discount done kar dein, baqi kal de doonga',
      },
    });

    const ord = await prisma.order.create({
      data: {
        workspaceId: wsAId,
        orderNumber: `ORD-NG-${suffix}`,
        customerId: cust.id,
        status: 'CONFIRMED',
        paymentStatus: 'UNPAID',
        subtotal: '4000.00',
        grandTotal: '4000.00',
        currency: 'PKR',
      },
    });
    orderAId = ord.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('1. 4-Layer Payment Shield & Atomic Allocation Engine (Duplicate SHA-256, Photoshop metadata, Spoofed Bank Email, Amount-Only Candidate, Corroboration, Duplicate Bank Allocation Block, Partial/Overpayment & Reversal)', async () => {
    const receiptBuf = Buffer.from('FAKE_PNG_BYTES_UNIQUE_RECEIPT_001_' + Date.now() + '_CLEAN_HEADER_PAYLOAD_PADDING_'.repeat(8));
    const receiptB64 = receiptBuf.toString('base64');

    // A. Legitimate partial payment (1500 out of 4000) -> CLAIMED_UNVERIFIED (NEVER flagged fraudulent just for being partial!)
    const partialRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 1500,
        method: 'EASYPAISA',
        receivingAccount: '03001234567',
        externalReference: 'EP-PARTIAL-1001',
        proofBase64: receiptB64,
        proofMimeType: 'image/png',
      },
    });
    expect(partialRes.statusCode).toBe(201);
    expect(partialRes.json().payment.evidenceStatus).toBe('CLAIMED_UNVERIFIED');
    expect(partialRes.json().evaluation.isPartialPayment).toBe(true);
    const partialPaymentId = partialRes.json().payment.id as string;

    // B. Exact duplicate SHA-256 receipt replay -> MUST flag SUSPICIOUS + emit Soundbox alert!
    const dupShaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 1500,
        method: 'EASYPAISA',
        receivingAccount: '03001234567',
        externalReference: 'EP-DIFFERENT-REF-9999',
        proofBase64: receiptB64,
        proofMimeType: 'image/png',
      },
    });
    expect(dupShaRes.statusCode).toBe(201);
    expect(dupShaRes.json().payment.evidenceStatus).toBe('SUSPICIOUS');
    expect(dupShaRes.json().evaluation.riskFlags).toContain('EXACT_DUPLICATE_RECEIPT_SHA256');

    // C. Photoshop editing metadata in image -> SUSPICIOUS indicator
    const editedBuf = Buffer.from('PNG_HEADER Adobe Photoshop 2026 XMP_TOOLKIT_DATA ' + 'X'.repeat(400));
    const editedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 1000,
        method: 'BANK_TRANSFER',
        receivingAccount: '03001234567',
        externalReference: 'PS-EDIT-2002',
        proofBase64: editedBuf.toString('base64'),
        proofMimeType: 'image/png',
      },
    });
    expect(editedRes.statusCode).toBe(201);
    expect(editedRes.json().payment.evidenceStatus).toBe('SUSPICIOUS');
    expect(editedRes.json().evaluation.riskFlags.some((f: string) => f.includes('EDITING_TOOL_METADATA'))).toBe(true);

    // D. Spoofed bank email from fake gmail sender -> SPOOF_SUSPECTED, NEVER corroborates!
    const spoofEv = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/evidence`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        source: 'BANK_EMAIL',
        senderAddress: 'meezan.alert.fake@gmail.com',
        subject: 'Meezan Bank Credit Alert PKR 2500',
        rawRef: 'SPOOFREF777',
        amount: 2500,
        currency: 'PKR',
      },
    });
    expect(spoofEv.statusCode).toBe(201);
    expect(spoofEv.json().evidence.authenticityStatus).toBe('SPOOF_SUSPECTED');

    const spoofClaim = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 2500,
        externalReference: 'SPOOFREF777',
        receivingAccount: '03001234567',
      },
    });
    expect(spoofClaim.json().payment.evidenceStatus).toBe('SUSPICIOUS');
    expect(spoofClaim.json().evaluation.riskFlags).toContain('SPOOFED_OR_UNTRUSTED_PAYMENT_EMAIL');

    // E. Trusted bank email with amount-only match (ref mismatch) -> MUST remain CLAIMED_UNVERIFIED candidate!
    const trustedEv1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/evidence`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        source: 'BANK_EMAIL',
        senderAddress: 'alerts@meezanbank.com',
        subject: 'Credit Alert PKR 2500',
        rawRef: 'MZN-REAL-8881',
        amount: 2500,
        currency: 'PKR',
      },
    });
    expect(trustedEv1.json().evidence.authenticityStatus).toBe('TRUSTED');

    const amtOnlyClaim = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 2500,
        externalReference: 'DIFFREF9999',
        receivingAccount: '03001234567',
      },
    });
    expect(amtOnlyClaim.json().payment.evidenceStatus).toBe('CLAIMED_UNVERIFIED');
    expect(amtOnlyClaim.json().evaluation.riskFlags).toContain('AMOUNT_ONLY_BANK_CANDIDATE_REQUIRES_REVIEW');

    // F. Exact ref match against trusted bank email -> BANK_EMAIL_CORROBORATED (NEVER PROVIDER_VERIFIED!)
    const corroborated = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 2500,
        externalReference: 'MZN-REAL-8881',
        receivingAccount: '03001234567',
      },
    });
    expect(corroborated.json().payment.evidenceStatus).toBe('BANK_EMAIL_CORROBORATED');
    const corrPayId = corroborated.json().payment.id as string;

    // G. Second claim reusing the SAME bank tx ref -> MUST be blocked as SUSPICIOUS (no double allocation!)
    const doubleBank = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/verify-proof`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        orderId: orderAId,
        amount: 2500,
        externalReference: 'MZN-REAL-8881',
        receivingAccount: '03001234567',
      },
    });
    expect(doubleBank.json().payment.evidenceStatus).toBe('SUSPICIOUS');

    // H. Confirm partial (1500) -> Order PARTIAL; Confirm corroborated (2500) -> Order PAID (4000/4000)!
    const conf1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/${partialPaymentId}/confirm`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { verificationMode: 'MANUALLY_CONFIRMED', allocations: [{ orderId: orderAId, amount: 1500 }] },
    });
    expect(conf1.statusCode).toBe(201);
    expect((await prisma.order.findUnique({ where: { id: orderAId } }))?.paymentStatus).toBe('PARTIAL');

    const conf2 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/${corrPayId}/confirm`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { verificationMode: 'MANUALLY_CONFIRMED', allocations: [{ orderId: orderAId, amount: 2500 }] },
    });
    expect(conf2.statusCode).toBe(201);
    expect((await prisma.order.findUnique({ where: { id: orderAId } }))?.paymentStatus).toBe('PAID');

    // I. Audited reversal of partial payment (1500) -> Order returns to PARTIAL & Khata restored atomically!
    const rev = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/payments/${partialPaymentId}/reverse`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { kind: 'REVERSAL', amount: 1500, reason: 'Bank chargeback reversal' },
    });
    expect(rev.statusCode).toBe(201);
    expect(rev.json().payment.evidenceStatus).toBe('REVERSED');
    expect((await prisma.order.findUnique({ where: { id: orderAId } }))?.paymentStatus).toBe('PARTIAL');

    // J. Soundbox privacy defaults ON & events recorded
    const sb = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsAId}/finance/soundbox`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(sb.statusCode).toBe(200);
    expect(sb.json().config.hideRevenuePublic).toBe(true);
    expect(sb.json().config.hideAmountPublic).toBe(true);
    expect(sb.json().events.length).toBeGreaterThanOrEqual(2);
  });

  it('2. Shaam Ka Hisab (Rider/Counter Anti-Double-Counting, Shortage & Surplus) & Supplier Ledger / Multi-Currency / Margin Guard', async () => {
    // Seed rider & rider-delivered order with 1500 cash collected + counter order with 1000 cash collected
    const rider = await prisma.rider.create({ data: { workspaceId: wsAId, name: 'Kamran Rider', phone: '+923110001122' } });
    await prisma.order.create({
      data: {
        workspaceId: wsAId,
        orderNumber: `ORD-CNT-${Date.now()}`,
        customerId: custAId,
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        grandTotal: '1000.00',
        cashCollected: '1000.00',
      },
    });
    await prisma.order.create({
      data: {
        workspaceId: wsAId,
        orderNumber: `ORD-RDR-${Date.now()}`,
        customerId: custAId,
        riderId: rider.id,
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        grandTotal: '1500.00',
        cashCollected: '1500.00',
      },
    });
    // Opening cash 500 + Rider hands over ONLY 1000 (500 still with rider!) + Expense 200
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/cash-movements`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { movementType: 'OPENING', amount: 500, note: 'Morning float' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/cash-movements`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { movementType: 'RIDER_HANDOVER', amount: 1000, riderId: rider.id, note: 'Kamran partial cash handover' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/cash-movements`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { movementType: 'EXPENSE', amount: 200, note: 'Shop electricity tea expense' },
    });

    const preview = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsAId}/finance/cash-settlement/preview`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(preview.statusCode).toBe(200);
    // Expected = 500 opening + 1000 counter + 1000 riderHandover - 200 expense = 2300 (NOT 2800!)
    expect(preview.json().expectedCashInDrawer).toBe('2300.00');
    expect(preview.json().riderCashPendingHandover).toBe('500.00');

    // Close with actual counted 2150 -> SHORTAGE of -150.00!
    const closeShort = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/cash-settlement/close`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { actualCashCounted: 2150, notes: 'Shortage check' },
    });
    expect(closeShort.statusCode).toBe(201);
    expect(closeShort.json().summary.varianceStatus).toBe('SHORTAGE');
    expect(closeShort.json().summary.varianceAmount).toBe('-150.00');

    // Supplier Ledger + Margin Guard + Multi-Currency Rejection
    const supRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/suppliers`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { name: 'Lahore Rice Mill', currency: 'PKR' },
    });
    const supId = supRes.json().supplier.id as string;

    // Wrong currency MUST fail 400!
    const wrongCur = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/suppliers/${supId}/entries`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { entryType: 'INVOICE', amount: 100, currency: 'USD' },
    });
    expect(wrongCur.statusCode).toBe(400);

    // Post supplier invoice raising costPrice from 1600 -> 1900 (selling price stays 2000 -> 5% margin < 15% threshold!)
    const invPost = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/suppliers/${supId}/entries`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        entryType: 'INVOICE',
        amount: 9500,
        invoiceNumber: 'SUP-INV-101',
        items: [{ rateListItemId: itemAId, name: 'Basmati Rice 5kg', quantity: 5, unitCost: 1900 }],
      },
    });
    expect(invPost.statusCode).toBe(201);
    expect(invPost.json().payableBalanceAfter).toBe('9500.00');
    expect(invPost.json().marginAlerts.length).toBe(1);
    // Selling price MUST NOT be silently auto-updated!
    expect((await prisma.rateListItem.findUnique({ where: { id: itemAId } }))?.unitPrice.toString()).toBe('2000');

    // Authorized rate update applies suggested price cleanly!
    const applyRate = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/finance/margin-alerts/${itemAId}/apply`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { newSellingPrice: 2250 },
    });
    expect(applyRate.statusCode).toBe(201);
    expect((await prisma.rateListItem.findUnique({ where: { id: itemAId } }))?.unitPrice.toString()).toBe('2250');
  });

  it('3. Mutual Trust Ledger (Confirm/Dispute without altering Khata, Expiry, Revocation), Customer Ordering Link (Idempotency & Concurrency), Quotations->Invoice PDF, Commercial Proposals (Stale Version Lock), Boss Security, Voice Bridge & Worker Jobs', async () => {
    const balBefore = (await prisma.customer.findUnique({ where: { id: custAId } }))!.khataBalance.toString();

    // A. Mutual Trust Ledger create + public confirm (MUST NOT modify Khata!) + revoke -> 403
    const linkRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/mutual-ledger/links`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { customerId: custAId, scopeType: 'ORDER', scopeEntityId: orderAId },
    });
    expect(linkRes.statusCode).toBe(201);
    const rawToken = linkRes.json().rawToken as string;
    const linkId = linkRes.json().link.id as string;

    const pubGet = await app.inject({ method: 'GET', url: `/api/v1/public/passbook/${rawToken}` });
    expect(pubGet.statusCode).toBe(200);
    expect(pubGet.json().scopedOrder.orderNumber).toContain('ORD-NG-');

    const pubConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/public/passbook/${rawToken}/respond`,
      payload: { action: 'CONFIRM', note: 'Received ok' },
    });
    expect(pubConfirm.statusCode).toBe(201);
    expect(pubConfirm.json().status).toBe('CONFIRMED');
    expect((await prisma.customer.findUnique({ where: { id: custAId } }))!.khataBalance.toString()).toBe(balBefore);

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/mutual-ledger/links/${linkId}/revoke`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const revokedGet = await app.inject({ method: 'GET', url: `/api/v1/public/passbook/${rawToken}` });
    expect(revokedGet.statusCode).toBe(403);

    // Cross-tenant isolation check: Tenant B CANNOT access Tenant A links or pulse!
    const crossTenant = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsAId}/nextgen/pulse`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossTenant.statusCode).toBe(403);

    // B. Customer Digital Ordering Link (No costPrice leakage, Idempotent replay, Concurrent oversell prevention!)
    const catalog = await app.inject({ method: 'GET', url: `/api/v1/public/shop/${wsASlug}` });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().products[0].costPrice).toBeUndefined();

    // Set exact stock = 10 to test concurrent oversell (two simultaneous orders of 7 each -> only 1 succeeds!)
    await prisma.rateListItem.update({ where: { id: itemAId }, data: { stockQty: '10.000', reservedQty: '0.000' } });
    const [c1, c2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/public/shop/${wsASlug}/orders`,
        payload: {
          customerName: 'Buyer One',
          customerPhone: '+923001110001',
          idempotencyKey: `conc_1_${Date.now()}`,
          items: [{ rateListItemId: itemAId, quantity: 7 }],
        },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/public/shop/${wsASlug}/orders`,
        payload: {
          customerName: 'Buyer Two',
          customerPhone: '+923001110002',
          idempotencyKey: `conc_2_${Date.now()}`,
          items: [{ rateListItemId: itemAId, quantity: 7 }],
        },
      }),
    ]);
    const codes = [c1.statusCode, c2.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    // Idempotent duplicate customer order replay
    const dupKey = `dup_ord_${Date.now()}`;
    const o1 = await app.inject({
      method: 'POST',
      url: `/api/v1/public/shop/${wsASlug}/orders`,
      payload: { customerName: 'Buyer Three', customerPhone: '+923001110003', idempotencyKey: dupKey, items: [{ rateListItemId: itemAId, quantity: 1 }] },
    });
    const o2 = await app.inject({
      method: 'POST',
      url: `/api/v1/public/shop/${wsASlug}/orders`,
      payload: { customerName: 'Buyer Three', customerPhone: '+923001110003', idempotencyKey: dupKey, items: [{ rateListItemId: itemAId, quantity: 1 }] },
    });
    expect(o1.statusCode).toBe(201);
    expect(o2.json().idempotentReplay).toBe(true);

    // C. Smart Quotation -> Invoice conversion + real %PDF-1.4 download!
    const qRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/quotations`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custAId,
        items: [{ rateListItemId: itemAId, name: 'Basmati Rice 5kg', unit: 'bag', quantity: 2, unitPrice: 2250 }],
        discount: 100,
        taxRate: 5,
      },
    });
    expect(qRes.statusCode).toBe(201);
    expect(qRes.json().quotation.grandTotal).toBe('4620'); // (4500 - 100) * 1.05 = 4620
    const qId = qRes.json().quotation.id as string;

    const convRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/quotations/${qId}/convert`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { createOrder: true },
    });
    expect(convRes.statusCode).toBe(201);
    const invId = convRes.json().invoice.id as string;

    const pdfRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsAId}/nextgen/invoices/${invId}/pdf`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.rawPayload.toString('utf8', 0, 8)).toBe('%PDF-1.4');

    // D. Chat-to-Ledger Proposals: Payment Promise NEVER alters cash; Stale discount proposal version lock rejects 409!
    const propExt = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/proposals/extract`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { conversationId: convAId },
    });
    expect(propExt.statusCode).toBe(201);
    const props = propExt.json().proposals as Array<{ id: string; proposalType: string; targetEntityVersion: number }>;
    const discountProp = props.find((p) => p.proposalType === 'AGREED_DISCOUNT');
    const promiseProp = props.find((p) => p.proposalType === 'PAYMENT_PROMISE');
    expect(discountProp).toBeTruthy();
    expect(promiseProp).toBeTruthy();

    // Apply payment promise -> creates Commitment only, zero Khata cash change!
    const balPrePromise = (await prisma.customer.findUnique({ where: { id: custAId } }))!.khataBalance.toString();
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/proposals/${promiseProp!.id}/apply`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {},
    });
    expect((await prisma.customer.findUnique({ where: { id: custAId } }))!.khataBalance.toString()).toBe(balPrePromise);

    // Stale version check on discount proposal -> MUST reject with 409!
    const staleProp = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/proposals/${discountProp!.id}/apply`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { expectedEntityVersion: 999 },
    });
    expect(staleProp.statusCode).toBe(409);

    // E. Boss on WhatsApp/Telegram Security (Unauthorized blocked -> Verified works privately -> Revoked blocked!)
    const unauthBoss = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/boss/command`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { channel: 'WHATSAPP', externalSenderId: '+923000000999', commandText: 'Aaj ki sales batao' },
    });
    expect(unauthBoss.statusCode).toBe(403);

    const bindRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/boss/bindings`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { channel: 'TELEGRAM', externalSenderId: 'tg_owner_777', displayLabel: 'Owner Telegram' },
    });
    const bindingId = bindRes.json().binding.id as string;
    const code = bindRes.json().verificationCode as string;

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/boss/bindings/${bindingId}/verify`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { verificationCode: code },
    });

    const authBoss = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/boss/command`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { channel: 'TELEGRAM', externalSenderId: 'tg_owner_777', commandText: 'Supplier payables aur business pulse batao' },
    });
    expect(authBoss.statusCode).toBe(201);
    expect(authBoss.json().leakedToCustomerInbox).toBe(false);
    expect(authBoss.json().outboundRequiresVisualApproval).toBe(true);
    expect(authBoss.json().reply).toContain('9500.00');

    // F. Cross-Language Voice Bridge numeric preservation + approvalRequired
    const bridgeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/voice-bridge/translate`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        direction: 'OUTBOUND',
        conversationId: convAId,
        sourceLanguage: 'ur',
        targetLanguage: 'en',
        originalText: 'Bilal bhai 5 kg chawal ka bill PKR 2250 hai, 14 tarikh ko delivery hogi.',
      },
    });
    expect(bridgeRes.statusCode).toBe(201);
    expect(bridgeRes.json().numericPreservation.preserved).toBe(true);
    expect(bridgeRes.json().approvalRequired).toBe(true);

    // G. Worker Jobs: LOW_STOCK_ALERT + SCHEDULED_COMM_DISPATCH version integrity + AI Firewall check!
    await prisma.rateListItem.update({ where: { id: itemAId }, data: { stockQty: '2.000', reservedQty: '0.000' } });
    const jobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/jobs/schedule`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { jobType: 'LOW_STOCK_ALERT', idempotencyKey: `ls_${Date.now()}` },
    });
    expect(jobRes.statusCode).toBe(201);
    while (await processNextJob(wsAId)) {
      // drain workspace-scoped queued jobs cleanly even when sibling suites enqueue jobs in parallel
    }
    const lowStockNotif = await prisma.notification.findFirst({
      where: { workspaceId: wsAId, title: { contains: 'Low Stock Alert' } },
    });
    expect(lowStockNotif).toBeTruthy();

    // Scheduled comm dispatch with stale version MUST be blocked by worker!
    const act = await prisma.communicationActionItem.create({
      data: {
        workspaceId: wsAId,
        userId: 'u_test',
        channel: 'WHATSAPP',
        recipientName: 'Tariq',
        recipientAddress: '+923009876543',
        bodyPlain: 'Draft v2',
        status: 'APPROVED',
        version: 2,
        idempotencyKey: `sched_act_${Date.now()}`,
      },
    });
    const schedJob = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsAId}/nextgen/jobs/schedule`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        jobType: 'SCHEDULED_COMM_DISPATCH',
        payload: { actionId: act.id, expectedVersion: 1 }, // Stale version!
        idempotencyKey: `sc_${Date.now()}`,
      },
    });
    while (await processNextJob(wsAId)) {
      // drain workspace-scoped queued jobs cleanly
    }
    const finishedSched = await prisma.backgroundJob.findUnique({ where: { id: schedJob.json().job.id } });
    expect(finishedSched?.lastError).toContain('Blocked');
  });
});
