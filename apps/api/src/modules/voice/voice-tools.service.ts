import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { calculateOrderTotals, matchOrderTextToRateList } from '@tazko/commerce';
import { getConnector } from '@tazko/connectors';
import { prisma } from '@tazko/database';
import { decryptSecret, generateSecureToken, hashToken } from '@tazko/security';
import { hasPermission, type WorkspaceRole } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import { z } from 'zod';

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
    description: 'Compute deterministic daily sales, cash collected, and credit added for today.',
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
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const [unreadCount, openConvs, todayOrders, pendingOrders, khataAgg, overdueCommitments] = await Promise.all([
          prisma.conversation.count({ where: { workspaceId: ctx.workspaceId, aiFirewallLocked: false, unreadCount: { gt: 0 } } }),
          prisma.conversation.count({ where: { workspaceId: ctx.workspaceId, aiFirewallLocked: false, status: { in: ['OPEN', 'PENDING'] } } }),
          prisma.order.findMany({ where: { workspaceId: ctx.workspaceId, createdAt: { gte: startOfDay }, status: { not: 'CANCELLED' } } }),
          prisma.order.count({ where: { workspaceId: ctx.workspaceId, status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY_FOR_DISPATCH', 'ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] } } }),
          prisma.customer.aggregate({ where: { workspaceId: ctx.workspaceId, khataBalance: { gt: 0 } }, _sum: { khataBalance: true }, _count: true }),
          prisma.commitment.count({ where: { workspaceId: ctx.workspaceId, status: 'OVERDUE' } }),
        ]);
        const todaySales = todayOrders.reduce((acc, o) => acc.plus(o.grandTotal.toString()), new Decimal(0)).toFixed(2);
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            workspaceName: ws.name,
            currency: ws.currency,
            unreadConversations: unreadCount,
            openConversations: openConvs,
            todayOrdersCount: todayOrders.length,
            todaySalesTotal: todaySales,
            pendingOrdersCount: pendingOrders,
            outstandingKhataTotal: Number(khataAgg._sum.khataBalance ?? 0).toFixed(2),
            activeDebtorsCount: khataAgg._count,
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
        const orders = await prisma.order.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY_FOR_DISPATCH', 'ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] },
            ...(lockedIds.length > 0 ? { OR: [{ sourceConversationId: null }, { sourceConversationId: { notIn: lockedIds } }] } : {}),
          },
          include: { customer: { select: { name: true, phone: true } }, rider: { select: { name: true } }, items: true },
          orderBy: { createdAt: 'desc' },
          take: 15,
        });
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: orders.map((o) => ({
            orderNumber: o.orderNumber,
            customerName: o.customer.name,
            status: o.status,
            paymentStatus: o.paymentStatus,
            grandTotal: `${o.currency} ${o.grandTotal.toString()}`,
            rider: o.rider?.name ?? 'Unassigned',
            itemsCount: o.items.length,
          })),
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
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const orders = await prisma.order.findMany({
          where: { workspaceId: ctx.workspaceId, createdAt: { gte: startOfDay }, status: { not: 'CANCELLED' } },
        });
        const total = orders.reduce((s, o) => s.plus(o.grandTotal.toString()), new Decimal(0));
        const cash = orders.reduce((s, o) => s.plus(o.cashCollected.toString()), new Decimal(0));
        const udhaar = orders.reduce((s, o) => s.plus(o.udhaarAdded.toString()), new Decimal(0));
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            currency: ws.currency,
            ordersToday: orders.length,
            deliveredCount: orders.filter((o) => o.status === 'DELIVERED').length,
            grossSales: total.toFixed(2),
            cashCollected: cash.toFixed(2),
            udhaarAdded: udhaar.toFixed(2),
          },
        };
      }

      case 'get_outstanding_credit_balances': {
        this.assertPerm(ctx.role, 'khata:read');
        const customers = await prisma.customer.findMany({
          where: { workspaceId: ctx.workspaceId, khataBalance: { gt: 0 } },
          orderBy: { khataBalance: 'desc' },
          take: 15,
        });
        const total = customers.reduce((s, c) => s.plus(c.khataBalance.toString()), new Decimal(0));
        return {
          toolName,
          kind: 'READ_ONLY',
          ok: true,
          data: {
            currency: ws.currency,
            totalReceivable: total.toFixed(2),
            customers: customers.map((c) => ({
              name: c.name,
              phone: c.phone,
              khataBalance: c.khataBalance.toString(),
              creditLimit: c.creditLimit.toString(),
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
