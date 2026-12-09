import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  calculateDeliveryPaymentSplit,
  calculateOrderTotals,
  formatOrdersCsv,
  formatWhatsAppReceiptText,
  matchOrderTextToRateList,
} from '@tazko/commerce';
import { prisma } from '@tazko/database';
import { generateSecureToken, hashToken } from '@tazko/security';
import { getPlanEntitlements } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { extractDocumentText } from '../../common/document-parser.js';
import { PublicRoute, RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { RealtimeService } from '../../common/realtime.gateway.js';

const RateListItemSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.string().max(60).default('General'),
  unit: z.string().max(30).default('kg'),
  unitPrice: z.union([z.number().min(0), z.string().regex(/^\d+(\.\d{1,2})?$/)]),
  aliases: z.array(z.string().max(60)).default([]),
  active: z.boolean().default(true),
});

const CreateOrderSchema = z.object({
  customerId: z.string(),
  sourceConversationId: z.string().optional(),
  sourceMessageId: z.string().optional(),
  sourceChannel: z
    .enum(['WHATSAPP', 'TELEGRAM', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'GMAIL', 'OUTLOOK', 'SMS', 'LINKEDIN', 'X_DM'])
    .default('WHATSAPP'),
  items: z
    .array(
      z.object({
        rateListItemId: z.string().optional(),
        name: z.string().min(1).max(160),
        unit: z.string().max(30).default('pcs'),
        quantity: z.union([z.number().positive(), z.string()]),
        unitPrice: z.union([z.number().min(0), z.string()]),
      }),
    )
    .min(1),
  discount: z.union([z.number().min(0), z.string()]).default(0),
  tax: z.union([z.number().min(0), z.string()]).default(0),
  deliveryFee: z.union([z.number().min(0), z.string()]).default(0),
  deliveryAddress: z.string().max(400).optional(),
  deliveryNotes: z.string().max(500).optional(),
  confirmImmediately: z.boolean().default(false),
});

const CompleteDeliverySchema = z.object({
  paymentMode: z.enum(['FULL_CASH', 'PARTIAL_CASH_UDHAAR', 'FULL_UDHAAR', 'DIGITAL_TRANSFER']),
  cashCollected: z.union([z.number().min(0), z.string()]).optional(),
  deliveryAddress: z.string().max(400).optional(),
  deliveryNotes: z.string().max(500).optional(),
  proofPhotoUrl: z.string().max(500).optional(),
  gpsPinUrl: z.string().max(300).optional(),
  failed: z.boolean().default(false),
  failureReason: z.string().max(300).optional(),
});

@ApiTags('Dukan Commerce, Orders & Rider Portal')
@Controller('api/v1')
export class CommerceController {
  constructor(@Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  // ============================================================================
  // Shop Rate List CRUD & Auto-Bill Parser
  // ============================================================================

  @RequirePermission('ratelist:read')
  @Get('workspaces/:workspaceId/rate-list')
  async listRateList(@Param('workspaceId') workspaceId: string) {
    const items = await prisma.rateListItem.findMany({
      where: { workspaceId },
      include: { history: { orderBy: { createdAt: 'desc' }, take: 5 } },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return { items };
  }

  @RequirePermission('ratelist:write')
  @Post('workspaces/:workspaceId/rate-list')
  async createRateListItem(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = RateListItemSchema.parse(body);
    const item = await prisma.rateListItem.create({
      data: {
        workspaceId,
        name: data.name,
        category: data.category,
        unit: data.unit,
        unitPrice: new Decimal(data.unitPrice).toFixed(2),
        aliases: data.aliases,
        active: data.active,
      },
    });
    return { item };
  }

  @RequirePermission('ratelist:write')
  @Patch('workspaces/:workspaceId/rate-list/:itemId')
  async updateRateListItem(
    @Param('workspaceId') workspaceId: string,
    @Param('itemId') itemId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = RateListItemSchema.partial().extend({ reason: z.string().max(200).optional() }).parse(body);
    const existing = await prisma.rateListItem.findFirst({ where: { id: itemId, workspaceId } });
    if (!existing) throw new NotFoundException('Rate list item not found');

    const newPriceStr = data.unitPrice !== undefined ? new Decimal(data.unitPrice).toFixed(2) : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      if (newPriceStr && newPriceStr !== existing.unitPrice.toString()) {
        await tx.rateListHistory.create({
          data: {
            rateListItemId: existing.id,
            oldPrice: existing.unitPrice,
            newPrice: newPriceStr,
            changedBy: req.auth!.name,
            reason: data.reason ?? 'Manual rate update',
          },
        });
      }
      return tx.rateListItem.update({
        where: { id: itemId },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.category !== undefined ? { category: data.category } : {}),
          ...(data.unit !== undefined ? { unit: data.unit } : {}),
          ...(newPriceStr !== undefined ? { unitPrice: newPriceStr } : {}),
          ...(data.aliases !== undefined ? { aliases: data.aliases } : {}),
          ...(data.active !== undefined ? { active: data.active } : {}),
        },
      });
    });

    return { item: updated };
  }

  @RequirePermission('ratelist:write')
  @Delete('workspaces/:workspaceId/rate-list/:itemId')
  async deleteRateListItem(@Param('workspaceId') workspaceId: string, @Param('itemId') itemId: string) {
    await prisma.rateListItem.deleteMany({ where: { id: itemId, workspaceId } });
    return { ok: true };
  }

  @RequirePermission('orders:write')
  @Post('workspaces/:workspaceId/rate-list/calculate')
  async calculateFromText(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const { orderText } = z.object({ orderText: z.string().min(1).max(2000) }).parse(body);
    const items = await prisma.rateListItem.findMany({ where: { workspaceId, active: true } });
    const parsed = matchOrderTextToRateList(
      orderText,
      items.map((i) => ({
        id: i.id,
        name: i.name,
        unit: i.unit,
        unitPrice: i.unitPrice.toString(),
        aliases: i.aliases,
        active: i.active,
      })),
    );
    return { parsed };
  }

  @RequirePermission('ratelist:write')
  @Post('workspaces/:workspaceId/rate-list/import')
  async importRateListFile(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    const file = await (req as unknown as { file: () => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }).file();
    if (!file) throw new BadRequestException('Multipart CSV or Excel file is required');
    const buffer = await file.toBuffer();
    const parsed = await extractDocumentText({ buffer, mimeType: file.mimetype, fileName: file.filename });
    const rows = parsed.rows ?? [];
    if (rows.length === 0) throw new BadRequestException('No product rows found in spreadsheet (expected columns: name, unit, unitPrice, aliases)');

    let imported = 0;
    for (const row of rows.slice(0, 500)) {
      const name = String(row.name ?? row.Name ?? row.product ?? row.Product ?? '').trim();
      const priceRaw = row.unitPrice ?? row.price ?? row.Price ?? row.rate ?? row.Rate;
      if (!name || priceRaw === undefined || Number.isNaN(Number(priceRaw))) continue;
      const unit = String(row.unit ?? row.Unit ?? 'kg').trim() || 'kg';
      const category = String(row.category ?? row.Category ?? 'General').trim() || 'General';
      const aliases = String(row.aliases ?? row.Aliases ?? '')
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await prisma.rateListItem.create({
        data: { workspaceId, name, category, unit, unitPrice: new Decimal(String(priceRaw)).toFixed(2), aliases },
      });
      imported++;
    }
    return { ok: true, imported };
  }

  // ============================================================================
  // Orders Lifecycle & Deterministic Billing + CSV Export
  // ============================================================================

  @RequirePermission('orders:read')
  @Get('workspaces/:workspaceId/orders')
  async listOrders(@Param('workspaceId') workspaceId: string) {
    const orders = await prisma.order.findMany({
      where: { workspaceId },
      include: {
        customer: { select: { id: true, name: true, phone: true, savedAddress: true, khataBalance: true } },
        rider: { select: { id: true, name: true, phone: true } },
        items: true,
        events: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { orders };
  }

  @RequirePermission('orders:read')
  @Get('workspaces/:workspaceId/orders/export.csv')
  async exportOrdersCsv(@Param('workspaceId') workspaceId: string, @Res() reply: FastifyReply) {
    const orders = await prisma.order.findMany({
      where: { workspaceId },
      include: { customer: true, items: true },
      orderBy: { createdAt: 'desc' },
    });
    const csv = formatOrdersCsv(
      orders.map((o) => ({
        orderNumber: o.orderNumber,
        customerName: o.customer.name,
        channel: o.sourceChannel,
        itemsSummary: o.items.map((i) => `${i.quantity} ${i.unit} ${i.name}`).join('; '),
        grandTotal: o.grandTotal.toString(),
        paymentStatus: o.paymentStatus,
        deliveryStatus: o.status,
        createdAt: o.createdAt.toISOString(),
      })),
    );
    void reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="tazko-orders.csv"')
      .send(csv);
  }

  @RequirePermission('orders:write')
  @Post('workspaces/:workspaceId/orders')
  async createOrder(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreateOrderSchema.parse(body);
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);
    const [ws, monthlyOrderCount, customer] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.order.count({ where: { workspaceId, createdAt: { gte: startOfMonth } } }),
      prisma.customer.findFirst({ where: { id: data.customerId, workspaceId } }),
    ]);
    const limits = getPlanEntitlements(ws.subscriptionTier);
    if (monthlyOrderCount >= limits.maxMonthlyOrders) {
      throw new ForbiddenException(`Plan limit reached (${limits.displayName}: max ${limits.maxMonthlyOrders} monthly orders).`);
    }
    if (!customer) throw new NotFoundException('Customer not found in workspace');

    const totals = calculateOrderTotals({
      items: data.items,
      discount: data.discount,
      tax: data.tax,
      deliveryFee: data.deliveryFee,
    });

    const count = await prisma.order.count({ where: { workspaceId } });
    const orderNumber = `TZ-${String(1001 + count).padStart(4, '0')}`;
    const initialStatus = data.confirmImmediately ? 'CONFIRMED' : 'DRAFT';

    const order = await prisma.order.create({
      data: {
        workspaceId,
        orderNumber,
        customerId: data.customerId,
        sourceConversationId: data.sourceConversationId,
        sourceMessageId: data.sourceMessageId,
        sourceChannel: data.sourceChannel,
        status: initialStatus,
        subtotal: totals.subtotal,
        discount: totals.discount,
        tax: totals.tax,
        deliveryFee: totals.deliveryFee,
        grandTotal: totals.grandTotal,
        deliveryAddress: data.deliveryAddress ?? customer.savedAddress,
        deliveryNotes: data.deliveryNotes,
        items: {
          create: data.items.map((i) => {
            const qty = new Decimal(i.quantity);
            const price = new Decimal(i.unitPrice);
            return {
              rateListItemId: i.rateListItemId,
              name: i.name,
              unit: i.unit,
              quantity: qty.toString(),
              unitPrice: price.toFixed(2),
              lineTotal: qty.times(price).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
            };
          }),
        },
        events: {
          create: {
            eventType: `ORDER_${initialStatus}`,
            actor: req.auth!.name,
            note: `Order created with deterministic grand total ${totals.grandTotal}`,
          },
        },
      },
      include: { items: true, customer: true, events: true },
    });

    this.realtime.emitToWorkspace(workspaceId, 'order:updated', { orderId: order.id, status: order.status });
    return { order };
  }

  @RequirePermission('orders:write')
  @Patch('workspaces/:workspaceId/orders/:orderId/status')
  async updateOrderStatus(
    @Param('workspaceId') workspaceId: string,
    @Param('orderId') orderId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { status, note } = z
      .object({
        status: z.enum([
          'DRAFT',
          'PENDING_CONFIRMATION',
          'CONFIRMED',
          'PREPARING',
          'READY_FOR_DISPATCH',
          'ASSIGNED_TO_RIDER',
          'OUT_FOR_DELIVERY',
          'DELIVERED',
          'FAILED_DELIVERY',
          'CANCELLED',
          'RETURNED',
        ]),
        note: z.string().max(300).optional(),
      })
      .parse(body);

    const existing = await prisma.order.findFirst({ where: { id: orderId, workspaceId } });
    if (!existing) throw new NotFoundException('Order not found');

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        status,
        events: {
          create: {
            eventType: `STATUS_${status}`,
            actor: req.auth!.name,
            note,
          },
        },
      },
      include: { items: true, customer: true, rider: true },
    });

    this.realtime.emitToWorkspace(workspaceId, 'order:updated', { orderId: updated.id, status: updated.status });
    return { order: updated };
  }

  @RequirePermission('orders:write')
  @Patch('workspaces/:workspaceId/orders/:orderId')
  async editDraftOrder(
    @Param('workspaceId') workspaceId: string,
    @Param('orderId') orderId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = z
      .object({
        items: z
          .array(
            z.object({
              rateListItemId: z.string().optional(),
              name: z.string().min(1).max(160),
              unit: z.string().max(30).default('pcs'),
              quantity: z.union([z.number().positive(), z.string()]),
              unitPrice: z.union([z.number().min(0), z.string()]),
            }),
          )
          .min(1)
          .optional(),
        discount: z.union([z.number().min(0), z.string()]).optional(),
        tax: z.union([z.number().min(0), z.string()]).optional(),
        deliveryFee: z.union([z.number().min(0), z.string()]).optional(),
        deliveryAddress: z.string().max(400).optional(),
        deliveryNotes: z.string().max(500).optional(),
      })
      .parse(body);

    const existing = await prisma.order.findFirst({ where: { id: orderId, workspaceId }, include: { items: true } });
    if (!existing) throw new NotFoundException('Order not found');
    if (existing.status === 'DELIVERED' || existing.status === 'CANCELLED') {
      throw new BadRequestException(`Cannot edit an order in status ${existing.status}`);
    }

    const lineItems = data.items ?? existing.items.map((i) => ({
      rateListItemId: i.rateListItemId ?? undefined,
      name: i.name,
      unit: i.unit,
      quantity: i.quantity.toString(),
      unitPrice: i.unitPrice.toString(),
    }));
    const totals = calculateOrderTotals({
      items: lineItems,
      discount: data.discount ?? existing.discount.toString(),
      tax: data.tax ?? existing.tax.toString(),
      deliveryFee: data.deliveryFee ?? existing.deliveryFee.toString(),
    });

    const updated = await prisma.$transaction(async (tx) => {
      if (data.items) {
        await tx.orderItem.deleteMany({ where: { orderId } });
      }
      return tx.order.update({
        where: { id: orderId },
        data: {
          subtotal: totals.subtotal,
          discount: totals.discount,
          tax: totals.tax,
          deliveryFee: totals.deliveryFee,
          grandTotal: totals.grandTotal,
          ...(data.deliveryAddress !== undefined ? { deliveryAddress: data.deliveryAddress } : {}),
          ...(data.deliveryNotes !== undefined ? { deliveryNotes: data.deliveryNotes } : {}),
          ...(data.items
            ? {
                items: {
                  create: data.items.map((i) => {
                    const qty = new Decimal(i.quantity);
                    const price = new Decimal(i.unitPrice);
                    return {
                      rateListItemId: i.rateListItemId,
                      name: i.name,
                      unit: i.unit,
                      quantity: qty.toString(),
                      unitPrice: price.toFixed(2),
                      lineTotal: qty.times(price).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
                    };
                  }),
                },
              }
            : {}),
          events: { create: { eventType: 'ORDER_EDITED', actor: req.auth!.name, note: `Updated grandTotal=${totals.grandTotal}` } },
        },
        include: { items: true, customer: true, rider: true },
      });
    });

    return { order: updated };
  }

  @RequirePermission('orders:read')
  @Get('workspaces/:workspaceId/orders/:orderId/parchi')
  async getOrderParchi(@Param('workspaceId') workspaceId: string, @Param('orderId') orderId: string) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, workspaceId },
      include: { workspace: true, customer: true, items: true, rider: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    const whatsappText = formatWhatsAppReceiptText({
      shopName: order.workspace.name,
      orderNumber: order.orderNumber,
      customerName: order.customer.name,
      items: order.items.map((i) => ({
        name: i.name,
        quantity: i.quantity.toString(),
        unit: i.unit,
        lineTotal: i.lineTotal.toString(),
      })),
      grandTotal: order.grandTotal.toString(),
      cashCollected: order.cashCollected.toString(),
      udhaarAdded: order.udhaarAdded.toString(),
      newKhataBalance: order.customer.khataBalance.toString(),
      currency: order.currency,
      includeWatermark: order.workspace.subscriptionTier === 'FREE_DUKAN',
    });

    return {
      parchi: {
        orderNumber: order.orderNumber,
        shopName: order.workspace.name,
        paymentAccountDetails: order.workspace.paymentAccountDetails,
        customerName: order.customer.name,
        customerPhone: order.customer.phone,
        deliveryAddress: order.deliveryAddress ?? order.customer.savedAddress,
        riderName: order.rider?.name ?? null,
        items: order.items,
        subtotal: order.subtotal.toString(),
        discount: order.discount.toString(),
        tax: order.tax.toString(),
        deliveryFee: order.deliveryFee.toString(),
        grandTotal: order.grandTotal.toString(),
        cashCollected: order.cashCollected.toString(),
        udhaarAdded: order.udhaarAdded.toString(),
        customerKhataBalance: order.customer.khataBalance.toString(),
        currency: order.currency,
        status: order.status,
        paymentStatus: order.paymentStatus,
        whatsappText,
      },
    };
  }

  // ============================================================================
  // Riders CRUD & Secure Expiring Rider Portal Token Issuance
  // ============================================================================

  @RequirePermission('inbox:read')
  @Get('workspaces/:workspaceId/riders')
  async listRiders(@Param('workspaceId') workspaceId: string) {
    const riders = await prisma.rider.findMany({
      where: { workspaceId },
      include: { _count: { select: { orders: true } } },
      orderBy: { name: 'asc' },
    });
    return { riders };
  }

  @RequirePermission('riders:manage')
  @Post('workspaces/:workspaceId/riders')
  async createRider(@Param('workspaceId') workspaceId: string, @Body() body: unknown) {
    const data = z
      .object({
        name: z.string().min(2).max(120),
        phone: z.string().min(6).max(32),
        vehicleInfo: z.string().max(120).optional(),
      })
      .parse(body);
    const rider = await prisma.rider.create({ data: { workspaceId, ...data } });
    return { rider };
  }

  @RequirePermission('riders:manage')
  @Post('workspaces/:workspaceId/orders/:orderId/assign-rider')
  async assignRider(
    @Param('workspaceId') workspaceId: string,
    @Param('orderId') orderId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { riderId, expiresInHours = 24 } = z
      .object({ riderId: z.string().optional(), expiresInHours: z.number().min(1).max(72).default(24) })
      .parse(body ?? {});

    const order = await prisma.order.findFirst({ where: { id: orderId, workspaceId } });
    if (!order) throw new NotFoundException('Order not found');

    let resolvedRiderId = riderId;
    if (resolvedRiderId) {
      const rider = await prisma.rider.findFirst({ where: { id: resolvedRiderId, workspaceId } });
      if (!rider) throw new NotFoundException('Rider not found in workspace');
    }

    const rawRiderToken = generateSecureToken(24);
    const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        riderId: resolvedRiderId,
        status: 'ASSIGNED_TO_RIDER',
        riderTokenHash: hashToken(rawRiderToken),
        riderTokenExpiresAt: expiresAt,
        events: {
          create: {
            eventType: 'ASSIGNED_TO_RIDER',
            actor: req.auth!.name,
            note: `Scoped expiring rider link issued (expires ${expiresAt.toISOString()})`,
          },
        },
      },
      include: { rider: true, customer: true, items: true },
    });

    return {
      order: updated,
      riderToken: rawRiderToken,
      riderPortalPath: `/rider/${rawRiderToken}`,
      expiresAt,
    };
  }

  // ============================================================================
  // Scoped Mobile Rider Portal (ZERO access to unrelated customers/chats/khata!)
  // ============================================================================

  @PublicRoute()
  @Get('rider/:token')
  async getScopedRiderOrder(@Param('token') rawToken: string) {
    const order = await prisma.order.findUnique({
      where: { riderTokenHash: hashToken(rawToken) },
      include: {
        workspace: { select: { name: true, currency: true, paymentAccountDetails: true } },
        customer: { select: { name: true, phone: true, savedAddress: true, gpsPinUrl: true } },
        rider: { select: { name: true, phone: true } },
        items: true,
      },
    });

    if (!order || !order.riderTokenExpiresAt || order.riderTokenExpiresAt < new Date()) {
      throw new NotFoundException('Rider delivery link is invalid or expired');
    }

    // Strictly scoped payload — never exposes customer's khataBalance, conversations, or other orders!
    return {
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        grandTotal: order.grandTotal.toString(),
        cashCollected: order.cashCollected.toString(),
        udhaarAdded: order.udhaarAdded.toString(),
        currency: order.currency,
        deliveryAddress: order.deliveryAddress ?? order.customer.savedAddress,
        gpsPinUrl: order.deliveredGpsPin ?? order.customer.gpsPinUrl,
        deliveryNotes: order.deliveryNotes,
        shopName: order.workspace.name,
        paymentAccountDetails: order.workspace.paymentAccountDetails,
        customerName: order.customer.name,
        customerPhone: order.customer.phone,
        riderName: order.rider?.name ?? 'Assigned Rider',
        items: order.items.map((i) => ({
          name: i.name,
          unit: i.unit,
          quantity: i.quantity.toString(),
          unitPrice: i.unitPrice.toString(),
          lineTotal: i.lineTotal.toString(),
        })),
      },
    };
  }

  /**
   * Transactional & Idempotent Delivery Completion:
   * - Updates Order status + cash/digital/udhaar split
   * - Updates Customer Khata Balance + immutable KhataTransaction EXACTLY ONCE
   * - Auto-saves & verifies provisional Customer profile + delivery address
   */
  @PublicRoute()
  @Post('rider/:token/complete')
  async completeRiderDelivery(@Param('token') rawToken: string, @Body() body: unknown) {
    const data = CompleteDeliverySchema.parse(body);
    const order = await prisma.order.findUnique({
      where: { riderTokenHash: hashToken(rawToken) },
      include: { customer: true, items: true, workspace: true },
    });

    if (!order || !order.riderTokenExpiresAt || order.riderTokenExpiresAt < new Date()) {
      throw new NotFoundException('Rider delivery link is invalid or expired');
    }

    if (data.failed) {
      const failedOrder = await prisma.order.update({
        where: { id: order.id },
        data: {
          status: 'FAILED_DELIVERY',
          deliveryNotes: data.failureReason ?? data.deliveryNotes ?? 'Delivery failed',
          events: {
            create: {
              eventType: 'FAILED_DELIVERY',
              actor: 'Rider Portal',
              note: data.failureReason ?? 'Rider reported failed delivery',
            },
          },
        },
      });
      return { ok: true, idempotentReplay: false, order: failedOrder };
    }

    const idempotencyKey = `delivery_${order.id}`;

    // Idempotency check: if already delivered with this key, return cleanly WITHOUT double-posting Khata!
    if (order.deliveryIdempotencyKey === idempotencyKey || order.status === 'DELIVERED') {
      return {
        ok: true,
        idempotentReplay: true,
        order,
        message: 'Delivery already recorded (idempotent guard prevented duplicate ledger update)',
      };
    }

    let split;
    try {
      split = calculateDeliveryPaymentSplit({
        grandTotal: order.grandTotal.toString(),
        paymentMode: data.paymentMode,
        cashCollected: data.cashCollected,
      });
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Invalid payment split');
    }

    const result = await prisma.$transaction(async (tx) => {
      // Lock Order & Customer rows FOR UPDATE to prevent concurrent double-delivery or Khata drift!
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`;
      const lockedOrder = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
      if (lockedOrder.deliveryIdempotencyKey === idempotencyKey || lockedOrder.status === 'DELIVERED') {
        return { idempotentReplay: true as const, updatedOrder: lockedOrder };
      }

      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${order.customerId} FOR UPDATE`;
      const freshCustomer = await tx.customer.findUniqueOrThrow({ where: { id: order.customerId } });
      const currentBal = new Decimal(freshCustomer.khataBalance.toString());
      const udhaarDec = new Decimal(split.udhaarAdded);
      const newBalance = currentBal.plus(udhaarDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'DELIVERED',
          paymentStatus: split.paymentStatus,
          paymentVerificationStatus:
            data.paymentMode === 'DIGITAL_TRANSFER' ? 'EXTRACTED_UNVERIFIED' : 'MANUALLY_CONFIRMED',
          cashCollected: split.cashCollected,
          digitalCollected: split.digitalCollected,
          udhaarAdded: split.udhaarAdded,
          deliveryAddress: data.deliveryAddress ?? order.deliveryAddress,
          deliveryNotes: data.deliveryNotes ?? order.deliveryNotes,
          proofPhotoUrl: data.proofPhotoUrl,
          deliveredGpsPin: data.gpsPinUrl,
          deliveredAt: new Date(),
          deliveryIdempotencyKey: idempotencyKey,
          events: {
            create: {
              eventType: 'DELIVERED',
              actor: 'Rider Portal',
              note: `PaymentMode=${data.paymentMode}, Cash=${split.cashCollected}, Udhaar=${split.udhaarAdded}`,
            },
          },
        },
        include: { items: true },
      });

      // Auto-save provisional customer + update verified address & khataBalance
      const updatedCustomer = await tx.customer.update({
        where: { id: freshCustomer.id },
        data: {
          isProvisional: false,
          verifiedByRider: true,
          ...(data.deliveryAddress ? { savedAddress: data.deliveryAddress } : {}),
          ...(data.gpsPinUrl ? { gpsPinUrl: data.gpsPinUrl } : {}),
          khataBalance: newBalance.toFixed(2),
        },
      });

      let khataTx = null;
      if (udhaarDec.gt(0)) {
        khataTx = await tx.khataTransaction.create({
          data: {
            workspaceId: order.workspaceId,
            customerId: freshCustomer.id,
            orderId: order.id,
            type: 'CREDIT_SALE',
            source: 'ORDER_DELIVERY',
            amount: udhaarDec.toFixed(2),
            balanceAfter: newBalance.toFixed(2),
            note: `Order ${order.orderNumber} delivery (${data.paymentMode}: Cash ${split.cashCollected}, Udhaar ${split.udhaarAdded})`,
            idempotencyKey,
          },
        });
      }

      const receiptText = formatWhatsAppReceiptText({
        shopName: order.workspace.name,
        orderNumber: order.orderNumber,
        customerName: updatedCustomer.name,
        items: updatedOrder.items.map((i) => ({
          name: i.name,
          quantity: i.quantity.toString(),
          unit: i.unit,
          lineTotal: i.lineTotal.toString(),
        })),
        grandTotal: updatedOrder.grandTotal.toString(),
        cashCollected: split.cashCollected,
        udhaarAdded: split.udhaarAdded,
        newKhataBalance: newBalance.toFixed(2),
        currency: order.currency,
        includeWatermark: order.workspace.subscriptionTier === 'FREE_DUKAN',
      });

      return { idempotentReplay: false as const, updatedOrder, updatedCustomer, khataTx, receiptText };
    });

    if (result.idempotentReplay) {
      return {
        ok: true,
        idempotentReplay: true,
        order: result.updatedOrder,
        message: 'Delivery already recorded (concurrent idempotent lock prevented duplicate ledger update)',
      };
    }

    this.realtime.emitToWorkspace(order.workspaceId, 'order:delivered', {
      orderId: order.id,
      customerId: order.customerId,
      cashCollected: split.cashCollected,
      udhaarAdded: split.udhaarAdded,
      newKhataBalance: result.updatedCustomer.khataBalance.toString(),
    });

    await prisma.notification.create({
      data: {
        workspaceId: order.workspaceId,
        title: `Order ${order.orderNumber} delivered`,
        body: `${result.updatedCustomer.name}: Cash ${split.cashCollected}, Udhaar +${split.udhaarAdded} (New Khata: ${result.updatedCustomer.khataBalance.toString()})`,
        severity:
          Number(result.updatedCustomer.creditLimit) > 0 &&
          Number(result.updatedCustomer.khataBalance) > Number(result.updatedCustomer.creditLimit)
            ? 'WARN'
            : 'INFO',
        linkUrl: '/orders',
      },
    });

    return {
      ok: true,
      idempotentReplay: false,
      order: result.updatedOrder,
      customerAutoSaved: true,
      newKhataBalance: result.updatedCustomer.khataBalance.toString(),
      khataTransactionId: result.khataTx?.id ?? null,
      receiptText: result.receiptText,
    };
  }
}
