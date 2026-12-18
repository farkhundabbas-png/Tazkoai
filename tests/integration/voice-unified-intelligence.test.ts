import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { createTazkoApp } from '../../apps/api/src/main.js';
import { getWorkspaceDayBounds, shiftDateKey, getWorkspaceTodayDateKey } from '../../apps/api/src/common/workspace-time.js';

const runIntegration = process.env.TAZKO_RUN_INTEGRATION === '1';

describe('Workspace Timezone Date Boundary Utilities (Unit)', () => {
  it('computes exact workspace-timezone day bounds and date shifts consistently', () => {
    const bounds = getWorkspaceDayBounds('Asia/Karachi', '2026-12-18');
    expect(bounds.dateKey).toBe('2026-12-18');
    // Asia/Karachi is UTC+5 -> 2026-12-18 00:00:00 PKT === 2026-12-17T19:00:00.000Z
    expect(bounds.startUtc.toISOString()).toBe('2026-12-17T19:00:00.000Z');
    expect(bounds.endUtc.toISOString()).toBe('2026-12-18T18:59:59.999Z');
    expect(shiftDateKey('2026-12-18', -1)).toBe('2026-12-17');
    expect(shiftDateKey('2026-01-01', -1)).toBe('2025-12-31');
  });
});

describe.skipIf(!runIntegration)('TAZKO Unified Voice Intelligence — 33 Mandatory Regression Scenarios (Real PostgreSQL)', () => {
  let app: NestFastifyApplication;
  let token = '';
  let workspaceId = '';
  let otherWorkspaceId = '';
  let userId = '';
  let sessionId = '';
  let bilalCustomerId = '';
  let zainabCustomerId = '';
  let bilalConvId = '';
  let zainabConvId = '';
  let sugarItemId = '';
  let outOfStockItemId = '';
  let riderId = '';
  let orderPendingNumber = '';
  let savedDraftId = '';

  const authHeaders = () => ({
    authorization: `Bearer ${token}`,
    'x-workspace-id': workspaceId,
  });

  async function voiceTurn(utterance: string, sid?: string) {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${workspaceId}/voice/turn`,
      headers: authHeaders(),
      payload: {
        utterance,
        sessionId: sid ?? sessionId,
        turnId: `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    if (!sessionId && body.sessionId) sessionId = body.sessionId;
    return body;
  }

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    // Register isolated test owner + primary workspace (aiFallbackPolicy=MANUAL, timezone=Asia/Karachi)
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: `Voice Sprint Owner ${suffix}`,
        email: `voice_sprint_${suffix}@tazko.test`,
        password: 'VoiceSprint!2026',
        workspaceName: `Al-Madina Parity Test ${suffix}`,
        mode: 'DUKAN',
      },
    });
    expect(reg.statusCode).toBe(201);
    const regData = reg.json();
    token = regData.token;
    workspaceId = regData.workspace.id;
    userId = regData.user.id;

    // Register a second isolated user/workspace to verify tenant isolation (Scenario 33)
    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: `Other Owner ${suffix}`,
        email: `other_sprint_${suffix}@tazko.test`,
        password: 'OtherSprint!2026',
        workspaceName: `Other Tenant ${suffix}`,
        mode: 'PRO',
      },
    });
    otherWorkspaceId = reg2.json().workspace.id;

    // Ensure workspace timezone = Asia/Karachi & MANUAL fallback policy
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { timezone: 'Asia/Karachi', currency: 'PKR', aiEnabled: true, aiFallbackPolicy: 'MANUAL' },
    });

    // Seed ChannelConnections (WhatsApp & Telegram in SANDBOX_MODE)
    await prisma.channelConnection.createMany({
      data: [
        { workspaceId, provider: 'WHATSAPP', displayName: 'WhatsApp Test', status: 'SANDBOX_MODE', sandboxMode: true },
        { workspaceId, provider: 'TELEGRAM', displayName: 'Telegram Test', status: 'SANDBOX_MODE', sandboxMode: true },
      ],
    });

    // Seed Customers (Bilal = highest debtor PKR 6500, Zainab = PKR 1500)
    const [bilal, zainab] = await Promise.all([
      prisma.customer.create({
        data: {
          workspaceId,
          name: 'Bilal Traders',
          phone: '+923001112233',
          khataBalance: 6500,
          creditLimit: 5000,
        },
      }),
      prisma.customer.create({
        data: {
          workspaceId,
          name: 'Zainab Ali',
          phone: '+923004445566',
          khataBalance: 1500,
          creditLimit: 5000,
        },
      }),
    ]);
    bilalCustomerId = bilal.id;
    zainabCustomerId = zainab.id;

    // Seed Conversations & Incoming Messages
    const [cBilal, cZainab] = await Promise.all([
      prisma.conversation.create({
        data: {
          workspaceId,
          customerId: bilalCustomerId,
          primaryChannel: 'WHATSAPP',
          status: 'OPEN',
          priority: 'URGENT',
          unreadCount: 1,
          lastMessagePreview: 'Bhai 10kg Sugar aur 5kg Atta bhej dein',
          lastMessageAt: new Date(),
        },
      }),
      prisma.conversation.create({
        data: {
          workspaceId,
          customerId: zainabCustomerId,
          primaryChannel: 'TELEGRAM',
          status: 'OPEN',
          priority: 'HIGH',
          unreadCount: 1,
          lastMessagePreview: 'Mera saman kab pohanchay ga?',
          lastMessageAt: new Date(),
        },
      }),
    ]);
    bilalConvId = cBilal.id;
    zainabConvId = cZainab.id;

    await prisma.message.createMany({
      data: [
        {
          workspaceId,
          conversationId: bilalConvId,
          provider: 'WHATSAPP',
          direction: 'INBOUND',
          body: 'Bhai 10kg Sugar aur 5kg Atta bhej dein',
          deliveryStatus: 'DELIVERED',
        },
        {
          workspaceId,
          conversationId: zainabConvId,
          provider: 'TELEGRAM',
          direction: 'INBOUND',
          body: 'Mera saman kab pohanchay ga?',
          deliveryStatus: 'DELIVERED',
        },
      ],
    });

    // Seed a SANDBOX_SIMULATED execution for Zainab (Scenario 29: NEVER report as real external delivery!)
    await prisma.communicationActionItem.create({
      data: {
        workspaceId,
        userId,
        channel: 'WHATSAPP',
        recipientName: 'Zainab Ali',
        recipientAddress: '+923004445566',
        bodyPlain: 'Samaan shaam tak pohanch jayega.',
        status: 'SANDBOX_SIMULATED',
        executedAt: new Date(),
        idempotencyKey: `sb_zainab_${suffix}`,
      },
    });

    // Seed a pending draft for Bilal (Scenario 32: ASR safe read-only recovery + bare "Haan" safety)
    const draft = await prisma.communicationActionItem.create({
      data: {
        workspaceId,
        userId,
        sourceConversationId: bilalConvId,
        channel: 'WHATSAPP',
        recipientName: 'Bilal Traders',
        recipientAddress: '+923001112233',
        bodyPlain: 'Assalam-o-Alaikum Bilal bhai, aapka order tayyar ho raha hai.',
        status: 'PENDING_REVIEW',
        version: 1,
        idempotencyKey: `draft_bilal_${suffix}`,
      },
    });
    savedDraftId = draft.id;

    // Seed RateListItems: Sugar (low stock, with costPrice for profit!), Cooking Oil (out of stock!)
    const [sugar, oil] = await Promise.all([
      prisma.rateListItem.create({
        data: {
          workspaceId,
          name: 'Sugar (Cheeni)',
          unit: 'kg',
          unitPrice: 180,
          costPrice: 150,
          trackInventory: true,
          stockQty: 3,
          reservedQty: 0,
          lowStockThreshold: 5,
          aliases: ['cheeni', 'shakkar'],
        },
      }),
      prisma.rateListItem.create({
        data: {
          workspaceId,
          name: 'Cooking Oil 1L',
          unit: 'L',
          unitPrice: 540,
          costPrice: 490,
          trackInventory: true,
          stockQty: 0,
          reservedQty: 0,
          lowStockThreshold: 4,
          aliases: ['tel', 'oil'],
        },
      }),
    ]);
    sugarItemId = sugar.id;
    outOfStockItemId = oil.id;

    // Seed Rider
    const rider = await prisma.rider.create({
      data: { workspaceId, name: 'Kamran Rider', phone: '+923009998877', vehicleInfo: 'CD-70' },
    });
    riderId = rider.id;

    // Seed Today's Orders + Yesterday's Order (for exact Dashboard-to-Voice parity!)
    const todayKey = getWorkspaceTodayDateKey('Asia/Karachi');
    const todayBounds = getWorkspaceDayBounds('Asia/Karachi', todayKey);
    const yesterdayKey = shiftDateKey(todayKey, -1);
    const yesterdayBounds = getWorkspaceDayBounds('Asia/Karachi', yesterdayKey);
    const todayMid = new Date(todayBounds.startUtc.getTime() + 6 * 60 * 60 * 1000);
    const yesterdayMid = new Date(yesterdayBounds.startUtc.getTime() + 6 * 60 * 60 * 1000);

    // Order 1 (Today, Delivered via Rider, PKR 1,800, cash 1,200 collected by rider, digital 600)
    await prisma.order.create({
      data: {
        workspaceId,
        orderNumber: `TZ-TODAY-${suffix.slice(0, 4)}`,
        customerId: bilalCustomerId,
        riderId,
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        subtotal: 1800,
        grandTotal: 1800,
        cashCollected: 1200,
        digitalCollected: 600,
        udhaarAdded: 0,
        createdAt: todayMid,
        deliveredAt: todayMid,
        items: {
          create: [
            { rateListItemId: sugarItemId, name: 'Sugar (Cheeni)', unit: 'kg', quantity: 10, unitPrice: 180, lineTotal: 1800 },
          ],
        },
      },
    });

    // Order 2 (Today, OUT_FOR_DELIVERY — NOT delivered yet, PKR 1,000 counter/pending)
    orderPendingNumber = `TZ-PEND-${suffix.slice(0, 4)}`;
    await prisma.order.create({
      data: {
        workspaceId,
        orderNumber: orderPendingNumber,
        customerId: zainabCustomerId,
        riderId,
        status: 'OUT_FOR_DELIVERY',
        paymentStatus: 'UNPAID',
        subtotal: 1000,
        grandTotal: 1000,
        cashCollected: 0,
        digitalCollected: 0,
        udhaarAdded: 0,
        createdAt: todayMid,
      },
    });

    // Order 3 (Yesterday, Delivered counter sale PKR 2,300)
    await prisma.order.create({
      data: {
        workspaceId,
        orderNumber: `TZ-YEST-${suffix.slice(0, 4)}`,
        customerId: bilalCustomerId,
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        subtotal: 2300,
        grandTotal: 2300,
        cashCollected: 2300,
        digitalCollected: 0,
        udhaarAdded: 0,
        createdAt: yesterdayMid,
        deliveredAt: yesterdayMid,
      },
    });

    // Cash Drawer Opening + Partial Rider Handover (Opening 5,000 + Rider Handover 500 -> Rider pending = 700, Expected Drawer = 5,500)
    await prisma.cashDrawerMovement.createMany({
      data: [
        {
          workspaceId,
          actorUserId: userId,
          movementType: 'OPENING',
          amount: 5000,
          currency: 'PKR',
          note: 'Morning opening cash',
          occurredAt: todayMid,
          idempotencyKey: `${workspaceId}:open_${suffix}`,
        },
        {
          workspaceId,
          actorUserId: userId,
          movementType: 'RIDER_HANDOVER',
          amount: 500,
          currency: 'PKR',
          note: 'Partial rider cash handover',
          occurredAt: todayMid,
          idempotencyKey: `${workspaceId}:handover_${suffix}`,
        },
      ],
    });

    // Seed Supplier with PKR 14,500 payable + overdue bill
    const sup = await prisma.supplier.create({
      data: { workspaceId, name: 'Punjab Flour Mills', currency: 'PKR', payableBalance: 14500 },
    });
    await prisma.supplierLedgerEntry.create({
      data: {
        workspaceId,
        supplierId: sup.id,
        entryType: 'INVOICE',
        amount: 14500,
        balanceAfter: 14500,
        currency: 'PKR',
        invoiceNumber: 'INV-SUP-101',
        dueDate: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        idempotencyKey: `${workspaceId}:sup_inv_${suffix}`,
      },
    });

    // Seed PaymentRecord: 1 CLAIMED_UNVERIFIED for Bilal (Scenario 19 & 30!)
    await prisma.paymentRecord.create({
      data: {
        workspaceId,
        customerId: bilalCustomerId,
        amount: 3000,
        currency: 'PKR',
        method: 'EASYPAISA',
        evidenceStatus: 'CLAIMED_UNVERIFIED',
        externalReference: 'EP-998877',
        riskScore: 45,
        riskExplanation: 'Awaiting bank/wallet corroboration',
        idempotencyKey: `${workspaceId}:pay_unver_${suffix}`,
      },
    });

    // Seed SoundboxEvent (Scenario 20)
    await prisma.soundboxEvent.create({
      data: {
        workspaceId,
        eventType: 'PAYMENT_VERIFIED',
        severity: 'SUCCESS',
        amount: 600,
        currency: 'PKR',
        customerName: 'Bilal Traders',
        title: 'Digital Payment Verified',
        spokenTextPublic: 'Aik online payment verify ho gayi hai.',
        spokenTextPrivate: 'Bilal Traders ke 600 rupay verify ho gaye hain.',
        dedupeKey: `sb_ev_${suffix}`,
      },
    });

    // Seed Quotation & Invoice (Scenario 21)
    await prisma.quotation.create({
      data: {
        workspaceId,
        quoteNumber: `QT-${suffix.slice(0, 4)}`,
        customerId: bilalCustomerId,
        status: 'SENT',
        currency: 'PKR',
        subtotal: 4500,
        grandTotal: 4500,
      },
    });
    await prisma.invoice.create({
      data: {
        workspaceId,
        invoiceNumber: `INV-${suffix.slice(0, 4)}`,
        customerId: bilalCustomerId,
        status: 'ISSUED',
        currency: 'PKR',
        subtotal: 6500,
        grandTotal: 6500,
        paidAmount: 0,
        balanceDue: 6500,
      },
    });

    // Seed Overdue Commitment (Scenario 13 & 26)
    await prisma.commitment.create({
      data: {
        workspaceId,
        customerId: bilalCustomerId,
        conversationId: bilalConvId,
        owner: 'THEIRS',
        status: 'OVERDUE',
        summary: 'Bilal promised to pay PKR 3,000 by yesterday evening',
        evidenceQuote: 'Kal shaam tak 3000 bhej doonga',
        dueAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
    });
  });

  afterAll(async () => {
    if (workspaceId) await prisma.workspace.delete({ where: { id: workspaceId } }).catch(() => {});
    if (otherWorkspaceId) await prisma.workspace.delete({ where: { id: otherWorkspaceId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await app?.close();
  });

  it('Scenarios 1–4: Natural greetings, casual non-business chat & polite acknowledgments invoke ZERO business tools', async () => {
    const s1 = await voiceTurn('Assalam-o-Alaikum');
    expect(s1.toolsExecuted).toHaveLength(0);
    expect(s1.spokenResponse.toLowerCase()).toMatch(/alaikum|hello|madad|help/);

    const s2 = await voiceTurn('Hello, how are you?');
    expect(s2.toolsExecuted).toHaveLength(0);

    const s3 = await voiceTurn('Meri car key se nahi khul rahi, battery weak lag rahi hai');
    expect(s3.toolsExecuted).toHaveLength(0);

    const s4 = await voiceTurn('Okay theek hai shukriya');
    expect(s4.toolsExecuted).toHaveLength(0);
    // Ensure pending draft was NOT executed!
    const draftStillPending = await prisma.communicationActionItem.findUnique({ where: { id: savedDraftId } });
    expect(draftStillPending?.status).toBe('PENDING_REVIEW');
  });

  it('Scenarios 5–8: Today/Yesterday/7d sales & profit achieve 100% Dashboard-to-Voice parity', async () => {
    const pulseRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${workspaceId}/nextgen/pulse`,
      headers: authHeaders(),
    });
    expect(pulseRes.statusCode).toBe(200);
    const pulse = pulseRes.json();
    expect(pulse.salesToday).toBe('2800.00'); // 1800 + 1000

    // Scenario 5: Today's sales matches Dashboard pulse.salesToday EXACTLY!
    const s5 = await voiceTurn('Aaj ki sale kitni hui?');
    expect(s5.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_daily_sales');
    expect(s5.displayResponse).toContain('2800.00');

    // Scenario 6: Follow-up "Kal ka bhi batao" uses persistent session context -> yesterday's PKR 2,300.00!
    const s6 = await voiceTurn('Kal ka bhi batao');
    expect(s6.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_daily_sales');
    expect(s6.displayResponse).toContain('2300.00');

    // Scenario 7: Last 7 days sales = 2800 + 2300 = 5100.00
    const s7 = await voiceTurn('Pichle 7 din ki sales batao');
    expect(s7.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_daily_sales');
    expect(s7.displayResponse).toContain('5100.00');

    // Scenario 8: Profit & revenue tool call returns verified gross profit where costPrice exists
    const s8 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${workspaceId}/voice/tools/execute`,
      headers: authHeaders(),
      payload: { toolName: 'get_daily_sales', arguments: { range: 'today' } },
    });
    expect(s8.statusCode).toBe(201);
    const salesToolData = s8.json().result.data;
    expect(salesToolData.grossSales).toBe(pulse.salesToday);
    // Sugar: 10 * (180 - 150) = 300.00 verified gross profit
    expect(salesToolData.profitSummary.available).toBe(true);
    expect(salesToolData.profitSummary.estimatedGrossProfit).toBe('300.00');
  });

  it('Scenarios 9–11: Cash register, rider-held cash & Shaam Ka Hisab achieve 100% parity with Finance preview', async () => {
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${workspaceId}/finance/cash-settlement/preview`,
      headers: authHeaders(),
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json();
    expect(preview.expectedCashInDrawer).toBe('5500.00');
    expect(preview.riderCashCollected).toBe('1200.00');
    expect(preview.riderCashPendingHandover).toBe('700.00');

    // Scenario 9: Cash register balance
    const s9 = await voiceTurn('Galle mein kitna cash hona chahiye?');
    expect(s9.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_cash_register_status');
    expect(s9.displayResponse).toContain(preview.expectedCashInDrawer);

    // Scenario 10: Rider-held cash
    const s10 = await voiceTurn('Rider ke paas kitna cash hai?');
    expect(s10.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_cash_register_status');
    expect(s10.displayResponse).toContain(preview.riderCashPendingHandover);

    // Scenario 11: Shaam ka hisab / Business Pulse parity
    const s11 = await voiceTurn('Business pulse batao');
    expect(s11.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_business_pulse');
    expect(s11.displayResponse).toContain('2800.00');
    expect(s11.displayResponse).toContain('5500.00');
  });

  it('Scenarios 12–18: Udhaar highest debtor, overdue promises, suppliers, low/out-of-stock, rate list & orders', async () => {
    // Scenario 12: Highest debtor & total Udhaar (6500 + 1500 = 8000)
    const s12 = await voiceTurn('Sabse zyada udhaar kis par hai?');
    expect(s12.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_outstanding_credit_balances');
    expect(s12.displayResponse).toContain('8000.00');
    expect(s12.displayResponse).toContain('Bilal Traders');

    // Scenario 13: Overdue promises via tool
    const s13 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${workspaceId}/voice/tools/execute`,
      headers: authHeaders(),
      payload: { toolName: 'get_overdue_customer_payments', arguments: {} },
    });
    expect(s13.json().result.data.overCreditLimit[0].name).toBe('Bilal Traders');

    // Scenario 14: Supplier payables (PKR 14500.00)
    const s14 = await voiceTurn('Suppliers ko kitna dena hai?');
    expect(s14.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_supplier_payables');
    expect(s14.displayResponse).toContain('14500.00');

    // Scenario 15: Low-stock items (Sugar + Cooking Oil = 2)
    const s15 = await voiceTurn('Low stock items kaunse hain?');
    expect(s15.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_inventory_status');
    expect(s15.displayResponse).toContain('Sugar');

    // Scenario 16: Out-of-stock products (Cooking Oil 1L)
    const s16 = await voiceTurn('Kaun se items out of stock hain?');
    expect(s16.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_inventory_status');
    expect(s16.displayResponse).toContain('1');

    // Scenario 17: Rate list prices
    const s17 = await voiceTurn('Rate list prices batao');
    expect(s17.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_rate_list_prices');
    expect(s17.displayResponse).toContain('180');

    // Scenario 18: Pending orders
    const s18 = await voiceTurn('Pending orders batao');
    expect(s18.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_pending_orders');
    expect(s18.displayResponse).toContain('1');
  });

  it('Scenarios 19–22: Payment Shield, Soundbox history, Quotations/Invoices & Reorder/Wasooli Radar', async () => {
    const s19 = await voiceTurn('Payment Shield mein unverified payment claims kitni hain?');
    expect(s19.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_payment_shield_status');
    expect(s19.displayResponse).toContain('1 unverified');

    const s20 = await voiceTurn('Soundbox ki recent history batao');
    expect(s20.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_soundbox_history');
    expect(s20.displayResponse).toContain('Digital Payment Verified');

    const s21 = await voiceTurn('Open quotations aur unpaid invoices batao');
    expect(s21.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_quotations_and_invoices');
    expect(s21.displayResponse).toContain('6500.00');

    const s22 = await voiceTurn('Reorder aur wasooli radar batao');
    expect(s22.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_reorder_and_wasooli_radar');
    expect(s22.toolsExecuted[0].ok).toBe(true);
  });

  it('Scenarios 23–28: Business Pro briefing, Email honesty, Connected Channels, Follow-ups, Commitments, Team & Analytics', async () => {
    // Scenario 23: Overall briefing is concise aloud (no long list of 7 disconnected channels!)
    const s23 = await voiceTurn('Aaj ke saare important messages batao');
    expect(s23.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_overall_briefing');
    expect(s23.spokenResponse).not.toMatch(/INSTAGRAM.*MESSENGER.*OUTLOOK/i);

    // Scenario 24: Email availability honesty
    const s24 = await voiceTurn('Koi email aayi hai?');
    expect(s24.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_platform_coverage');
    expect(s24.spokenResponse.toLowerCase()).toMatch(/connected nahi|not connected/);

    // Scenario 25: Connected channels status
    const s25 = await voiceTurn('Kaun se channels connected hain?');
    expect(s25.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_connected_channels_status');
    expect(s25.displayResponse).toMatch(/WHATSAPP|TELEGRAM/i);

    // Scenario 26: Follow-ups & commitments
    const s26a = await voiceTurn('Meri follow-ups batao');
    expect(s26a.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_followup_summary');
    const s26b = await voiceTurn('Meri commitments batao');
    expect(s26b.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_commitments');

    // Scenario 27: Team workload
    const s27 = await voiceTurn('Team workload batao');
    expect(s27.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_team_workload');

    // Scenario 28: Communication analytics
    const s28 = await voiceTurn('Communication analytics report batao');
    expect(s28.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('get_communication_analytics');
  });

  it('Scenarios 29–31: Factual Verification & Anti-Hallucination (Sandbox Delivery, Unverified Payment, Undelivered Order)', async () => {
    // Scenario 29: User claims "Zainab ko maine asli WhatsApp par message bheja tha" -> DB has ONLY SANDBOX_SIMULATED!
    const s29 = await voiceTurn('Zainab ko maine asli WhatsApp par message bheja tha');
    expect(s29.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('verify_business_claim');
    expect(s29.spokenResponse.toLowerCase()).toMatch(/test mode|asli whatsapp par nahi|not delivered/);

    // Scenario 30: User claims "Bilal ki payment aa gayi thi" -> DB has ONLY CLAIMED_UNVERIFIED!
    const s30 = await voiceTurn('Bilal ki payment aa gayi thi');
    expect(s30.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('verify_business_claim');
    expect(s30.spokenResponse.toLowerCase()).toMatch(/unverified|tasdeeq nahi|not confirmed/);

    // Scenario 31: User claims "Zainab ka order deliver ho gaya tha" -> DB order is OUT_FOR_DELIVERY!
    const s31 = await voiceTurn('Zainab ka order deliver ho gaya tha');
    expect(s31.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('verify_business_claim');
    expect(s31.spokenResponse.toLowerCase()).toMatch(/abhi deliver nahi|not delivered|out for delivery/);
  });

  it('Scenario 32: Safe Read-Only ASR Misrecognition Recovery ("craft" -> "draft", "So no" -> "sunao") + Zero Auto-Send on Bare "Haan"', async () => {
    const s32a = await voiceTurn('Mujhe craft sunao');
    expect(s32a.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('read_draft');
    expect(s32a.spokenResponse).toContain('order tayyar ho raha hai');

    const s32b = await voiceTurn('So no');
    expect(s32b.toolsExecuted.map((t: { toolName: string }) => t.toolName)).toContain('read_draft');

    // Bare "Haan" MUST NEVER execute the draft!
    const s32c = await voiceTurn('Haan');
    expect(s32c.toolsExecuted).toHaveLength(0);
    const stillPending = await prisma.communicationActionItem.findUnique({ where: { id: savedDraftId } });
    expect(stillPending?.status).toBe('PENDING_REVIEW');
  });

  it('Scenario 33: Provider Consistency Diagnostic Metadata & Strict Cross-Workspace Tenant Isolation', async () => {
    const s33 = await voiceTurn('Business pulse batao');
    expect(s33.diagnosticMetadata).toBeDefined();
    expect(typeof s33.diagnosticMetadata.requestedProvider).toBe('string');
    expect(s33.diagnosticMetadata.fallbackTriggered).toBe(false);

    // Cross-workspace access MUST be denied with 403
    const crossRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${otherWorkspaceId}/voice/turn`,
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': otherWorkspaceId },
      payload: { utterance: 'Aaj ki sale kitni hui?' },
    });
    expect(crossRes.statusCode).toBe(403);
  });
});
