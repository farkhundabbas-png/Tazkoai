import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { calculateOrderTotals, matchOrderTextToRateList } from '@tazko/commerce';
import { getConnector } from '@tazko/connectors';
import { prisma } from '@tazko/database';
import { decryptSecret, generateSecureToken, hashToken } from '@tazko/security';
import { hasPermission, roundMoney, type WorkspaceRole } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { resolveWorkspaceDateRange } from '../../common/workspace-time.js';
import { BusinessAnalyticsService } from '../analytics/business-analytics.service.js';
import { CalendarService } from '../executive-mail/calendar.service.js';
import { ExecutiveMailService } from '../executive-mail/executive-mail.service.js';

const ENC_KEY = () => process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export interface VoiceToolContext {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  sessionId?: string;
}

export interface VoiceToolResult {
  toolName: string;
  kind: 'READ_ONLY' | 'PROPOSED_ACTION';
  ok: boolean;
  data?: unknown;
  proposedAction?: {
    id: string;
    toolName: string;
    title: string;
    summary: string;
    targetChannel: string | null;
    targetRecipient: string | null;
    payload: Record<string, unknown>;
    status: string;
  };
  error?: string;
}

export const BUSINESS_VOICE_TOOL_SCHEMAS: Array<{
  type: 'function';
  name: string;
  kind: 'READ_ONLY' | 'PROPOSED_ACTION';
  description: string;
  parameters: Record<string, unknown>;
}> = [
  // ---- 14 READ-ONLY TOOLS ----
  {
    type: 'function',
    name: 'get_daily_business_summary',
    kind: 'READ_ONLY',
    description: 'Get today business overview: orders, sales, unread conversations, overdue commitments, and confirmed Khata receivables.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'get_unread_conversations',
    kind: 'READ_ONLY',
    description: 'List unread AI-accessible customer conversations with sender name, channel, and preview.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'get_important_customer_messages',
    kind: 'READ_ONLY',
    description: 'List urgent or high-priority customer messages requiring immediate attention.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'get_pending_replies',
    kind: 'READ_ONLY',
    description: 'List open customer conversations whose latest message is inbound and awaiting a reply.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'get_customer_profile',
    kind: 'READ_ONLY',
    description: 'Look up an authorized customer by name or phone to view phone, address, Khata balance, and recent orders.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    type: 'function',
    name: 'get_pending_orders',
    kind: 'READ_ONLY',
    description: 'List pending, confirmed, or out-for-delivery orders with deterministic totals.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'get_delivery_status',
    kind: 'READ_ONLY',
    description: 'Check delivery status and assigned rider for an order number or customer name.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_daily_sales',
    kind: 'READ_ONLY',
    description: 'Compute deterministic sales, revenue, payment breakdown, and verified gross profit for today, yesterday, 7d, 30d, or custom dates.',
    parameters: {
      type: 'object',
      properties: {
        range: { type: 'string', description: 'today | yesterday | 7d | 30d | custom | YYYY-MM-DD' },
        from: { type: 'string', description: 'Optional YYYY-MM-DD start date' },
        to: { type: 'string', description: 'Optional YYYY-MM-DD end date' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_cash_register_status',
    kind: 'READ_ONLY',
    description: 'Get cash register / counter balance, opening cash, rider-held cash, pending rider cash handovers, expected closing cash (Shaam Ka Hisab), and recent closings.',
    parameters: { type: 'object', properties: { date: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_inventory_status',
    kind: 'READ_ONLY',
    description: 'Check product inventory, low-stock items, out-of-stock items, and available stock quantities.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        filter: { type: 'string', enum: ['ALL', 'LOW_STOCK', 'OUT_OF_STOCK'] },
      },
    },
  },
  {
    type: 'function',
    name: 'get_supplier_payables',
    kind: 'READ_ONLY',
    description: 'Check supplier balances, multi-currency payables, and overdue supplier bills.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_payment_shield_status',
    kind: 'READ_ONLY',
    description: 'Check Payment Shield proofs: verified bank payments vs unverified customer claims vs suspicious receipts.',
    parameters: { type: 'object', properties: { customerQuery: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_soundbox_history',
    kind: 'READ_ONLY',
    description: 'Check recent TAZKO AI Soundbox verified transaction announcements and privacy settings.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'get_quotations_and_invoices',
    kind: 'READ_ONLY',
    description: 'Check open quotations, issued or partially-paid invoices, and unpaid invoice balances.',
    parameters: { type: 'object', properties: { customerQuery: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_reorder_and_wasooli_radar',
    kind: 'READ_ONLY',
    description: 'Get Predictive Reorder Radar customer restock opportunities and Smart Wasooli collection timing recommendations.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_followup_summary',
    kind: 'READ_ONLY',
    description: 'Get Follow-Up Deck items: customers awaiting replies, overdue promises, and pending follow-ups.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_connected_channels_status',
    kind: 'READ_ONLY',
    description: 'List all messaging and email channels with exact live, test/sandbox, disconnected, or approval-gated status.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_communication_analytics',
    kind: 'READ_ONLY',
    description: 'Get communication reports and analytics: incoming vs outgoing vs sandbox messages by channel and unread/draft metrics.',
    parameters: { type: 'object', properties: { range: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'verify_business_claim',
    kind: 'READ_ONLY',
    description: 'Verify factual assertions about whether a message was actually sent externally, whether a payment was verified, or whether an order was delivered.',
    parameters: {
      type: 'object',
      properties: {
        claimType: { type: 'string', enum: ['MESSAGE_DELIVERY', 'PAYMENT_RECEIVED', 'ORDER_DELIVERY'] },
        customerName: { type: 'string' },
        channel: { type: 'string' },
        orderNumber: { type: 'string' },
        amount: { type: 'number' },
      },
      required: ['claimType'],
    },
  },
  // ---- 10 EXECUTIVE PERSONAL MAIL & CALENDAR VOICE TOOLS ----
  {
    type: 'function',
    name: 'get_calendar_schedule',
    kind: 'READ_ONLY',
    description: 'Check today, tomorrow, or next 7 days calendar meetings and pending meeting proposals.',
    parameters: { type: 'object', properties: { range: { type: 'string', enum: ['today', 'tomorrow', '7d'] }, date: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'find_free_meeting_slots',
    kind: 'READ_ONLY',
    description: 'Check free/busy availability and find open meeting slots within working hours in the user timezone.',
    parameters: { type: 'object', properties: { date: { type: 'string' }, durationMinutes: { type: 'number' }, timezone: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'propose_meeting_invite',
    kind: 'PROPOSED_ACTION',
    description: 'Propose a calendar meeting invite for explicit user approval (NEVER auto-books without approval).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        attendeeEmail: { type: 'string' },
        attendeeName: { type: 'string' },
        startAt: { type: 'string' },
        endAt: { type: 'string' },
        timezone: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    type: 'function',
    name: 'get_pre_meeting_briefing',
    kind: 'READ_ONLY',
    description: 'Prepare a pre-meeting briefing for the next or named meeting combining authorized emails, chats, and commitments.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_waiting_on_radar',
    kind: 'READ_ONLY',
    description: 'List people/emails you are waiting on a reply from and overdue follow-ups.',
    parameters: { type: 'object', properties: { slaHours: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'ask_attachment_xray',
    kind: 'READ_ONLY',
    description: 'Answer grounded questions about PDF/document/contract email attachments with verbatim citations.',
    parameters: { type: 'object', properties: { filenameQuery: { type: 'string' }, question: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_thread_three_line_summary',
    kind: 'READ_ONLY',
    description: 'Generate a 3-line executive email thread summary: Action Needed, Key Decisions, and Open Questions.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_personal_vault',
    kind: 'READ_ONLY',
    description: 'List private Travel, Bookings, Subscriptions, and Bills extracted from authorized emails.',
    parameters: { type: 'object', properties: { category: { type: 'string', enum: ['ALL', 'TRAVEL', 'BOOKING', 'SUBSCRIPTION', 'BILL'] } } },
  },
  {
    type: 'function',
    name: 'get_contact_relationship_memory',
    kind: 'READ_ONLY',
    description: 'Retrieve authorized cross-channel history (emails, chats, commitments, orders) for a specific person.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    type: 'function',
    name: 'get_sender_screener_and_security',
    kind: 'READ_ONLY',
    description: 'Check first-time sender gatekeeper queue, noise newsletters, impersonation risks, and suspicious bank-change alerts.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_outstanding_credit_balances',
    kind: 'READ_ONLY',
    description: 'List confirmed outstanding Udhaar Khata balances and total receivable.',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    type: 'function',
    name: 'get_overdue_customer_payments',
    kind: 'READ_ONLY',
    description: 'List customers over their credit limit or with overdue payment commitments.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_commitments',
    kind: 'READ_ONLY',
    description: 'List upcoming and overdue commitments/promises with evidence quotes.',
    parameters: { type: 'object', properties: { status: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'search_knowledge_base',
    kind: 'READ_ONLY',
    description: 'Search the workspace Knowledge Base for policies, FAQs, or delivery rules.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    type: 'function',
    name: 'get_rate_list_prices',
    kind: 'READ_ONLY',
    description: 'Get actual active workspace Rate List products and deterministic unit prices.',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    type: 'function',
    name: 'get_team_workload',
    kind: 'READ_ONLY',
    description: 'Check team members and open assigned conversation workload.',
    parameters: { type: 'object', properties: {} },
  },

  // ---- 10 PROPOSED-ACTION TOOLS (EXPLICIT CONFIRMATION REQUIRED) ----
  {
    type: 'function',
    name: 'draft_customer_reply',
    kind: 'PROPOSED_ACTION',
    description: 'Prepare a reply to a customer conversation for explicit user confirmation before sending.',
    parameters: {
      type: 'object',
      properties: { customerQuery: { type: 'string' }, message: { type: 'string' } },
      required: ['customerQuery', 'message'],
    },
  },
  {
    type: 'function',
    name: 'prepare_whatsapp_message',
    kind: 'PROPOSED_ACTION',
    description: 'Resolve customer, validate WhatsApp channel, and prepare an outbound WhatsApp message requiring explicit approval.',
    parameters: {
      type: 'object',
      properties: { customerQuery: { type: 'string' }, message: { type: 'string' } },
      required: ['customerQuery', 'message'],
    },
  },
  {
    type: 'function',
    name: 'prepare_telegram_message',
    kind: 'PROPOSED_ACTION',
    description: 'Resolve customer, validate Telegram channel, and prepare an outbound Telegram message requiring explicit approval.',
    parameters: {
      type: 'object',
      properties: { customerQuery: { type: 'string' }, message: { type: 'string' } },
      required: ['customerQuery', 'message'],
    },
  },
  {
    type: 'function',
    name: 'create_draft_order',
    kind: 'PROPOSED_ACTION',
    description: 'Match items strictly against workspace Rate List using deterministic decimal pricing and propose a draft order for approval.',
    parameters: {
      type: 'object',
      properties: { customerQuery: { type: 'string' }, orderText: { type: 'string' }, deliveryFee: { type: 'number' } },
      required: ['customerQuery', 'orderText'],
    },
  },
  {
    type: 'function',
    name: 'prepare_invoice',
    kind: 'PROPOSED_ACTION',
    description: 'Prepare a Bill Parchi / invoice preview for an order and propose sending or sharing upon approval.',
    parameters: { type: 'object', properties: { orderQuery: { type: 'string' } }, required: ['orderQuery'] },
  },
  {
    type: 'function',
    name: 'prepare_payment_reminder',
    kind: 'PROPOSED_ACTION',
    description: 'Prepare a Polite AI Wasooli payment reminder for a customer with confirmed Khata balance (approval required).',
    parameters: {
      type: 'object',
      properties: { customerQuery: { type: 'string' }, language: { type: 'string' } },
      required: ['customerQuery'],
    },
  },
  {
    type: 'function',
    name: 'propose_rate_list_update',
    kind: 'PROPOSED_ACTION',
    description: 'Propose updating a Rate List product price with explicit owner confirmation.',
    parameters: {
      type: 'object',
      properties: { itemQuery: { type: 'string' }, newPrice: { type: 'number' } },
      required: ['itemQuery', 'newPrice'],
    },
  },
  {
    type: 'function',
    name: 'propose_khata_entry',
    kind: 'PROPOSED_ACTION',
    description: 'Propose a Udhaar Khata payment collection or credit sale entry for explicit confirmation.',
    parameters: {
      type: 'object',
      properties: {
        customerQuery: { type: 'string' },
        type: { type: 'string', enum: ['PAYMENT_COLLECTION', 'CREDIT_SALE'] },
        amount: { type: 'number' },
        note: { type: 'string' },
      },
      required: ['customerQuery', 'type', 'amount'],
    },
  },
  {
    type: 'function',
    name: 'prepare_rider_assignment',
    kind: 'PROPOSED_ACTION',
    description: 'Prepare assigning an active rider and generating a scoped expiring delivery portal link upon confirmation.',
    parameters: {
      type: 'object',
      properties: { orderQuery: { type: 'string' }, riderQuery: { type: 'string' } },
      required: ['orderQuery'],
    },
  },
  {
    type: 'function',
    name: 'create_follow_up_reminder',
    kind: 'PROPOSED_ACTION',
    description: 'Prepare a Commitment Radar follow-up reminder for explicit confirmation.',
    parameters: {
      type: 'object',
      properties: { customerQuery: { type: 'string' }, summary: { type: 'string' }, owner: { type: 'string', enum: ['MINE', 'THEIRS'] } },
      required: ['customerQuery', 'summary'],
    },
  },
];

@Injectable()
export class VoiceToolsService {
  constructor(
    @Inject(BusinessAnalyticsService) private readonly analytics: BusinessAnalyticsService,
    @Inject(CalendarService) private readonly calendar: CalendarService,
    @Inject(ExecutiveMailService) private readonly execMail: ExecutiveMailService,
  ) {}

  private assertPerm(role: WorkspaceRole, perm: Parameters<typeof hasPermission>[1]) {
    if (!hasPermission(role, perm)) {
      throw new ForbiddenException(`Role ${role} lacks required permission "${perm}" for this voice tool.`);
    }
  }

  private async resolveSingleCustomer(workspaceId: string, query: string) {
    const q = query.trim();
    const matches = await prisma.customer.findMany({
      where: {
        workspaceId,
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q, mode: 'insensitive' } },
        ],
      },
      include: { identities: true, conversations: { orderBy: { lastMessageAt: 'desc' }, take: 3 } },
      take: 6,
    });
    if (matches.length === 0) {
      return { ok: false as const, error: `No customer matching "${q}" found in this workspace.` };
    }
    const exact = matches.find((c) => c.name.toLowerCase() === q.toLowerCase());
    if (exact) return { ok: true as const, customer: exact };
    if (matches.length > 1) {
      return {
        ok: false as const,
        error: `Ambiguous customer "${q}" — matches: ${matches.map((m) => m.name).join(', ')}. Please specify the exact full name.`,
        candidates: matches.map((m) => ({ id: m.id, name: m.name, phone: m.phone })),
      };
    }
    return { ok: true as const, customer: matches[0]! };
  }

  async executeTool(ctx: VoiceToolContext, toolName: string, rawArgs: Record<string, unknown> = {}): Promise<VoiceToolResult> {
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId } });
    if (!ws.aiEnabled) {
      throw new ForbiddenException('Workspace AI processing is disabled by AI Firewall');
    }

    const lockedConvs = await prisma.conversation.findMany({
      where: { workspaceId: ctx.workspaceId, aiFirewallLocked: true },
      select: { id: true },
    });
    const lockedIds = lockedConvs.map((c) => c.id);

    // =========================================================================
    // READ-ONLY TOOLS
    // =========================================================================
    switch (toolName) {
      case 'get_daily_business_summary': {
        this.assertPerm(ctx.role, 'inbox:read');
        const [pulse, openConvs, overdueCommitments, activeDebtorsCount] = await Promise.all([
          this.analytics.getBusinessPulse(ctx.workspaceId),
          prisma.conversation.count({ where: { workspaceId: ctx.workspaceId, aiFirewallLocked: false, status: { in: ['OPEN', 'PENDING'] } } }),
          prisma.commitment.count({ where: { workspaceId: ctx.workspaceId, status: 'OVERDUE' } }),
          prisma.customer.count({ where: { workspaceId: ctx.workspaceId, khataBalance: { gt: 0 } } }),
        ]);
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            workspaceName: pulse.workspaceName,
            currency: pulse.currency,
            timezone: pulse.timezone,
            dateKey: pulse.dateKey,
            unreadConversations: pulse.unreadConversationsCount,
            openConversations: openConvs,
            todayOrdersCount: pulse.ordersTodayCount,
            todaySalesTotal: pulse.salesToday,
            cashReceiptsToday: pulse.cashReceiptsToday,
            digitalReceiptsToday: pulse.digitalReceiptsToday,
            verifiedPaymentsToday: pulse.verifiedPaymentsToday,
            unverifiedPaymentClaimsCount: pulse.unverifiedPaymentClaimsCount,
            cashInDrawerExpected: pulse.cashInDrawerExpected,
            riderCashCollectedToday: pulse.riderCashCollectedToday,
            riderCashPendingHandover: pulse.riderCashPendingHandover,
            pendingOrdersCount: pulse.pendingOrdersCount,
            overdueDeliveriesCount: pulse.overdueDeliveriesCount,
            outstandingKhataTotal: pulse.pendingCustomerUdhaar,
            highestDebtor: pulse.highestDebtor,
            activeDebtorsCount,
            supplierPayablesByCurrency: pulse.supplierPayablesByCurrency,
            lowStockCount: pulse.lowStockCount,
            outOfStockCount: pulse.outOfStockCount,
            overdueCommitments,
          },
        };
      }

      case 'get_unread_conversations': {
        this.assertPerm(ctx.role, 'inbox:read');
        const limit = Math.min(15, Number(rawArgs.limit ?? 8) || 8);
        const convs = await prisma.conversation.findMany({
          where: { workspaceId: ctx.workspaceId, aiFirewallLocked: false, unreadCount: { gt: 0 } },
          include: { customer: { select: { id: true, name: true, phone: true } } },
          orderBy: { lastMessageAt: 'desc' },
          take: limit,
        });
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: convs.map((c) => ({
            conversationId: c.id,
            customerName: c.customer.name,
            channel: c.primaryChannel,
            unreadCount: c.unreadCount,
            priority: c.priority,
            preview: c.lastMessagePreview,
            lastMessageAt: c.lastMessageAt,
          })),
        };
      }

      case 'get_important_customer_messages': {
        this.assertPerm(ctx.role, 'inbox:read');
        const limit = Math.min(15, Number(rawArgs.limit ?? 8) || 8);
        const convs = await prisma.conversation.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            aiFirewallLocked: false,
            OR: [{ priority: { in: ['URGENT', 'HIGH'] } }, { unreadCount: { gt: 0 } }],
          },
          include: {
            customer: { select: { name: true, khataBalance: true } },
            messages: { where: { direction: 'INBOUND' }, orderBy: { createdAt: 'desc' }, take: 1 },
          },
          orderBy: [{ priority: 'desc' }, { lastMessageAt: 'desc' }],
          take: limit,
        });
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: convs.map((c) => ({
            conversationId: c.id,
            customerName: c.customer.name,
            channel: c.primaryChannel,
            priority: c.priority,
            latestInbound: c.messages[0]?.transcript ?? c.messages[0]?.body ?? c.lastMessagePreview,
            khataBalance: c.customer.khataBalance.toString(),
          })),
        };
      }

      case 'get_pending_replies': {
        this.assertPerm(ctx.role, 'inbox:read');
        const convs = await prisma.conversation.findMany({
          where: { workspaceId: ctx.workspaceId, aiFirewallLocked: false, status: { in: ['OPEN', 'PENDING'] } },
          include: {
            customer: { select: { name: true } },
            messages: { where: { direction: { in: ['INBOUND', 'OUTBOUND'] } }, orderBy: { createdAt: 'desc' }, take: 1 },
          },
          orderBy: { lastMessageAt: 'asc' },
          take: 15,
        });
        const awaiting = convs.filter((c) => c.messages[0]?.direction === 'INBOUND');
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: awaiting.map((c) => ({
            conversationId: c.id,
            customerName: c.customer.name,
            channel: c.primaryChannel,
            lastInboundMessage: c.messages[0]?.body ?? c.lastMessagePreview,
            waitingSince: c.lastMessageAt,
          })),
        };
      }

      case 'get_customer_profile': {
        this.assertPerm(ctx.role, 'inbox:read');
        const q = String(rawArgs.query ?? '').trim();
        if (!q) return { toolName, kind: 'READ_ONLY', ok: false, error: 'Customer name or phone query is required' };
        const resolved = await this.resolveSingleCustomer(ctx.workspaceId, q);
        if (!resolved.ok) return { toolName, kind: 'READ_ONLY', ok: false, error: resolved.error, data: resolved.candidates };
        const orders = await prisma.order.findMany({
          where: { workspaceId: ctx.workspaceId, customerId: resolved.customer.id },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { orderNumber: true, status: true, grandTotal: true, paymentStatus: true, createdAt: true },
        });
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            id: resolved.customer.id,
            name: resolved.customer.name,
            phone: resolved.customer.phone,
            savedAddress: resolved.customer.savedAddress,
            khataBalance: resolved.customer.khataBalance.toString(),
            creditLimit: resolved.customer.creditLimit.toString(),
            currency: ws.currency,
            channels: resolved.customer.identities.map((i) => ({ provider: i.provider, externalUserId: i.externalUserId })),
            recentOrders: orders,
          },
        };
      }

      case 'get_pending_orders': {
        this.assertPerm(ctx.role, 'orders:read');
        const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const orders = await prisma.order.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY_FOR_DISPATCH', 'ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] },
            ...(lockedIds.length > 0 ? { OR: [{ sourceConversationId: null }, { sourceConversationId: { notIn: lockedIds } }] } : {}),
          },
          include: { customer: { select: { name: true, phone: true } }, rider: { select: { name: true } }, items: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        });
        const mapped = orders.map((o) => ({
          orderNumber: o.orderNumber,
          customerName: o.customer.name,
          sourceChannel: o.sourceChannel,
          status: o.status,
          paymentStatus: o.paymentStatus,
          grandTotal: `${o.currency} ${roundMoney(o.grandTotal.toString())}`,
          rider: o.rider?.name ?? 'Unassigned',
          itemsCount: o.items.length,
          isOverdueDelivery: o.createdAt < cutoff24h,
          createdAt: o.createdAt,
        }));
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            pendingCount: mapped.length,
            overdueDeliveriesCount: mapped.filter((o) => o.isOverdueDelivery).length,
            publicShopOrdersCount: mapped.filter((o) => o.sourceChannel === 'WEBCHAT').length,
            orders: mapped,
          },
        };
      }

      case 'get_delivery_status': {
        this.assertPerm(ctx.role, 'orders:read');
        const q = String(rawArgs.query ?? '').trim();
        const orders = await prisma.order.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            ...(q
              ? {
                  OR: [
                    { orderNumber: { contains: q, mode: 'insensitive' } },
                    { customer: { name: { contains: q, mode: 'insensitive' } } },
                  ],
                }
              : {}),
          },
          include: { customer: { select: { name: true } }, rider: { select: { name: true, phone: true } } },
          orderBy: { updatedAt: 'desc' },
          take: 8,
        });
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: orders.map((o) => ({
            orderNumber: o.orderNumber,
            customerName: o.customer.name,
            status: o.status,
            riderName: o.rider?.name ?? 'Unassigned',
            grandTotal: `${o.currency} ${o.grandTotal.toString()}`,
            cashCollected: o.cashCollected.toString(),
            udhaarAdded: o.udhaarAdded.toString(),
            deliveredAt: o.deliveredAt,
          })),
        };
      }

      case 'get_daily_sales': {
        this.assertPerm(ctx.role, 'orders:read');
        const range = typeof rawArgs.range === 'string' ? rawArgs.range : 'today';
        const from = typeof rawArgs.from === 'string' ? rawArgs.from : undefined;
        const to = typeof rawArgs.to === 'string' ? rawArgs.to : undefined;
        const summary = await this.analytics.getSalesAndRevenueSummary(ctx.workspaceId, range, from, to);
        return { toolName, kind: 'READ_ONLY', ok: true, data: summary };
      }

      case 'get_outstanding_credit_balances': {
        this.assertPerm(ctx.role, 'khata:read');
        const [customers, totalAgg, paymentPromises, recentPartials] = await Promise.all([
          prisma.customer.findMany({
            where: { workspaceId: ctx.workspaceId, khataBalance: { gt: 0 } },
            orderBy: { khataBalance: 'desc' },
            take: 15,
          }),
          prisma.customer.aggregate({
            where: { workspaceId: ctx.workspaceId, khataBalance: { gt: 0 } },
            _sum: { khataBalance: true },
            _count: true,
          }),
          prisma.commitment.findMany({
            where: { workspaceId: ctx.workspaceId, owner: 'THEIRS', status: { in: ['UPCOMING', 'OVERDUE', 'PENDING_CONFIRMATION'] } },
            include: { customer: { select: { name: true, khataBalance: true } } },
            orderBy: { dueAt: 'asc' },
            take: 8,
          }),
          prisma.khataTransaction.findMany({
            where: { workspaceId: ctx.workspaceId, type: 'PAYMENT_COLLECTION' },
            include: { customer: { select: { name: true, khataBalance: true } } },
            orderBy: { createdAt: 'desc' },
            take: 6,
          }),
        ]);
        const total = new Decimal(totalAgg._sum.khataBalance?.toString() ?? '0');
        const highest = customers[0]
          ? { name: customers[0].name, phone: customers[0].phone, khataBalance: roundMoney(customers[0].khataBalance.toString()) }
          : null;
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            currency: ws.currency,
            totalReceivable: roundMoney(total),
            debtorsCount: totalAgg._count,
            highestDebtor: highest,
            customers: customers.map((c) => ({
              name: c.name,
              phone: c.phone,
              khataBalance: roundMoney(c.khataBalance.toString()),
              creditLimit: roundMoney(c.creditLimit.toString()),
              overLimit: Number(c.creditLimit) > 0 && Number(c.khataBalance) > Number(c.creditLimit),
            })),
            paymentPromises: paymentPromises.map((p) => ({
              customerName: p.customer.name,
              summary: p.summary,
              status: p.status,
              dueAt: p.dueAt,
            })),
            recentPartialPayments: recentPartials.map((t) => ({
              customerName: t.customer.name,
              amount: roundMoney(new Decimal(t.amount.toString()).abs()),
              remainingBalance: roundMoney(t.customer.khataBalance.toString()),
              createdAt: t.createdAt,
            })),
          },
        };
      }

      case 'get_overdue_customer_payments': {
        this.assertPerm(ctx.role, 'khata:read');
        const [debtors, overdueCommitments] = await Promise.all([
          prisma.customer.findMany({ where: { workspaceId: ctx.workspaceId, khataBalance: { gt: 0 } }, orderBy: { khataBalance: 'desc' } }),
          prisma.commitment.findMany({
            where: { workspaceId: ctx.workspaceId, status: 'OVERDUE' },
            include: { customer: { select: { name: true, khataBalance: true } } },
          }),
        ]);
        const overLimit = debtors.filter((c) => Number(c.creditLimit) > 0 && Number(c.khataBalance) > Number(c.creditLimit));
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            currency: ws.currency,
            overCreditLimit: overLimit.map((c) => ({ name: c.name, balance: c.khataBalance.toString(), limit: c.creditLimit.toString() })),
            overduePaymentCommitments: overdueCommitments.map((cm) => ({
              customerName: cm.customer.name,
              summary: cm.summary,
              khataBalance: cm.customer.khataBalance.toString(),
              dueAt: cm.dueAt,
            })),
          },
        };
      }

      case 'get_commitments': {
        this.assertPerm(ctx.role, 'inbox:read');
        const commitments = await prisma.commitment.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            status: { in: ['UPCOMING', 'OVERDUE', 'PENDING_CONFIRMATION'] },
            ...(lockedIds.length > 0 ? { OR: [{ conversationId: null }, { conversationId: { notIn: lockedIds } }] } : {}),
          },
          include: { customer: { select: { name: true } } },
          orderBy: { dueAt: 'asc' },
          take: 15,
        });
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: commitments.map((c) => ({
            id: c.id,
            customerName: c.customer.name,
            owner: c.owner,
            status: c.status,
            summary: c.summary,
            evidenceQuote: c.evidenceQuote,
            dueAt: c.dueAt,
          })),
        };
      }

      case 'search_knowledge_base': {
        this.assertPerm(ctx.role, 'ai:use');
        const q = String(rawArgs.query ?? '').trim().toLowerCase();
        const docs = await prisma.knowledgeDoc.findMany({
          where: { workspaceId: ctx.workspaceId },
          include: { chunks: { take: 5 } },
          take: 25,
        });
        const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
        const matches = docs
          .map((d) => {
            const hay = `${d.title} ${d.content}`.toLowerCase();
            const hits = tokens.filter((t) => hay.includes(t)).length;
            return { docId: d.id, title: d.title, sourceType: d.sourceType, excerpt: d.content.slice(0, 320), score: tokens.length ? hits / tokens.length : 0.1 };
          })
          .filter((m) => m.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 4);
        return { toolName, kind: 'READ_ONLY', ok: true, data: matches };
      }

      case 'get_rate_list_prices': {
        this.assertPerm(ctx.role, 'orders:read');
        const q = String(rawArgs.query ?? '').trim().toLowerCase();
        const items = await prisma.rateListItem.findMany({ where: { workspaceId: ctx.workspaceId, active: true }, orderBy: { name: 'asc' } });
        const filtered = q
          ? items.filter((i) => i.name.toLowerCase().includes(q) || i.aliases.some((a) => a.toLowerCase().includes(q)))
          : items;
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            currency: ws.currency,
            items: (filtered.length > 0 ? filtered : items).slice(0, 20).map((i) => ({
              id: i.id,
              name: i.name,
              unit: i.unit,
              unitPrice: i.unitPrice.toString(),
              aliases: i.aliases,
            })),
          },
        };
      }

      case 'get_team_workload': {
        this.assertPerm(ctx.role, 'inbox:read');
        const members = await prisma.workspaceMembership.findMany({
          where: { workspaceId: ctx.workspaceId },
          include: { user: { select: { id: true, name: true, email: true } } },
        });
        const openCounts = await prisma.conversation.groupBy({
          by: ['assignedAgentId'],
          where: { workspaceId: ctx.workspaceId, status: { in: ['OPEN', 'PENDING'] } },
          _count: true,
        });
        const countMap = new Map(openCounts.map((c) => [c.assignedAgentId, c._count]));
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: members.map((m) => ({
            name: m.user.name,
            role: m.role,
            openAssignedConversations: countMap.get(m.user.id) ?? 0,
          })),
        };
      }

      case 'get_cash_register_status': {
        this.assertPerm(ctx.role, 'khata:read');
        const dateKey = typeof rawArgs.date === 'string' ? rawArgs.date : undefined;
        const data = await this.analytics.getCashRegisterAndRiderStatus(ctx.workspaceId, dateKey);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_inventory_status': {
        this.assertPerm(ctx.role, 'orders:read');
        const query = typeof rawArgs.query === 'string' ? rawArgs.query : undefined;
        const rawFilter = typeof rawArgs.filter === 'string' ? rawArgs.filter.toUpperCase() : 'ALL';
        const filter = rawFilter === 'LOW_STOCK' || rawFilter === 'OUT_OF_STOCK' ? rawFilter : 'ALL';
        const data = await this.analytics.getInventoryStatus(ctx.workspaceId, query, filter);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_supplier_payables': {
        this.assertPerm(ctx.role, 'khata:read');
        const query = typeof rawArgs.query === 'string' ? rawArgs.query : undefined;
        const data = await this.analytics.getSupplierPayablesSummary(ctx.workspaceId, query);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_payment_shield_status': {
        this.assertPerm(ctx.role, 'khata:read');
        const customerQuery = typeof rawArgs.customerQuery === 'string' ? rawArgs.customerQuery : undefined;
        const data = await this.analytics.getPaymentShieldSummary(ctx.workspaceId, customerQuery);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_soundbox_history': {
        this.assertPerm(ctx.role, 'khata:read');
        const limit = typeof rawArgs.limit === 'number' ? rawArgs.limit : 10;
        const data = await this.analytics.getSoundboxHistory(ctx.workspaceId, limit);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_quotations_and_invoices': {
        this.assertPerm(ctx.role, 'orders:read');
        const customerQuery = typeof rawArgs.customerQuery === 'string' ? rawArgs.customerQuery : undefined;
        const data = await this.analytics.getQuotationsAndInvoicesSummary(ctx.workspaceId, customerQuery);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_reorder_and_wasooli_radar': {
        this.assertPerm(ctx.role, 'khata:read');
        const [reorder, wasooli] = await Promise.all([
          this.analytics.getReorderRadar(ctx.workspaceId),
          this.analytics.getSmartWasooliRadar(ctx.workspaceId),
        ]);
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            reorderOpportunitiesCount: reorder.opportunities.length,
            reorderOpportunities: reorder.opportunities.slice(0, 8),
            wasooliCandidatesCount: wasooli.candidates.length,
            wasooliCandidates: wasooli.candidates.slice(0, 8),
          },
        };
      }

      case 'get_followup_summary': {
        this.assertPerm(ctx.role, 'inbox:read');
        const [openConvs, overdueCommitments, pendingDrafts] = await Promise.all([
          prisma.conversation.findMany({
            where: { workspaceId: ctx.workspaceId, aiFirewallLocked: false, status: { in: ['OPEN', 'PENDING'] } },
            include: {
              customer: { select: { name: true, khataBalance: true } },
              messages: { where: { direction: { in: ['INBOUND', 'OUTBOUND'] } }, orderBy: { createdAt: 'desc' }, take: 1 },
            },
            orderBy: { lastMessageAt: 'asc' },
            take: 15,
          }),
          prisma.commitment.findMany({
            where: { workspaceId: ctx.workspaceId, status: { in: ['OVERDUE', 'UPCOMING'] } },
            include: { customer: { select: { name: true } } },
            orderBy: { dueAt: 'asc' },
            take: 8,
          }),
          prisma.communicationActionItem.count({
            where: { workspaceId: ctx.workspaceId, userId: ctx.userId, status: { in: ['PENDING_REVIEW', 'APPROVED'] } },
          }),
        ]);
        const awaitingReplies = openConvs
          .filter((c) => c.messages[0]?.direction === 'INBOUND')
          .map((c) => ({
            conversationId: c.id,
            customerName: c.customer.name,
            channel: c.primaryChannel,
            lastInbound: (c.messages[0]?.body ?? c.lastMessagePreview ?? '').slice(0, 140),
            waitingSince: c.lastMessageAt,
          }));
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            awaitingRepliesCount: awaitingReplies.length,
            awaitingReplies: awaitingReplies.slice(0, 8),
            openCommitmentsCount: overdueCommitments.length,
            commitments: overdueCommitments.map((cm) => ({
              customerName: cm.customer.name,
              owner: cm.owner,
              status: cm.status,
              summary: cm.summary,
              dueAt: cm.dueAt,
            })),
            pendingDraftsCount: pendingDrafts,
          },
        };
      }

      case 'get_connected_channels_status': {
        this.assertPerm(ctx.role, 'inbox:read');
        const [channels, emailAccounts] = await Promise.all([
          prisma.channelConnection.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { provider: 'asc' } }),
          prisma.communicationAccount.findMany({
            where: { workspaceId: ctx.workspaceId, OR: [{ ownershipScope: 'WORKSPACE_SHARED' }, { ownerUserId: ctx.userId }] },
            orderBy: { createdAt: 'desc' },
          }),
        ]);
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            channels: channels.map((c) => ({
              provider: c.provider,
              displayName: c.displayName,
              status: c.status,
              sandboxMode: c.sandboxMode,
              isLiveReady: c.status === 'CONNECTED' && !c.sandboxMode,
            })),
            emailAccounts: emailAccounts.map((a) => ({
              id: a.id,
              provider: a.provider,
              displayName: a.displayName,
              emailAddress: a.emailAddress,
              status: a.status,
              isShared: a.ownershipScope === 'WORKSPACE_SHARED',
            })),
          },
        };
      }

      case 'get_communication_analytics': {
        this.assertPerm(ctx.role, 'inbox:read');
        const range = typeof rawArgs.range === 'string' ? rawArgs.range : '7d';
        const bounds = resolveWorkspaceDateRange(ws.timezone || 'Asia/Karachi', range);
        const [msgs, actions, unreadCount] = await Promise.all([
          prisma.message.findMany({
            where: { workspaceId: ctx.workspaceId, createdAt: { gte: bounds.startUtc, lte: bounds.endUtc } },
            select: { direction: true, provider: true, deliveryStatus: true, providerMessageId: true, metadata: true },
          }),
          prisma.communicationActionItem.findMany({
            where: { workspaceId: ctx.workspaceId, updatedAt: { gte: bounds.startUtc, lte: bounds.endUtc } },
            select: { channel: true, status: true },
          }),
          prisma.conversation.count({ where: { workspaceId: ctx.workspaceId, unreadCount: { gt: 0 }, status: { in: ['OPEN', 'PENDING'] } } }),
        ]);
        const isSandboxMsg = (m: { providerMessageId: string | null; metadata: unknown }) =>
          Boolean(
            (m.providerMessageId && /^sandbox_/i.test(m.providerMessageId)) ||
              (m.metadata && typeof m.metadata === 'object' && (m.metadata as { sandboxSimulated?: boolean; executionMode?: string }).sandboxSimulated) ||
              (m.metadata && typeof m.metadata === 'object' && (m.metadata as { executionMode?: string }).executionMode === 'SANDBOX_SIMULATED'),
          );
        const byChannel: Record<string, { incoming: number; outgoingLive: number; sandboxSimulated: number }> = {};
        for (const m of msgs) {
          const entry = (byChannel[m.provider] ??= { incoming: 0, outgoingLive: 0, sandboxSimulated: 0 });
          if (m.direction === 'INBOUND') entry.incoming += 1;
          else if (m.direction === 'OUTBOUND') {
            if (isSandboxMsg(m)) entry.sandboxSimulated += 1;
            else entry.outgoingLive += 1;
          }
        }
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            range: bounds.label,
            unreadConversationsCount: unreadCount,
            totalIncoming: msgs.filter((m) => m.direction === 'INBOUND').length,
            totalOutgoingLive: msgs.filter((m) => m.direction === 'OUTBOUND' && !isSandboxMsg(m)).length,
            totalSandboxSimulated:
              actions.filter((a) => a.status === 'SANDBOX_SIMULATED').length,
            pendingDraftsCount: actions.filter((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED').length,
            failedDeliveriesCount: actions.filter((a) => a.status === 'FAILED').length,
            byChannel,
          },
        };
      }

      case 'verify_business_claim': {
        const claimType = String(rawArgs.claimType ?? 'MESSAGE_DELIVERY').toUpperCase();
        const customerName = typeof rawArgs.customerName === 'string' ? rawArgs.customerName.trim() : '';
        const channelFilter = typeof rawArgs.channel === 'string' ? rawArgs.channel.trim().toUpperCase() : '';
        const orderNumber = typeof rawArgs.orderNumber === 'string' ? rawArgs.orderNumber.trim() : '';

        if (claimType === 'MESSAGE_DELIVERY') {
          this.assertPerm(ctx.role, 'inbox:read');
          const [actions, messages, channelConns] = await Promise.all([
            prisma.communicationActionItem.findMany({
              where: {
                workspaceId: ctx.workspaceId,
                ...(customerName ? { recipientName: { contains: customerName, mode: 'insensitive' } } : {}),
                ...(channelFilter ? { channel: channelFilter } : {}),
              },
              orderBy: { updatedAt: 'desc' },
              take: 5,
            }),
            prisma.message.findMany({
              where: {
                workspaceId: ctx.workspaceId,
                direction: 'OUTBOUND',
                ...(customerName ? { conversation: { customer: { name: { contains: customerName, mode: 'insensitive' } } } } : {}),
                ...(channelFilter ? { provider: channelFilter as never } : {}),
              },
              include: { conversation: { include: { customer: { select: { name: true } } } } },
              orderBy: { createdAt: 'desc' },
              take: 5,
            }),
            prisma.channelConnection.findMany({ where: { workspaceId: ctx.workspaceId } }),
          ]);
          const connByProvider = new Map(channelConns.map((c) => [c.provider.toUpperCase(), c]));
          const isChannelLive = (prov: string) => {
            const c = connByProvider.get(prov.toUpperCase());
            return Boolean(c && c.status === 'CONNECTED' && !c.sandboxMode);
          };
          const isRealExternalProviderId = (pid: string | null | undefined) =>
            Boolean(pid && !/^(sandbox|demo|mock|sim|local|test)_/i.test(pid.trim()));

          const liveMsg = messages.find(
            (m) =>
              m.deliveryStatus !== 'FAILED' &&
              isChannelLive(m.provider) &&
              isRealExternalProviderId(m.providerMessageId) &&
              !(m.metadata && typeof m.metadata === 'object' && (m.metadata as { sandboxSimulated?: boolean }).sandboxSimulated) &&
              !(m.metadata && typeof m.metadata === 'object' && (m.metadata as { executionMode?: string }).executionMode === 'SANDBOX_SIMULATED'),
          );
          const historicalSimulatedMsg = !liveMsg ? messages.find((m) => m.deliveryStatus !== 'FAILED') : undefined;
          const sandboxAct = actions.find((a) => a.status === 'SANDBOX_SIMULATED');
          const liveAct = actions.find(
            (a) =>
              a.status === 'SENT' &&
              isChannelLive(a.channel) &&
              isRealExternalProviderId((a.providerResultJson as { providerMessageId?: string; messageId?: string } | null)?.providerMessageId ?? (a.providerResultJson as { messageId?: string } | null)?.messageId),
          );
          const historicalAct = !liveAct ? actions.find((a) => a.status === 'SENT') : undefined;
          const pendingAct = actions.find((a) => a.status === 'PENDING_REVIEW' || a.status === 'APPROVED');
          const failedAct = actions.find((a) => a.status === 'FAILED');

          let verifiedDeliveryStatus = 'UNKNOWN_OR_NONE';
          let liveExternalDeliveryVerified = false;
          if (liveAct || liveMsg) {
            const ds = liveMsg?.deliveryStatus ?? 'SENT';
            verifiedDeliveryStatus = ds;
            liveExternalDeliveryVerified = ['SENT', 'DELIVERED', 'READ', 'PROVIDER_ACCEPTED'].includes(ds);
          } else if (sandboxAct || historicalSimulatedMsg || historicalAct) {
            verifiedDeliveryStatus = 'SANDBOX_SIMULATED';
            liveExternalDeliveryVerified = false;
          } else if (pendingAct) {
            verifiedDeliveryStatus = pendingAct.status === 'APPROVED' ? 'QUEUED' : 'PENDING_CONFIRMATION';
          } else if (failedAct) {
            verifiedDeliveryStatus = 'FAILED';
          }

          return {
            toolName,
            kind: 'READ_ONLY',
            ok: true,
            data: {
              claimType: 'MESSAGE_DELIVERY',
              subject: customerName || 'Latest recipient',
              channel: channelFilter || liveAct?.channel || sandboxAct?.channel || liveMsg?.provider || historicalSimulatedMsg?.provider || 'ANY',
              channelLiveConnected: isChannelLive(channelFilter || sandboxAct?.channel || historicalSimulatedMsg?.provider || 'WHATSAPP'),
              verifiedDeliveryStatus,
              liveExternalDeliveryVerified,
              latestLiveMessage: liveMsg
                ? { body: liveMsg.body, status: liveMsg.deliveryStatus, sentAt: liveMsg.createdAt, recipient: liveMsg.conversation.customer.name }
                : liveAct
                  ? { body: liveAct.bodyPlain, status: liveAct.status, sentAt: liveAct.executedAt ?? liveAct.updatedAt, recipient: liveAct.recipientName }
                  : null,
              latestSandboxExecution: sandboxAct
                ? { body: sandboxAct.bodyPlain, status: 'SANDBOX_SIMULATED', executedAt: sandboxAct.executedAt ?? sandboxAct.updatedAt, recipient: sandboxAct.recipientName }
                : historicalSimulatedMsg
                  ? { body: historicalSimulatedMsg.body, status: 'SANDBOX_SIMULATED', executedAt: historicalSimulatedMsg.createdAt, recipient: historicalSimulatedMsg.conversation.customer.name }
                  : historicalAct
                    ? { body: historicalAct.bodyPlain, status: 'SANDBOX_SIMULATED', executedAt: historicalAct.executedAt ?? historicalAct.updatedAt, recipient: historicalAct.recipientName }
                    : null,
              latestPendingDraft: pendingAct
                ? { body: pendingAct.bodyPlain, status: pendingAct.status, updatedAt: pendingAct.updatedAt, recipient: pendingAct.recipientName }
                : null,
              latestFailedExecution: failedAct
                ? { body: failedAct.bodyPlain, error: failedAct.errorMessage, updatedAt: failedAct.updatedAt }
                : null,
            },
          };
        }

        if (claimType === 'PAYMENT_RECEIVED') {
          this.assertPerm(ctx.role, 'khata:read');
          const [payments, khataCollections] = await Promise.all([
            prisma.paymentRecord.findMany({
              where: {
                workspaceId: ctx.workspaceId,
                ...(customerName ? { customer: { name: { contains: customerName, mode: 'insensitive' } } } : {}),
              },
              include: { customer: { select: { name: true, khataBalance: true } } },
              orderBy: { createdAt: 'desc' },
              take: 5,
            }),
            prisma.khataTransaction.findMany({
              where: {
                workspaceId: ctx.workspaceId,
                type: 'PAYMENT_COLLECTION',
                ...(customerName ? { customer: { name: { contains: customerName, mode: 'insensitive' } } } : {}),
              },
              include: { customer: { select: { name: true, khataBalance: true } } },
              orderBy: { createdAt: 'desc' },
              take: 5,
            }),
          ]);
          const verifiedPayments = payments.filter((p) =>
            ['BANK_EMAIL_CORROBORATED', 'MANUALLY_CONFIRMED', 'PROVIDER_VERIFIED'].includes(p.evidenceStatus),
          );
          const unverifiedPayments = payments.filter((p) => ['CLAIMED_UNVERIFIED', 'SUSPICIOUS'].includes(p.evidenceStatus));
          return {
            toolName,
            kind: 'READ_ONLY',
            ok: true,
            data: {
              claimType: 'PAYMENT_RECEIVED',
              subject: customerName || 'Recent payments',
              verifiedPaymentFound: verifiedPayments.length > 0 || khataCollections.length > 0,
              unverifiedClaimsCount: unverifiedPayments.length,
              verifiedPayments: verifiedPayments.map((p) => ({
                customerName: p.customer.name,
                amount: `${p.currency} ${roundMoney(p.amount.toString())}`,
                method: p.method,
                evidenceStatus: p.evidenceStatus,
                orderId: p.orderId ?? null,
                createdAt: p.createdAt,
              })),
              unverifiedOrSuspiciousClaims: unverifiedPayments.map((p) => ({
                customerName: p.customer.name,
                amount: `${p.currency} ${roundMoney(p.amount.toString())}`,
                method: p.method,
                evidenceStatus: p.evidenceStatus,
                riskExplanation: p.riskExplanation,
                createdAt: p.createdAt,
              })),
              recordedKhataCollections: khataCollections.map((k) => ({
                customerName: k.customer.name,
                amount: `${ws.currency} ${roundMoney(new Decimal(k.amount.toString()).abs())}`,
                remainingKhataBalance: `${ws.currency} ${roundMoney(k.customer.khataBalance.toString())}`,
                createdAt: k.createdAt,
              })),
            },
          };
        }

        // ORDER_DELIVERY verification
        this.assertPerm(ctx.role, 'orders:read');
        const orders = await prisma.order.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            ...(orderNumber
              ? { orderNumber: { contains: orderNumber, mode: 'insensitive' } }
              : customerName
                ? { customer: { name: { contains: customerName, mode: 'insensitive' } } }
                : {}),
          },
          include: { customer: { select: { name: true } }, rider: { select: { name: true } } },
          orderBy: { updatedAt: 'desc' },
          take: 5,
        });
        const latest = orders[0] ?? null;
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            claimType: 'ORDER_DELIVERY',
            orderFound: Boolean(latest),
            isConfirmedDelivered: latest?.status === 'DELIVERED',
            latestOrder: latest
              ? {
                  orderNumber: latest.orderNumber,
                  customerName: latest.customer.name,
                  status: latest.status,
                  paymentStatus: latest.paymentStatus,
                  grandTotal: `${latest.currency} ${roundMoney(latest.grandTotal.toString())}`,
                  riderName: latest.rider?.name ?? 'Unassigned',
                  deliveredAt: latest.deliveredAt,
                  createdAt: latest.createdAt,
                }
              : null,
          },
        };
      }

      case 'get_calendar_schedule': {
        this.assertPerm(ctx.role, 'inbox:read');
        const rawRange = typeof rawArgs.range === 'string' ? rawArgs.range.toLowerCase() : 'today';
        const range = rawRange === 'tomorrow' || rawRange === '7d' ? rawRange : 'today';
        const dateKey = typeof rawArgs.date === 'string' ? rawArgs.date : undefined;
        const data = await this.calendar.listSchedule({
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          role: ctx.role,
          range,
          dateKey,
        });
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'find_free_meeting_slots': {
        this.assertPerm(ctx.role, 'inbox:read');
        const dateKey = typeof rawArgs.date === 'string' ? rawArgs.date : undefined;
        const durationMinutes = typeof rawArgs.durationMinutes === 'number' ? rawArgs.durationMinutes : 30;
        const timezone = typeof rawArgs.timezone === 'string' ? rawArgs.timezone : undefined;
        const data = await this.calendar.findAvailabilitySlots({
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          role: ctx.role,
          dateKey,
          durationMinutes,
          timezone,
        });
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'propose_meeting_invite': {
        this.assertPerm(ctx.role, 'inbox:reply');
        const title = String(rawArgs.title ?? 'Meeting').trim() || 'Meeting';
        const attendeeEmail = typeof rawArgs.attendeeEmail === 'string' && rawArgs.attendeeEmail.includes('@') ? rawArgs.attendeeEmail : undefined;
        const attendeeName = typeof rawArgs.attendeeName === 'string' ? rawArgs.attendeeName : undefined;
        // Default to next available 30-min slot if exact times weren't supplied
        let startIso = typeof rawArgs.startAt === 'string' ? rawArgs.startAt : '';
        let endIso = typeof rawArgs.endAt === 'string' ? rawArgs.endAt : '';
        if (!startIso || !endIso) {
          const avail = await this.calendar.findAvailabilitySlots({
            workspaceId: ctx.workspaceId,
            userId: ctx.userId,
            role: ctx.role,
            durationMinutes: 30,
          });
          if (avail.availableSlots[0]) {
            startIso = avail.availableSlots[0].startAt;
            endIso = avail.availableSlots[0].endAt;
          } else {
            const s = new Date(Date.now() + 2 * 60 * 60 * 1000);
            const e = new Date(s.getTime() + 30 * 60 * 1000);
            startIso = s.toISOString();
            endIso = e.toISOString();
          }
        }
        const res = await this.calendar.proposeMeeting({
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          role: ctx.role,
          title,
          attendees: attendeeEmail ? [{ email: attendeeEmail, name: attendeeName }] : [],
          proposedStartAt: startIso,
          proposedEndAt: endIso,
          timezone: typeof rawArgs.timezone === 'string' ? rawArgs.timezone : ws.timezone || 'Asia/Karachi',
        });
        return { toolName, kind: 'PROPOSED_ACTION', ok: true, data: res };
      }

      case 'get_pre_meeting_briefing': {
        this.assertPerm(ctx.role, 'inbox:read');
        const query = typeof rawArgs.query === 'string' ? rawArgs.query : undefined;
        const data = await this.calendar.getPreMeetingBriefing({
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          role: ctx.role,
          query,
        });
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_waiting_on_radar': {
        this.assertPerm(ctx.role, 'inbox:read');
        const slaHours = typeof rawArgs.slaHours === 'number' ? rawArgs.slaHours : 24;
        const data = await this.execMail.getWaitingOnRadar(ctx.workspaceId, ctx.userId, ctx.role, slaHours);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'ask_attachment_xray': {
        this.assertPerm(ctx.role, 'inbox:read');
        const filenameQuery = typeof rawArgs.filenameQuery === 'string' ? rawArgs.filenameQuery.trim().toLowerCase() : '';
        const question = typeof rawArgs.question === 'string' ? rawArgs.question : '';
        const { attachments } = await this.execMail.listAuthorizedAttachments(ctx.workspaceId, ctx.userId, ctx.role);
        const match =
          (filenameQuery
            ? attachments.find((a) => `${a.filename} ${a.subject}`.toLowerCase().includes(filenameQuery))
            : null) ?? attachments.find((a) => a.hasExtractedText) ?? attachments[0];
        if (!match) {
          return { toolName, kind: 'READ_ONLY', ok: false, error: 'No authorized email attachments found to inspect.' };
        }
        const data = await this.execMail.analyzeAndAskAttachment({
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          role: ctx.role,
          attachmentId: match.id,
          question,
        });
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_thread_three_line_summary': {
        this.assertPerm(ctx.role, 'inbox:read');
        const q = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
        const accountIds = await this.execMail.getAccessibleEmailAccountIds(ctx.workspaceId, ctx.userId, ctx.role);
        if (accountIds.length === 0) {
          return { toolName, kind: 'READ_ONLY', ok: false, error: 'No connected email accounts available.' };
        }
        const thread = await prisma.emailThread.findFirst({
          where: {
            workspaceId: ctx.workspaceId,
            accountId: { in: accountIds },
            ...(q ? { OR: [{ subject: { contains: q, mode: 'insensitive' } }, { snippet: { contains: q, mode: 'insensitive' } }] } : {}),
          },
          orderBy: { lastMessageAt: 'desc' },
        });
        if (!thread) return { toolName, kind: 'READ_ONLY', ok: false, error: 'No matching authorized email thread found.' };
        const data = await this.execMail.getThreeLineThreadSummary(ctx.workspaceId, ctx.userId, ctx.role, thread.id);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_personal_vault': {
        this.assertPerm(ctx.role, 'inbox:read');
        const category = typeof rawArgs.category === 'string' ? rawArgs.category : 'ALL';
        const data = await this.execMail.extractAndListVaultItems(ctx.workspaceId, ctx.userId, ctx.role, category);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_contact_relationship_memory': {
        this.assertPerm(ctx.role, 'inbox:read');
        const query = String(rawArgs.query ?? '').trim();
        if (!query) return { toolName, kind: 'READ_ONLY', ok: false, error: 'Contact name or email is required.' };
        const data = await this.execMail.getContactRelationshipMemory(ctx.workspaceId, ctx.userId, ctx.role, query);
        return { toolName, kind: 'READ_ONLY', ok: true, data };
      }

      case 'get_sender_screener_and_security': {
        this.assertPerm(ctx.role, 'inbox:read');
        const [screener, security] = await Promise.all([
          this.execMail.getSenderScreenerQueue(ctx.workspaceId, ctx.userId, ctx.role),
          this.execMail.scanInboundSecurityAlerts(ctx.workspaceId, ctx.userId, ctx.role),
        ]);
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            firstTimeSendersCount: screener.firstTimeSenders.length,
            firstTimeSenders: screener.firstTimeSenders.slice(0, 6),
            noiseNewslettersCount: screener.noiseNewsletters.length,
            securityAlertsCount: security.alerts.length,
            securityAlerts: security.alerts.slice(0, 6),
          },
        };
      }

      // =======================================================================
      // PROPOSED-ACTION TOOLS (NEVER EXECUTE WITHOUT EXPLICIT CONFIRMATION!)
      // =======================================================================
      case 'draft_customer_reply':
      case 'prepare_whatsapp_message':
      case 'prepare_telegram_message': {
        this.assertPerm(ctx.role, 'inbox:reply');
        const parsed = z
          .object({
            customerQuery: z.string().min(1),
            message: z.string().min(1).max(2000),
          })
          .parse(rawArgs);

        const resolved = await this.resolveSingleCustomer(ctx.workspaceId, parsed.customerQuery);
        if (!resolved.ok) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: resolved.error, data: resolved.candidates };

        const targetChannel =
          toolName === 'prepare_whatsapp_message'
            ? 'WHATSAPP'
            : toolName === 'prepare_telegram_message'
              ? 'TELEGRAM'
              : (resolved.customer.conversations[0]?.primaryChannel ?? 'WHATSAPP');

        const channelConn = await prisma.channelConnection.findUnique({
          where: { workspaceId_provider: { workspaceId: ctx.workspaceId, provider: targetChannel as 'WHATSAPP' } },
        });
        const channelStatus = channelConn?.status ?? 'NOT_CONFIGURED';
        const recipientLabel = `${resolved.customer.name}${resolved.customer.phone ? ` (${resolved.customer.phone})` : ''}`;

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Send ${targetChannel} message to ${resolved.customer.name}`,
            summary: `Recipient: ${recipientLabel} • Channel: ${targetChannel} (${channelStatus})\nMessage: "${parsed.message}"`,
            targetChannel,
            targetCustomerId: resolved.customer.id,
            targetRecipient: recipientLabel,
            payloadJson: {
              customerId: resolved.customer.id,
              customerName: resolved.customer.name,
              conversationId: resolved.customer.conversations[0]?.id ?? null,
              channel: targetChannel,
              channelStatus,
              message: parsed.message,
            },
          },
        });

        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel,
            targetRecipient: recipientLabel,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'create_draft_order': {
        this.assertPerm(ctx.role, 'orders:write');
        const parsed = z
          .object({
            customerQuery: z.string().min(1),
            orderText: z.string().min(2),
            deliveryFee: z.number().min(0).default(0),
          })
          .parse(rawArgs);

        const resolved = await this.resolveSingleCustomer(ctx.workspaceId, parsed.customerQuery);
        if (!resolved.ok) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: resolved.error, data: resolved.candidates };

        const rateList = await prisma.rateListItem.findMany({ where: { workspaceId: ctx.workspaceId, active: true } });
        const matched = matchOrderTextToRateList(
          parsed.orderText,
          rateList.map((r) => ({ id: r.id, name: r.name, unit: r.unit, unitPrice: r.unitPrice.toString(), aliases: r.aliases, active: r.active })),
        );
        if (matched.matchedItems.length === 0) {
          return {
            toolName,
            kind: 'PROPOSED_ACTION',
            ok: false,
            error: `Could not match "${parsed.orderText}" to any active workspace Rate List items.`,
          };
        }
        const totals = calculateOrderTotals({
          items: matched.matchedItems.map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice })),
          deliveryFee: parsed.deliveryFee,
        });
        const itemsSummary = matched.matchedItems.map((i) => `${i.quantity} ${i.unit} ${i.name} (${ws.currency} ${i.lineTotal})`).join(', ');

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Create Order for ${resolved.customer.name} (${ws.currency} ${totals.grandTotal})`,
            summary: `Items: ${itemsSummary}${matched.unmatchedSegments.length ? ` • Unmatched: ${matched.unmatchedSegments.join(', ')}` : ''} • Grand Total: ${ws.currency} ${totals.grandTotal}`,
            targetCustomerId: resolved.customer.id,
            targetRecipient: resolved.customer.name,
            payloadJson: {
              customerId: resolved.customer.id,
              customerName: resolved.customer.name,
              items: matched.matchedItems.map((m) => ({
                rateListItemId: m.rateListItemId,
                name: m.name,
                unit: m.unit,
                quantity: m.quantity,
                unitPrice: m.unitPrice,
                lineTotal: m.lineTotal,
              })),
              unmatchedSegments: matched.unmatchedSegments,
              deliveryFee: parsed.deliveryFee,
              grandTotal: totals.grandTotal,
              currency: ws.currency,
            },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: null,
            targetRecipient: resolved.customer.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'prepare_invoice': {
        this.assertPerm(ctx.role, 'orders:read');
        const q = String(rawArgs.orderQuery ?? '').trim();
        const order = await prisma.order.findFirst({
          where: {
            workspaceId: ctx.workspaceId,
            OR: [{ orderNumber: { contains: q, mode: 'insensitive' } }, { customer: { name: { contains: q, mode: 'insensitive' } } }],
          },
          include: { customer: true, items: true },
          orderBy: { createdAt: 'desc' },
        });
        if (!order) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: `No order found matching "${q}".` };

        const lines = order.items.map((i) => `• ${i.quantity} ${i.unit} ${i.name}: ${order.currency} ${i.lineTotal}`).join('\n');
        const billText = `🧾 *${ws.name} — Bill ${order.orderNumber}*\nCustomer: ${order.customer.name}\n${lines}\n*Grand Total: ${order.currency} ${order.grandTotal}*\nStatus: ${order.paymentStatus}${ws.paymentAccountDetails ? `\nPayment: ${ws.paymentAccountDetails}` : ''}`;

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Send Invoice ${order.orderNumber} to ${order.customer.name}`,
            summary: billText,
            targetChannel: order.sourceChannel,
            targetCustomerId: order.customerId,
            targetRecipient: order.customer.name,
            payloadJson: { orderId: order.id, orderNumber: order.orderNumber, customerId: order.customerId, channel: order.sourceChannel, message: billText },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: order.sourceChannel,
            targetRecipient: order.customer.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'prepare_payment_reminder': {
        this.assertPerm(ctx.role, 'khata:read');
        const parsed = z.object({ customerQuery: z.string().min(1), language: z.string().default('ur') }).parse(rawArgs);
        const resolved = await this.resolveSingleCustomer(ctx.workspaceId, parsed.customerQuery);
        if (!resolved.ok) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: resolved.error };
        if (resolved.customer.wasooliOptOut) {
          return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: `${resolved.customer.name} has opted out of payment reminders.` };
        }
        if (Number(resolved.customer.khataBalance) <= 0) {
          return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: `${resolved.customer.name} has zero outstanding Khata balance.` };
        }
        const reminderText =
          parsed.language === 'en'
            ? `Hello ${resolved.customer.name}, polite reminder from ${ws.name}: your confirmed account balance is ${ws.currency} ${resolved.customer.khataBalance}. ${ws.paymentAccountDetails ?? ''} Thank you!`
            : `Salam ${resolved.customer.name} bhai! ${ws.name} ki taraf se guzarish hai ke aapke khate ka confirmed balance ${ws.currency} ${resolved.customer.khataBalance} pending hai. ${ws.paymentAccountDetails ?? ''} Jab sahulat ho bhej dijiyega, shukriya!`;

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Send Polite Wasooli to ${resolved.customer.name} (${ws.currency} ${resolved.customer.khataBalance})`,
            summary: reminderText,
            targetChannel: 'WHATSAPP',
            targetCustomerId: resolved.customer.id,
            targetRecipient: resolved.customer.name,
            payloadJson: {
              customerId: resolved.customer.id,
              customerName: resolved.customer.name,
              balance: resolved.customer.khataBalance.toString(),
              channel: 'WHATSAPP',
              message: reminderText,
            },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: 'WHATSAPP',
            targetRecipient: resolved.customer.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'propose_rate_list_update': {
        this.assertPerm(ctx.role, 'ratelist:write');
        const parsed = z.object({ itemQuery: z.string().min(1), newPrice: z.number().positive() }).parse(rawArgs);
        const item = await prisma.rateListItem.findFirst({
          where: {
            workspaceId: ctx.workspaceId,
            active: true,
            OR: [{ name: { contains: parsed.itemQuery, mode: 'insensitive' } }, { aliases: { has: parsed.itemQuery.toLowerCase() } }],
          },
        });
        if (!item) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: `No active Rate List item matching "${parsed.itemQuery}".` };

        const nextPrice = new Decimal(parsed.newPrice).toFixed(2);
        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Update ${item.name} rate: ${ws.currency} ${item.unitPrice} → ${ws.currency} ${nextPrice}`,
            summary: `Change ${item.name} (${item.unit}) from ${ws.currency} ${item.unitPrice} to ${ws.currency} ${nextPrice}.`,
            payloadJson: { rateListItemId: item.id, name: item.name, oldPrice: item.unitPrice.toString(), newPrice: nextPrice },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: null,
            targetRecipient: item.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'propose_khata_entry': {
        this.assertPerm(ctx.role, 'khata:write');
        const parsed = z
          .object({
            customerQuery: z.string().min(1),
            type: z.enum(['PAYMENT_COLLECTION', 'CREDIT_SALE']),
            amount: z.number().positive(),
            note: z.string().max(300).optional(),
          })
          .parse(rawArgs);
        const resolved = await this.resolveSingleCustomer(ctx.workspaceId, parsed.customerQuery);
        if (!resolved.ok) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: resolved.error };

        const amt = new Decimal(parsed.amount);
        const delta = parsed.type === 'PAYMENT_COLLECTION' ? amt.neg() : amt;
        const projected = new Decimal(resolved.customer.khataBalance.toString()).plus(delta).toFixed(2);

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Post Khata ${parsed.type === 'PAYMENT_COLLECTION' ? 'Payment' : 'Udhaar'} (${ws.currency} ${amt.toFixed(2)}) for ${resolved.customer.name}`,
            summary: `Current balance: ${ws.currency} ${resolved.customer.khataBalance} → Projected balance after approval: ${ws.currency} ${projected}`,
            targetCustomerId: resolved.customer.id,
            targetRecipient: resolved.customer.name,
            payloadJson: {
              customerId: resolved.customer.id,
              type: parsed.type,
              amount: amt.toFixed(2),
              note: parsed.note ?? 'Voice-proposed Khata entry',
              projectedBalance: projected,
            },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: null,
            targetRecipient: resolved.customer.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'prepare_rider_assignment': {
        this.assertPerm(ctx.role, 'orders:write');
        const parsed = z.object({ orderQuery: z.string().min(1), riderQuery: z.string().optional() }).parse(rawArgs);
        const order = await prisma.order.findFirst({
          where: {
            workspaceId: ctx.workspaceId,
            status: { notIn: ['DELIVERED', 'CANCELLED'] },
            OR: [{ orderNumber: { contains: parsed.orderQuery, mode: 'insensitive' } }, { customer: { name: { contains: parsed.orderQuery, mode: 'insensitive' } } }],
          },
          include: { customer: true },
          orderBy: { createdAt: 'desc' },
        });
        if (!order) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: `No active order matching "${parsed.orderQuery}".` };

        const rider = await prisma.rider.findFirst({
          where: {
            workspaceId: ctx.workspaceId,
            active: true,
            ...(parsed.riderQuery ? { name: { contains: parsed.riderQuery, mode: 'insensitive' } } : {}),
          },
        });
        if (!rider) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: 'No active rider found in workspace.' };

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Assign Rider ${rider.name} to ${order.orderNumber}`,
            summary: `Order ${order.orderNumber} (${order.customer.name}, ${order.currency} ${order.grandTotal}) → Rider ${rider.name} (${rider.phone}). Generates expiring delivery portal link upon approval.`,
            targetCustomerId: order.customerId,
            targetRecipient: rider.name,
            payloadJson: { orderId: order.id, orderNumber: order.orderNumber, riderId: rider.id, riderName: rider.name },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: null,
            targetRecipient: rider.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      case 'create_follow_up_reminder': {
        this.assertPerm(ctx.role, 'inbox:reply');
        const parsed = z
          .object({ customerQuery: z.string().min(1), summary: z.string().min(3).max(400), owner: z.enum(['MINE', 'THEIRS']).default('MINE') })
          .parse(rawArgs);
        const resolved = await this.resolveSingleCustomer(ctx.workspaceId, parsed.customerQuery);
        if (!resolved.ok) return { toolName, kind: 'PROPOSED_ACTION', ok: false, error: resolved.error };

        const action = await prisma.voiceProposedAction.create({
          data: {
            workspaceId: ctx.workspaceId,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            toolName,
            title: `Add Follow-Up Reminder for ${resolved.customer.name}`,
            summary: `[${parsed.owner}] ${parsed.summary}`,
            targetCustomerId: resolved.customer.id,
            targetRecipient: resolved.customer.name,
            payloadJson: { customerId: resolved.customer.id, summary: parsed.summary, owner: parsed.owner },
          },
        });
        return {
          toolName,
          kind: 'PROPOSED_ACTION',
          ok: true,
          proposedAction: {
            id: action.id,
            toolName,
            title: action.title,
            summary: action.summary,
            targetChannel: null,
            targetRecipient: resolved.customer.name,
            payload: action.payloadJson as Record<string, unknown>,
            status: action.status,
          },
        };
      }

      default:
        throw new BadRequestException(`Unknown voice business tool: ${toolName}`);
    }
  }

  /**
   * Executes an explicitly user-confirmed proposed action with full tenant isolation,
   * user ownership check, expiry enforcement, RBAC verification, and canonical messaging safety.
   */
  async confirmProposedAction(ctx: VoiceToolContext, actionId: string) {
    const action = await prisma.voiceProposedAction.findFirst({
      where: { id: actionId, workspaceId: ctx.workspaceId },
    });
    if (!action) throw new NotFoundException('Proposed action not found in workspace');
    if (action.userId !== ctx.userId) {
      throw new ForbiddenException('Only the authenticated user who created this proposed action can confirm it.');
    }
    if (action.status === 'EXECUTED') {
      return { ok: true, idempotentReplay: true, action, result: action.executionResultJson };
    }
    if (action.status === 'CANCELLED' || action.status === 'EXPIRED' || action.status !== 'PENDING_CONFIRMATION') {
      throw new ForbiddenException(`Cannot execute action in status ${action.status}.`);
    }

    // Enforce 30-minute expiry on legacy VoiceProposedAction items so stale cards can never execute!
    const ageMs = Date.now() - action.createdAt.getTime();
    if (ageMs > 30 * 60 * 1000) {
      await prisma.voiceProposedAction.update({
        where: { id: action.id },
        data: { status: 'EXPIRED', resolvedAt: new Date() },
      });
      throw new ForbiddenException('This confirmation request has expired. Please create a fresh action.');
    }

    // CRITICAL SAFETY: Legacy messaging actions cannot bypass the canonical CommunicationActionItem approval lifecycle!
    if (['draft_customer_reply', 'prepare_whatsapp_message', 'prepare_telegram_message'].includes(action.toolName)) {
      await prisma.voiceProposedAction.update({
        where: { id: action.id },
        data: { status: 'EXPIRED', resolvedAt: new Date() },
      });
      throw new ForbiddenException(
        'Legacy messaging confirmation endpoint is disabled. Please approve and send outbound messages through the canonical Action Queue or scoped voice approval.',
      );
    }

    const payload = action.payloadJson as Record<string, unknown>;
    let result: Record<string, unknown> = {};
    let finalStatus: 'EXECUTED' | 'FAILED' = 'EXECUTED';

    try {
      if (['prepare_invoice', 'prepare_payment_reminder'].includes(action.toolName)) {
        this.assertPerm(ctx.role, 'inbox:reply');
        const customerId = String(payload.customerId);
        const channel = String(payload.channel ?? 'WHATSAPP') as 'WHATSAPP' | 'TELEGRAM' | 'WEBCHAT';
        const body = String(payload.message ?? '');

        let conv = await prisma.conversation.findFirst({
          where: { workspaceId: ctx.workspaceId, customerId, primaryChannel: channel },
          orderBy: { lastMessageAt: 'desc' },
        });
        if (!conv) {
          conv = await prisma.conversation.create({
            data: { workspaceId: ctx.workspaceId, customerId, primaryChannel: channel, status: 'OPEN' },
          });
        }

        const conn = await prisma.channelConnection.findUnique({
          where: { workspaceId_provider: { workspaceId: ctx.workspaceId, provider: channel } },
        });
        const customer = await prisma.customer.findFirst({ where: { id: customerId, workspaceId: ctx.workspaceId }, include: { identities: true } });

        let deliveryStatus: 'SENT' | 'DELIVERED' | 'FAILED' = 'SENT';
        let dispatchedExternally = false;
        let dispatchDetail = 'Saved in inbox; channel is NOT_CONFIGURED for live external delivery.';

        if (channel === 'WEBCHAT') {
          deliveryStatus = 'DELIVERED';
          dispatchedExternally = true;
          dispatchDetail = 'Delivered live via Website Chat Widget.';
        } else if (conn && conn.status === 'SANDBOX_MODE') {
          deliveryStatus = 'DELIVERED';
          dispatchedExternally = true;
          dispatchDetail = `Delivered in ${channel} Sandbox Mode (configure live credentials for real delivery).`;
        } else if (conn && conn.status === 'CONNECTED' && conn.encryptedCredentials) {
          const creds = JSON.parse(decryptSecret(conn.encryptedCredentials, ENC_KEY())) as Record<string, string>;
          const recipient = customer?.identities.find((i) => i.provider === channel)?.externalUserId ?? customer?.phone ?? '';
          const connector = getConnector(channel);
          const sendRes = await connector.sendMessage(
            { recipientExternalId: recipient, body },
            creds,
          );
          if (sendRes.success) {
            deliveryStatus = 'SENT';
            dispatchedExternally = true;
            dispatchDetail = `Sent live via ${channel} (providerMessageId: ${sendRes.providerMessageId ?? 'ok'}).`;
          } else {
            deliveryStatus = 'FAILED';
            finalStatus = 'FAILED';
            dispatchDetail = `${channel} delivery failed: ${sendRes.error ?? 'provider error'}`;
          }
        }

        const msg = await prisma.message.create({
          data: {
            workspaceId: ctx.workspaceId,
            conversationId: conv.id,
            provider: channel,
            direction: 'OUTBOUND',
            contentType: 'TEXT',
            body,
            deliveryStatus,
            senderUserId: ctx.userId,
          },
        });
        await prisma.conversation.update({
          where: { id: conv.id },
          data: { lastMessageAt: new Date(), lastMessagePreview: body.slice(0, 140), unreadCount: 0 },
        });
        result = { messageId: msg.id, conversationId: conv.id, channel, deliveryStatus, dispatchedExternally, detail: dispatchDetail };
      } else if (action.toolName === 'create_draft_order') {
        this.assertPerm(ctx.role, 'orders:write');
        const customerId = String(payload.customerId);
        const items = (payload.items as Array<{ rateListItemId?: string; name: string; unit: string; quantity: string; unitPrice: string }>) ?? [];
        const deliveryFee = Number(payload.deliveryFee ?? 0);
        const totals = calculateOrderTotals({ items, deliveryFee });
        const count = await prisma.order.count({ where: { workspaceId: ctx.workspaceId } });
        const orderNumber = `TZ-${1001 + count}`;

        const order = await prisma.order.create({
          data: {
            workspaceId: ctx.workspaceId,
            orderNumber,
            customerId,
            status: 'CONFIRMED',
            subtotal: totals.subtotal,
            deliveryFee: totals.deliveryFee,
            grandTotal: totals.grandTotal,
            currency: String(payload.currency ?? 'PKR'),
            items: {
              create: items.map((i) => ({
                rateListItemId: i.rateListItemId,
                name: i.name,
                unit: i.unit,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
                lineTotal: new Decimal(i.quantity).times(i.unitPrice).toFixed(2),
              })),
            },
          },
        });
        result = { orderId: order.id, orderNumber: order.orderNumber, grandTotal: order.grandTotal.toString(), detail: `Confirmed order ${order.orderNumber} created in PostgreSQL.` };
      } else if (action.toolName === 'propose_rate_list_update') {
        this.assertPerm(ctx.role, 'ratelist:write');
        const itemId = String(payload.rateListItemId);
        const oldPrice = String(payload.oldPrice);
        const newPrice = String(payload.newPrice);
        await prisma.$transaction([
          prisma.rateListItem.update({ where: { id: itemId }, data: { unitPrice: newPrice } }),
          prisma.rateListHistory.create({
            data: { rateListItemId: itemId, oldPrice, newPrice, changedBy: ctx.userId, reason: 'Confirmed via TAZKO Voice Assistant' },
          }),
        ]);
        result = { rateListItemId: itemId, oldPrice, newPrice, detail: `Rate updated from ${oldPrice} to ${newPrice}.` };
      } else if (action.toolName === 'propose_khata_entry') {
        this.assertPerm(ctx.role, 'khata:write');
        const customerId = String(payload.customerId);
        const type = String(payload.type) as 'PAYMENT_COLLECTION' | 'CREDIT_SALE';
        const amount = new Decimal(String(payload.amount));
        const delta = type === 'PAYMENT_COLLECTION' ? amount.neg() : amount;

        const tx = await prisma.$transaction(async (db) => {
          const rows = await db.$queryRaw<Array<{ id: string; khataBalance: string }>>`
            SELECT id, "khataBalance"::text FROM "Customer"
            WHERE id = ${customerId} AND "workspaceId" = ${ctx.workspaceId}
            FOR UPDATE
          `;
          if (!rows[0]) throw new NotFoundException('Customer not found');
          const nextBal = new Decimal(rows[0].khataBalance).plus(delta).toFixed(2);
          await db.customer.update({ where: { id: customerId }, data: { khataBalance: nextBal } });
          return db.khataTransaction.create({
            data: {
              workspaceId: ctx.workspaceId,
              customerId,
              type,
              source: 'VOICE_PROPOSAL',
              amount: delta.toFixed(2),
              balanceAfter: nextBal,
              note: String(payload.note ?? 'Confirmed via TAZKO Voice Assistant'),
              actorUserId: ctx.userId,
              idempotencyKey: `voice_action_${action.id}`,
            },
          });
        });
        result = { transactionId: tx.id, balanceAfter: tx.balanceAfter.toString(), detail: `Khata updated atomically; new balance: ${tx.balanceAfter.toString()}.` };
      } else if (action.toolName === 'prepare_rider_assignment') {
        this.assertPerm(ctx.role, 'orders:write');
        const orderId = String(payload.orderId);
        const riderId = String(payload.riderId);
        const rawToken = generateSecureToken(24);
        await prisma.order.update({
          where: { id: orderId },
          data: {
            riderId,
            status: 'ASSIGNED_TO_RIDER',
            riderTokenHash: hashToken(rawToken),
            riderTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
        result = { orderId, riderId, riderPortalPath: `/rider/${rawToken}`, detail: `Rider assigned and 24-hour scoped delivery link generated.` };
      } else if (action.toolName === 'create_follow_up_reminder') {
        this.assertPerm(ctx.role, 'inbox:reply');
        const cm = await prisma.commitment.create({
          data: {
            workspaceId: ctx.workspaceId,
            customerId: String(payload.customerId),
            owner: (String(payload.owner ?? 'MINE') as 'MINE' | 'THEIRS'),
            summary: String(payload.summary),
            status: 'UPCOMING',
            dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
        result = { commitmentId: cm.id, detail: 'Follow-up reminder added to Commitment Radar.' };
      }
    } catch (err) {
      finalStatus = 'FAILED';
      result = { error: err instanceof Error ? err.message : String(err) };
    }

    const updated = await prisma.voiceProposedAction.update({
      where: { id: action.id },
      data: { status: finalStatus, executionResultJson: result as object, resolvedAt: new Date() },
    });
    await prisma.auditLog.create({
      data: {
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        action: `voice_action.${finalStatus.toLowerCase()}`,
        resource: 'VoiceProposedAction',
        resourceId: action.id,
        details: { toolName: action.toolName, ...result },
      },
    });
    return { ok: finalStatus === 'EXECUTED', idempotentReplay: false, action: updated, result };
  }
}
