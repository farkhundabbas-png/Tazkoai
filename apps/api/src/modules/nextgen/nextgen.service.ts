import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AiGateway, type AiProviderConfig } from '@tazko/ai';
import {
  buildMinimalPdfBuffer,
  calculateOrderTotals,
  computePredictiveReorderRadar,
  computeSmartWasooliTiming,
  normalizeAliasKey,
  resolveProductByAlias,
  verifyNumericPreservation,
} from '@tazko/commerce';
import { Prisma, prisma } from '@tazko/database';
import { decryptSecret, hashToken } from '@tazko/security';
import { roundMoney, type WorkspaceRole } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import crypto from 'node:crypto';
import { FinanceService } from '../finance/finance.service.js';
import { VoiceOrchestratorService } from '../voice/voice-orchestrator.service.js';

@Injectable()
export class NextGenService {
  private readonly gateway = new AiGateway();

  constructor(
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(VoiceOrchestratorService) private readonly voiceOrchestrator: VoiceOrchestratorService,
  ) {}

  // ============================================================================
  // 1. Mutual Trust Ledger (Entry-Scoped Opaque Hashed Links, Confirm/Dispute)
  // ============================================================================

  async createMutualLedgerLink(params: {
    workspaceId: string;
    userId: string;
    customerId: string;
    scopeType: 'ORDER' | 'PAYMENT' | 'KHATA_ENTRY' | 'STATEMENT';
    scopeEntityId?: string | null;
    expiresInHours?: number;
  }) {
    const customer = await prisma.customer.findFirst({ where: { id: params.customerId, workspaceId: params.workspaceId } });
    if (!customer) throw new NotFoundException('Customer not found in workspace');

    if (params.scopeType === 'ORDER' && params.scopeEntityId) {
      const order = await prisma.order.findFirst({
        where: { id: params.scopeEntityId, workspaceId: params.workspaceId, customerId: customer.id },
      });
      if (!order) throw new NotFoundException('Order not found for customer');
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const hours = Math.min(24 * 30, Math.max(1, params.expiresInHours ?? 72));
    const expiresAt = new Date(Date.now() + hours * 3600 * 1000);

    const link = await prisma.mutualLedgerLink.create({
      data: {
        workspaceId: params.workspaceId,
        customerId: customer.id,
        scopeType: params.scopeType,
        scopeEntityId: params.scopeEntityId ?? null,
        tokenHash,
        status: 'ACTIVE',
        expiresAt,
        createdByUserId: params.userId,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        action: 'MUTUAL_LEDGER_LINK_CREATED',
        resource: 'MutualLedgerLink',
        resourceId: link.id,
        details: { scopeType: params.scopeType, scopeEntityId: params.scopeEntityId ?? null, expiresAt: expiresAt.toISOString() },
      },
    });

    return {
      link,
      rawToken,
      publicPath: `/passbook/${rawToken}`,
    };
  }

  async listMutualLedgerLinks(workspaceId: string) {
    const links = await prisma.mutualLedgerLink.findMany({
      where: { workspaceId },
      include: { customer: { select: { id: true, name: true, phone: true, khataBalance: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { links };
  }

  async revokeMutualLedgerLink(workspaceId: string, userId: string, linkId: string) {
    const link = await prisma.mutualLedgerLink.findFirst({ where: { id: linkId, workspaceId } });
    if (!link) throw new NotFoundException('Mutual ledger link not found');
    const updated = await prisma.mutualLedgerLink.update({
      where: { id: link.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
    await prisma.auditLog.create({
      data: { workspaceId, userId, action: 'MUTUAL_LEDGER_LINK_REVOKED', resource: 'MutualLedgerLink', resourceId: link.id },
    });
    return { link: updated };
  }

  async resolveMutualLedgerDispute(workspaceId: string, userId: string, linkId: string, resolutionNote: string) {
    const link = await prisma.mutualLedgerLink.findFirst({ where: { id: linkId, workspaceId } });
    if (!link) throw new NotFoundException('Mutual ledger link not found');
    const updated = await prisma.mutualLedgerLink.update({
      where: { id: link.id },
      data: {
        status: 'CONFIRMED',
        resolutionNote,
        resolvedByUserId: userId,
        resolvedAt: new Date(),
      },
    });
    await prisma.auditLog.create({
      data: { workspaceId, userId, action: 'MUTUAL_LEDGER_DISPUTE_RESOLVED', resource: 'MutualLedgerLink', resourceId: link.id, details: { resolutionNote } },
    });
    return { link: updated };
  }

  /** Public, minimal-exposure, entry-scoped customer passbook lookup (NEVER exposes other customers or full private history!). */
  async getPublicPassbook(rawToken: string) {
    const tokenHash = hashToken(rawToken);
    const link = await prisma.mutualLedgerLink.findUnique({
      where: { tokenHash },
      include: {
        workspace: { select: { id: true, name: true, currency: true } },
        customer: { select: { id: true, name: true, khataBalance: true } },
      },
    });
    if (!link) throw new NotFoundException('Passbook link not found');
    if (link.status === 'REVOKED' || link.revokedAt) {
      throw new ForbiddenException('This passbook link has been revoked by the shop.');
    }
    if (link.expiresAt.getTime() < Date.now()) {
      throw new ForbiddenException('This passbook link has expired.');
    }

    await prisma.mutualLedgerLink.update({
      where: { id: link.id },
      data: { viewedCount: { increment: 1 }, lastViewedAt: new Date() },
    });

    let scopedOrder: Record<string, unknown> | null = null;
    let scopedPayment: Record<string, unknown> | null = null;
    let scopedKhata: Array<Record<string, unknown>> = [];

    if (link.scopeType === 'ORDER' && link.scopeEntityId) {
      const order = await prisma.order.findFirst({
        where: { id: link.scopeEntityId, workspaceId: link.workspaceId, customerId: link.customerId },
        include: { items: true },
      });
      if (order) {
        scopedOrder = {
          orderNumber: order.orderNumber,
          status: order.status,
          paymentStatus: order.paymentStatus,
          grandTotal: roundMoney(order.grandTotal.toString()),
          paidAllocated: roundMoney(order.paidAllocated.toString()),
          cashCollected: roundMoney(order.cashCollected.toString()),
          udhaarAdded: roundMoney(order.udhaarAdded.toString()),
          proofPhotoUrl: order.proofPhotoUrl,
          deliveredAt: order.deliveredAt?.toISOString() ?? null,
          items: order.items.map((it) => ({
            name: it.name,
            unit: it.unit,
            quantity: it.quantity.toString(),
            unitPrice: roundMoney(it.unitPrice.toString()),
            lineTotal: roundMoney(it.lineTotal.toString()),
          })),
        };
      }
    } else if (link.scopeType === 'PAYMENT' && link.scopeEntityId) {
      const pay = await prisma.paymentRecord.findFirst({
        where: { id: link.scopeEntityId, workspaceId: link.workspaceId, customerId: link.customerId },
      });
      if (pay) {
        scopedPayment = {
          amount: roundMoney(pay.amount.toString()),
          currency: pay.currency,
          method: pay.method,
          evidenceStatus: pay.evidenceStatus,
          externalReference: pay.externalReference,
          createdAt: pay.createdAt.toISOString(),
        };
      }
    } else if (link.scopeType === 'KHATA_ENTRY' && link.scopeEntityId) {
      const tx = await prisma.khataTransaction.findFirst({
        where: { id: link.scopeEntityId, workspaceId: link.workspaceId, customerId: link.customerId },
      });
      if (tx) {
        scopedKhata = [
          {
            id: tx.id,
            type: tx.type,
            amount: roundMoney(tx.amount.toString()),
            balanceAfter: roundMoney(tx.balanceAfter.toString()),
            note: tx.note,
            createdAt: tx.createdAt.toISOString(),
          },
        ];
      }
    } else {
      // Minimal recent statement (last 5 entries for THIS customer only)
      const recent = await prisma.khataTransaction.findMany({
        where: { workspaceId: link.workspaceId, customerId: link.customerId },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      scopedKhata = recent.map((tx) => ({
        id: tx.id,
        type: tx.type,
        amount: roundMoney(tx.amount.toString()),
        balanceAfter: roundMoney(tx.balanceAfter.toString()),
        note: tx.note,
        createdAt: tx.createdAt.toISOString(),
      }));
    }

    return {
      shopName: link.workspace.name,
      currency: link.workspace.currency,
      customerFirstName: link.customer.name.split(/\s+/)[0] ?? 'Customer',
      currentBalance: roundMoney(link.customer.khataBalance.toString()),
      scopeType: link.scopeType,
      status: link.status,
      expiresAt: link.expiresAt.toISOString(),
      customerNote: link.customerNote,
      disputeReason: link.disputeReason,
      resolutionNote: link.resolutionNote,
      scopedOrder,
      scopedPayment,
      scopedKhata,
      notice:
        'Confirming acknowledges this shop record only — it is not independent bank payment verification and does not alter shop ledger balances directly.',
    };
  }

  async respondPublicPassbook(rawToken: string, action: 'CONFIRM' | 'DISPUTE', note?: string) {
    const tokenHash = hashToken(rawToken);
    const link = await prisma.mutualLedgerLink.findUnique({
      where: { tokenHash },
      include: { customer: true },
    });
    if (!link) throw new NotFoundException('Passbook link not found');
    if (link.status === 'REVOKED' || link.revokedAt) throw new ForbiddenException('Passbook link was revoked');
    if (link.expiresAt.getTime() < Date.now()) throw new ForbiddenException('Passbook link has expired');

    // STRICT INVARIANT: Customer confirmation or dispute NEVER modifies financial Khata or Payment balances!
    const updated = await prisma.mutualLedgerLink.update({
      where: { id: link.id },
      data: {
        status: action === 'CONFIRM' ? 'CONFIRMED' : 'DISPUTED',
        customerNote: action === 'CONFIRM' ? (note?.trim() || 'Confirmed by customer') : link.customerNote,
        disputeReason: action === 'DISPUTE' ? (note?.trim() || 'Disputed by customer') : link.disputeReason,
      },
    });

    await prisma.notification.create({
      data: {
        workspaceId: link.workspaceId,
        title: action === 'CONFIRM' ? `✅ Passbook Confirmed: ${link.customer.name}` : `⚠️ Passbook Disputed: ${link.customer.name}`,
        body:
          action === 'CONFIRM'
            ? `${link.customer.name} confirmed their ${link.scopeType} entry.`
            : `${link.customer.name} raised a dispute: ${updated.disputeReason}`,
        severity: action === 'DISPUTE' ? 'URGENT' : 'INFO',
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: link.workspaceId,
        action: action === 'CONFIRM' ? 'MUTUAL_LEDGER_CUSTOMER_CONFIRMED' : 'MUTUAL_LEDGER_CUSTOMER_DISPUTED',
        resource: 'MutualLedgerLink',
        resourceId: link.id,
        details: { note: note ?? null },
      },
    });

    if (action === 'CONFIRM') {
      await this.finance.emitCommittedSoundboxEvent({
        workspaceId: link.workspaceId,
        eventType: 'CUSTOMER_CONFIRMED',
        severity: 'SUCCESS',
        customerName: link.customer.name,
        referenceId: link.id,
        title: 'Customer Confirmed Passbook Entry',
        spokenTextPublic: 'Ek customer ne apna hisab confirm kar diya hai.',
        spokenTextPrivate: `${link.customer.name} ne apna hisab confirm kar diya hai.`,
        dedupeKey: `sb_mutual_confirm_${link.id}`,
      });
    }

    return { ok: true, status: updated.status };
  }

  // ============================================================================
  // 2. Customer Digital Ordering Link (Public Catalog + Atomic Stock Reservation)
  // ============================================================================

  async getPublicShopCatalog(slug: string) {
    const ws = await prisma.workspace.findUnique({
      where: { slug },
      select: {
        id: true,
        name: true,
        slug: true,
        currency: true,
        publicOrderingEnabled: true,
        publicShopTagline: true,
        isSuspended: true,
      },
    });
    if (!ws || ws.isSuspended || !ws.publicOrderingEnabled) {
      throw new NotFoundException('Shop ordering catalog is unavailable');
    }
    const items = await prisma.rateListItem.findMany({
      where: { workspaceId: ws.id, active: true, publicCatalogVisible: true },
      select: {
        id: true,
        name: true,
        category: true,
        brand: true,
        unit: true,
        unitPrice: true,
        trackInventory: true,
        stockQty: true,
        reservedQty: true,
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });

    // STRICT PRIVACY: NEVER expose costPrice, suppliers, or other customer data!
    return {
      shop: {
        name: ws.name,
        slug: ws.slug,
        currency: ws.currency,
        tagline: ws.publicShopTagline ?? 'Direct Shop Ordering',
      },
      products: items.map((i) => {
        const available = Decimal.max(0, new Decimal(i.stockQty.toString()).minus(i.reservedQty.toString()));
        return {
          id: i.id,
          name: i.name,
          category: i.category,
          brand: i.brand,
          unit: i.unit,
          unitPrice: roundMoney(i.unitPrice.toString()),
          trackInventory: i.trackInventory,
          availableQty: i.trackInventory ? available.toFixed(3) : null,
          inStock: !i.trackInventory || available.gt(0),
        };
      }),
    };
  }

  async submitPublicCustomerOrder(params: {
    slug: string;
    customerName: string;
    customerPhone: string;
    deliveryAddress?: string;
    deliveryNotes?: string;
    idempotencyKey: string;
    items: Array<{ rateListItemId: string; quantity: number | string }>;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { slug: params.slug } });
    if (!ws || ws.isSuspended || !ws.publicOrderingEnabled) {
      throw new NotFoundException('Shop ordering is unavailable');
    }
    if (!params.items.length) throw new BadRequestException('Order must contain at least one item');

    const existing = await prisma.order.findFirst({
      where: { workspaceId: ws.id, customerLinkIdempotencyKey: params.idempotencyKey },
      include: { items: true },
    });
    if (existing) {
      return {
        idempotentReplay: true,
        orderReference: existing.orderNumber,
        status: existing.status,
        grandTotal: roundMoney(existing.grandTotal.toString()),
        currency: existing.currency,
      };
    }

    const order = await prisma.$transaction(async (tx) => {
      // Re-check inside transaction for concurrent duplicate prevention
      const dupInTx = await tx.order.findFirst({
        where: { workspaceId: ws.id, customerLinkIdempotencyKey: params.idempotencyKey },
      });
      if (dupInTx) return dupInTx;

      // Resolve or create provisional customer cleanly
      let customer = await tx.customer.findFirst({
        where: { workspaceId: ws.id, phone: params.customerPhone.trim() },
      });
      if (!customer) {
        customer = await tx.customer.create({
          data: {
            workspaceId: ws.id,
            name: params.customerName.trim(),
            phone: params.customerPhone.trim(),
            savedAddress: params.deliveryAddress?.trim() || null,
            isProvisional: true,
          },
        });
      }

      // SERVER-SIDE PRICE & CONCURRENT STOCK VALIDATION (NEVER trust client prices!)
      const lineItems: Array<{
        rateListItemId: string;
        name: string;
        unit: string;
        quantity: string;
        unitPrice: string;
        lineTotal: string;
      }> = [];

      for (const reqItem of params.items) {
        const qty = new Decimal(reqItem.quantity);
        if (qty.lte(0)) throw new BadRequestException('Item quantity must be > 0');

        // Lock RateListItem row with FOR UPDATE so concurrent customer orders NEVER oversell!
        const lockedRows = await tx.$queryRaw<
          Array<{
            id: string;
            name: string;
            unit: string;
            unitPrice: string;
            trackInventory: boolean;
            stockQty: string;
            reservedQty: string;
            active: boolean;
            publicCatalogVisible: boolean;
          }>
        >`
          SELECT id, name, unit, "unitPrice"::text, "trackInventory", "stockQty"::text, "reservedQty"::text, active, "publicCatalogVisible"
          FROM "RateListItem"
          WHERE id = ${reqItem.rateListItemId} AND "workspaceId" = ${ws.id}
          FOR UPDATE
        `;
        const item = lockedRows[0];
        if (!item || !item.active || !item.publicCatalogVisible) {
          throw new BadRequestException('One or more selected products are no longer available');
        }
        if (item.trackInventory) {
          const available = new Decimal(item.stockQty).minus(item.reservedQty);
          if (available.lt(qty)) {
            throw new ConflictException(
              `Insufficient stock for ${item.name}: only ${available.toFixed(3)} ${item.unit} available`,
            );
          }
          await tx.rateListItem.update({
            where: { id: item.id },
            data: { reservedQty: { increment: new Prisma.Decimal(qty.toFixed(3)) } },
          });
        }

        const price = new Decimal(item.unitPrice);
        const lineTotal = roundMoney(qty.times(price));
        lineItems.push({
          rateListItemId: item.id,
          name: item.name,
          unit: item.unit,
          quantity: qty.toFixed(3),
          unitPrice: roundMoney(price),
          lineTotal,
        });
      }

      const totals = calculateOrderTotals({
        items: lineItems.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice })),
      });
      const orderNumber = `ORD-WEB-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const created = await tx.order.create({
        data: {
          workspaceId: ws.id,
          orderNumber,
          customerId: customer.id,
          sourceChannel: 'WEBCHAT',
          sourceType: 'CUSTOMER_LINK',
          customerLinkIdempotencyKey: params.idempotencyKey,
          status: 'PENDING_CONFIRMATION',
          paymentStatus: 'UNPAID',
          subtotal: new Prisma.Decimal(totals.subtotal),
          discount: new Prisma.Decimal(totals.discount),
          tax: new Prisma.Decimal(totals.tax),
          deliveryFee: new Prisma.Decimal(totals.deliveryFee),
          grandTotal: new Prisma.Decimal(totals.grandTotal),
          currency: ws.currency,
          deliveryAddress: params.deliveryAddress?.trim() || null,
          deliveryNotes: params.deliveryNotes?.trim() || null,
          items: {
            create: lineItems.map((l) => ({
              rateListItemId: l.rateListItemId,
              name: l.name,
              unit: l.unit,
              quantity: new Prisma.Decimal(l.quantity),
              unitPrice: new Prisma.Decimal(l.unitPrice),
              lineTotal: new Prisma.Decimal(l.lineTotal),
            })),
          },
          events: {
            create: {
              eventType: 'CUSTOMER_LINK_ORDER_SUBMITTED',
              actor: `customer:${customer.name}`,
              note: 'Submitted via Customer Digital Ordering Link — awaiting shopkeeper review',
            },
          },
        },
      });

      // Record immutable ORDER_RESERVE stock movements for tracked items
      for (const l of lineItems) {
        const rli = await tx.rateListItem.findUnique({ where: { id: l.rateListItemId } });
        if (rli?.trackInventory) {
          await tx.stockMovement.create({
            data: {
              workspaceId: ws.id,
              rateListItemId: rli.id,
              movementType: 'ORDER_RESERVE',
              quantityDelta: new Prisma.Decimal('0.000'),
              reservedDelta: new Prisma.Decimal(l.quantity),
              stockAfter: rli.stockQty,
              referenceType: 'Order',
              referenceId: created.id,
              note: `Reserved for customer web order ${orderNumber}`,
              idempotencyKey: `sm_res_${created.id}_${rli.id}`,
            },
          });
        }
      }

      await tx.notification.create({
        data: {
          workspaceId: ws.id,
          title: `🛒 New Customer Link Order ${orderNumber}`,
          body: `${customer.name} ordered ${lineItems.length} item(s) — ${ws.currency} ${totals.grandTotal} (Review & Confirm)`,
          severity: 'INFO',
        },
      });

      return created;
    });

    await this.finance.emitCommittedSoundboxEvent({
      workspaceId: ws.id,
      eventType: 'NEW_CUSTOMER_ORDER',
      severity: 'INFO',
      amount: roundMoney(order.grandTotal.toString()),
      currency: order.currency,
      customerName: params.customerName,
      referenceId: order.id,
      title: `New Customer Order ${order.orderNumber}`,
      spokenTextPublic: 'Shop link par ek naya customer order aaya hai.',
      spokenTextPrivate: `${params.customerName} ka ${order.currency} ${roundMoney(order.grandTotal.toString())} ka naya order aaya hai.`,
      dedupeKey: `sb_cust_ord_${order.id}`,
    });

    return {
      idempotentReplay: false,
      orderReference: order.orderNumber,
      orderId: order.id,
      status: order.status,
      grandTotal: roundMoney(order.grandTotal.toString()),
      currency: order.currency,
    };
  }

  // ============================================================================
  // 3. Smart Inventory Lite & Product Alias Intelligence
  // ============================================================================

  async listInventory(workspaceId: string) {
    const items = await prisma.rateListItem.findMany({
      where: { workspaceId, active: true },
      include: {
        stockMovements: { orderBy: { createdAt: 'desc' }, take: 5 },
        productAliases: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { name: 'asc' },
    });

    const mapped = items.map((i) => {
      const stock = new Decimal(i.stockQty.toString());
      const reserved = new Decimal(i.reservedQty.toString());
      const available = Decimal.max(0, stock.minus(reserved));
      const threshold = new Decimal(i.lowStockThreshold.toString());
      const isLowStock = i.trackInventory && available.lte(threshold);
      return {
        id: i.id,
        name: i.name,
        category: i.category,
        brand: i.brand,
        sku: i.sku,
        unit: i.unit,
        unitPrice: roundMoney(i.unitPrice.toString()),
        costPrice: i.costPrice ? roundMoney(i.costPrice.toString()) : null,
        trackInventory: i.trackInventory,
        publicCatalogVisible: i.publicCatalogVisible,
        stockQty: stock.toFixed(3),
        reservedQty: reserved.toFixed(3),
        availableQty: available.toFixed(3),
        lowStockThreshold: threshold.toFixed(3),
        isLowStock,
        recentMovements: i.stockMovements,
        approvedAliases: i.productAliases.filter((a) => a.approved),
        pendingAliases: i.productAliases.filter((a) => !a.approved),
      };
    });

    return {
      items: mapped,
      lowStockCount: mapped.filter((m) => m.isLowStock).length,
    };
  }

  async recordStockMovement(params: {
    workspaceId: string;
    userId: string;
    rateListItemId: string;
    movementType:
      | 'OPENING'
      | 'STOCK_IN'
      | 'STOCK_OUT'
      | 'SUPPLIER_PURCHASE'
      | 'ORDER_RESERVE'
      | 'ORDER_FULFILL'
      | 'ORDER_RELEASE'
      | 'CUSTOMER_RETURN'
      | 'SUPPLIER_RETURN'
      | 'ADJUSTMENT';
    quantity: string | number;
    unitCost?: string | number;
    lowStockThreshold?: string | number;
    note?: string;
    idempotencyKey?: string;
  }) {
    const idem = params.idempotencyKey?.trim() || `sm_${crypto.randomUUID()}`;
    const existing = await prisma.stockMovement.findUnique({ where: { idempotencyKey: idem } });
    if (existing) return { movement: existing, idempotentReplay: true };

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; name: string; stockQty: string; reservedQty: string; lowStockThreshold: string }>
      >`
        SELECT id, name, "stockQty"::text, "reservedQty"::text, "lowStockThreshold"::text
        FROM "RateListItem"
        WHERE id = ${params.rateListItemId} AND "workspaceId" = ${params.workspaceId}
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row) throw new NotFoundException('Product not found in workspace');

      const curStock = new Decimal(row.stockQty);
      const curRes = new Decimal(row.reservedQty);
      const q = new Decimal(params.quantity);

      let qtyDelta = new Decimal(0);
      let resDelta = new Decimal(0);

      switch (params.movementType) {
        case 'OPENING':
        case 'STOCK_IN':
        case 'SUPPLIER_PURCHASE':
        case 'CUSTOMER_RETURN':
          if (q.lte(0)) throw new BadRequestException('Inbound quantity must be > 0');
          qtyDelta = q;
          break;
        case 'STOCK_OUT':
        case 'SUPPLIER_RETURN': {
          if (q.lte(0)) throw new BadRequestException('Outbound quantity must be > 0');
          const avail = curStock.minus(curRes);
          if (avail.lt(q)) throw new ConflictException(`Insufficient available stock (${avail.toFixed(3)}) for ${row.name}`);
          qtyDelta = q.neg();
          break;
        }
        case 'ORDER_RESERVE': {
          if (q.lte(0)) throw new BadRequestException('Reservation quantity must be > 0');
          const avail = curStock.minus(curRes);
          if (avail.lt(q)) throw new ConflictException(`Cannot reserve ${q.toFixed(3)} — only ${avail.toFixed(3)} available`);
          resDelta = q;
          break;
        }
        case 'ORDER_RELEASE':
          if (q.lte(0)) throw new BadRequestException('Release quantity must be > 0');
          resDelta = Decimal.min(curRes, q).neg();
          break;
        case 'ORDER_FULFILL':
          if (q.lte(0)) throw new BadRequestException('Fulfill quantity must be > 0');
          if (curStock.lt(q)) throw new ConflictException(`Insufficient physical stock (${curStock.toFixed(3)})`);
          qtyDelta = q.neg();
          resDelta = Decimal.min(curRes, q).neg();
          break;
        case 'ADJUSTMENT':
          qtyDelta = q;
          if (curStock.plus(qtyDelta).lt(0)) throw new ConflictException('Stock cannot go below zero');
          break;
      }

      const nextStock = curStock.plus(qtyDelta);
      const nextRes = Decimal.max(0, curRes.plus(resDelta));

      await tx.rateListItem.update({
        where: { id: row.id },
        data: {
          trackInventory: true,
          stockQty: new Prisma.Decimal(nextStock.toFixed(3)),
          reservedQty: new Prisma.Decimal(nextRes.toFixed(3)),
          ...(params.unitCost !== undefined ? { costPrice: new Prisma.Decimal(roundMoney(params.unitCost)) } : {}),
          ...(params.lowStockThreshold !== undefined
            ? { lowStockThreshold: new Prisma.Decimal(new Decimal(params.lowStockThreshold).toFixed(3)) }
            : {}),
        },
      });

      const movement = await tx.stockMovement.create({
        data: {
          workspaceId: params.workspaceId,
          rateListItemId: row.id,
          movementType: params.movementType,
          quantityDelta: new Prisma.Decimal(qtyDelta.toFixed(3)),
          reservedDelta: new Prisma.Decimal(resDelta.toFixed(3)),
          stockAfter: new Prisma.Decimal(nextStock.toFixed(3)),
          unitCost: params.unitCost !== undefined ? new Prisma.Decimal(roundMoney(params.unitCost)) : null,
          note: params.note ?? null,
          actorUserId: params.userId,
          idempotencyKey: idem,
        },
      });

      return {
        movement,
        stockAfter: nextStock.toFixed(3),
        availableAfter: Decimal.max(0, nextStock.minus(nextRes)).toFixed(3),
        idempotentReplay: false,
      };
    });
  }

  async createProductAlias(params: {
    workspaceId: string;
    userId: string;
    rateListItemId: string;
    alias: string;
    language?: string;
    autoApprove?: boolean;
  }) {
    const item = await prisma.rateListItem.findFirst({ where: { id: params.rateListItemId, workspaceId: params.workspaceId } });
    if (!item) throw new NotFoundException('Product not found in workspace');
    const norm = normalizeAliasKey(params.alias);
    if (!norm) throw new BadRequestException('Alias cannot be empty');

    const conflict = await prisma.productAlias.findUnique({
      where: { workspaceId_normalizedAlias: { workspaceId: params.workspaceId, normalizedAlias: norm } },
    });
    if (conflict && conflict.rateListItemId !== item.id) {
      throw new ConflictException(`Alias "${params.alias}" is already mapped to another product — do not merge incompatible products.`);
    }
    if (conflict) return { alias: conflict };

    const created = await prisma.productAlias.create({
      data: {
        workspaceId: params.workspaceId,
        rateListItemId: item.id,
        alias: params.alias.trim(),
        normalizedAlias: norm,
        language: params.language ?? 'ur-Latn',
        approved: Boolean(params.autoApprove),
        source: params.autoApprove ? 'USER' : 'AI_SUGGESTED',
        approvedByUserId: params.autoApprove ? params.userId : null,
      },
    });
    if (created.approved && !item.aliases.includes(created.alias)) {
      await prisma.rateListItem.update({
        where: { id: item.id },
        data: { aliases: [...item.aliases, created.alias] },
      });
    }
    return { alias: created };
  }

  async approveProductAlias(workspaceId: string, userId: string, aliasId: string) {
    const row = await prisma.productAlias.findFirst({ where: { id: aliasId, workspaceId } });
    if (!row) throw new NotFoundException('Product alias not found');
    const updated = await prisma.productAlias.update({
      where: { id: row.id },
      data: { approved: true, approvedByUserId: userId },
    });
    const item = await prisma.rateListItem.findUnique({ where: { id: row.rateListItemId } });
    if (item && !item.aliases.includes(row.alias)) {
      await prisma.rateListItem.update({
        where: { id: item.id },
        data: { aliases: [...item.aliases, row.alias] },
      });
    }
    return { alias: updated };
  }

  async resolveProductAliasQuery(workspaceId: string, query: string) {
    const items = await prisma.rateListItem.findMany({
      where: { workspaceId, active: true },
      include: { productAliases: { where: { approved: true } } },
    });
    return resolveProductByAlias(
      query,
      items.map((i) => ({
        id: i.id,
        name: i.name,
        brand: i.brand,
        unit: i.unit,
        unitPrice: roundMoney(i.unitPrice.toString()),
        aliases: i.aliases,
        approvedAliases: i.productAliases.map((a) => a.alias),
      })),
    );
  }

  // ============================================================================
  // 4. Smart Quotation & Invoice (Deterministic Totals + Real PDF Export)
  // ============================================================================

  async createQuotation(params: {
    workspaceId: string;
    userId: string;
    customerId: string;
    conversationId?: string;
    items: Array<{ rateListItemId?: string; name: string; unit?: string; quantity: number | string; unitPrice: number | string }>;
    discount?: number | string;
    taxRate?: number | string;
    paymentTerms?: string;
    validDays?: number;
    notes?: string;
  }) {
    const [ws, customer] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: params.workspaceId } }),
      prisma.customer.findFirst({ where: { id: params.customerId, workspaceId: params.workspaceId } }),
    ]);
    if (!ws) throw new NotFoundException('Workspace not found');
    if (!customer) throw new NotFoundException('Customer not found');
    if (!params.items.length) throw new BadRequestException('Quotation requires at least one item');

    const normalizedItems = params.items.map((i) => {
      const q = new Decimal(i.quantity);
      const p = new Decimal(i.unitPrice);
      return {
        rateListItemId: i.rateListItemId ?? null,
        name: i.name.trim(),
        unit: i.unit ?? 'pcs',
        quantity: q.toFixed(3),
        unitPrice: roundMoney(p),
        lineTotal: roundMoney(q.times(p)),
      };
    });

    const subtotalDec = normalizedItems.reduce((acc, i) => acc.plus(i.lineTotal), new Decimal(0));
    const discountDec = new Decimal(roundMoney(params.discount ?? 0));
    const taxRateDec = new Decimal(params.taxRate ?? 0);
    const taxable = Decimal.max(0, subtotalDec.minus(discountDec));
    const taxAmountDec = taxable.times(taxRateDec).div(100);
    const grandTotalDec = taxable.plus(taxAmountDec);

    const quoteNumber = `QT-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const validUntil = new Date(Date.now() + Math.max(1, params.validDays ?? 7) * 86400 * 1000);

    const quotation = await prisma.quotation.create({
      data: {
        workspaceId: params.workspaceId,
        quoteNumber,
        customerId: customer.id,
        conversationId: params.conversationId ?? null,
        status: 'DRAFT',
        currency: ws.currency,
        subtotal: new Prisma.Decimal(roundMoney(subtotalDec)),
        discount: new Prisma.Decimal(roundMoney(discountDec)),
        taxRate: new Prisma.Decimal(taxRateDec.toFixed(2)),
        taxAmount: new Prisma.Decimal(roundMoney(taxAmountDec)),
        grandTotal: new Prisma.Decimal(roundMoney(grandTotalDec)),
        paymentTerms: params.paymentTerms ?? null,
        validUntil,
        notes: params.notes ?? null,
        itemsJson: normalizedItems as unknown as Prisma.InputJsonValue,
        createdByUserId: params.userId,
      },
      include: { customer: { select: { id: true, name: true, phone: true } } },
    });

    return { quotation };
  }

  async convertQuotation(params: {
    workspaceId: string;
    userId: string;
    quotationId: string;
    createOrder?: boolean;
  }) {
    const q = await prisma.quotation.findFirst({
      where: { id: params.quotationId, workspaceId: params.workspaceId },
      include: { customer: true },
    });
    if (!q) throw new NotFoundException('Quotation not found');
    if (q.status === 'CONVERTED' && q.convertedInvoiceId) {
      const existingInv = await prisma.invoice.findUnique({ where: { id: q.convertedInvoiceId } });
      return { quotation: q, invoice: existingInv, idempotentReplay: true };
    }

    const items = Array.isArray(q.itemsJson)
      ? (q.itemsJson as Array<{ rateListItemId?: string; name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>)
      : [];

    return prisma.$transaction(async (tx) => {
      let orderId: string | null = null;
      if (params.createOrder !== false) {
        const orderNumber = `ORD-QT-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const ord = await tx.order.create({
          data: {
            workspaceId: params.workspaceId,
            orderNumber,
            customerId: q.customerId,
            sourceConversationId: q.conversationId,
            sourceType: 'QUOTATION',
            quotationId: q.id,
            status: 'CONFIRMED',
            paymentStatus: 'UNPAID',
            subtotal: q.subtotal,
            discount: q.discount,
            tax: q.taxAmount,
            grandTotal: q.grandTotal,
            currency: q.currency,
            items: {
              create: items.map((it) => ({
                rateListItemId: it.rateListItemId ?? null,
                name: it.name,
                unit: it.unit || 'pcs',
                quantity: new Prisma.Decimal(it.quantity),
                unitPrice: new Prisma.Decimal(it.unitPrice),
                lineTotal: new Prisma.Decimal(it.lineTotal),
              })),
            },
          },
        });
        orderId = ord.id;
      }

      const invoiceNumber = `INV-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const invoice = await tx.invoice.create({
        data: {
          workspaceId: params.workspaceId,
          invoiceNumber,
          customerId: q.customerId,
          orderId,
          quotationId: q.id,
          status: 'ISSUED',
          currency: q.currency,
          subtotal: q.subtotal,
          discount: q.discount,
          taxAmount: q.taxAmount,
          grandTotal: q.grandTotal,
          paidAmount: new Prisma.Decimal('0.00'),
          balanceDue: q.grandTotal,
          dueDate: new Date(Date.now() + 7 * 86400 * 1000),
          paymentTerms: q.paymentTerms,
          itemsJson: q.itemsJson as Prisma.InputJsonValue,
          notes: q.notes,
          createdByUserId: params.userId,
        },
      });

      const updatedQuote = await tx.quotation.update({
        where: { id: q.id },
        data: {
          status: 'CONVERTED',
          convertedOrderId: orderId,
          convertedInvoiceId: invoice.id,
          version: { increment: 1 },
        },
      });

      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'QUOTATION_CONVERTED_TO_INVOICE',
          resource: 'Quotation',
          resourceId: q.id,
          details: { invoiceId: invoice.id, invoiceNumber, orderId },
        },
      });

      return { quotation: updatedQuote, invoice, orderId, idempotentReplay: false };
    });
  }

  async listQuotationsAndInvoices(workspaceId: string) {
    const [quotations, invoices] = await Promise.all([
      prisma.quotation.findMany({
        where: { workspaceId },
        include: { customer: { select: { id: true, name: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      prisma.invoice.findMany({
        where: { workspaceId },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          allocations: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);
    return { quotations, invoices };
  }

  async buildDocumentPdf(workspaceId: string, kind: 'quotation' | 'invoice', id: string): Promise<{ filename: string; pdf: Buffer }> {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');

    if (kind === 'quotation') {
      const q = await prisma.quotation.findFirst({ where: { id, workspaceId }, include: { customer: true } });
      if (!q) throw new NotFoundException('Quotation not found');
      const items = Array.isArray(q.itemsJson)
        ? (q.itemsJson as Array<{ name: string; quantity: string; unit: string; unitPrice: string; lineTotal: string }>)
        : [];
      const lines = [
        `Shop: ${ws.name}`,
        `Quotation #: ${q.quoteNumber} | Status: ${q.status}`,
        `Customer: ${q.customer.name} (${q.customer.phone ?? 'N/A'})`,
        `Valid Until: ${q.validUntil ? q.validUntil.toISOString().slice(0, 10) : 'N/A'}`,
        '--------------------------------------------------',
        ...items.map((it, idx) => `${idx + 1}. ${it.name} | ${it.quantity} ${it.unit} x ${it.unitPrice} = ${q.currency} ${it.lineTotal}`),
        '--------------------------------------------------',
        `Subtotal: ${q.currency} ${roundMoney(q.subtotal.toString())}`,
        `Discount: ${q.currency} ${roundMoney(q.discount.toString())}`,
        `Tax (${q.taxRate}%): ${q.currency} ${roundMoney(q.taxAmount.toString())}`,
        `GRAND TOTAL: ${q.currency} ${roundMoney(q.grandTotal.toString())}`,
        ...(q.paymentTerms ? [`Terms: ${q.paymentTerms}`] : []),
      ];
      return { filename: `${q.quoteNumber}.pdf`, pdf: buildMinimalPdfBuffer(`TAZKO QUOTATION ${q.quoteNumber}`, lines) };
    }

    const inv = await prisma.invoice.findFirst({ where: { id, workspaceId }, include: { customer: true } });
    if (!inv) throw new NotFoundException('Invoice not found');
    const items = Array.isArray(inv.itemsJson)
      ? (inv.itemsJson as Array<{ name: string; quantity: string; unit: string; unitPrice: string; lineTotal: string }>)
      : [];
    const lines = [
      `Shop: ${ws.name}`,
      `Invoice #: ${inv.invoiceNumber} | Status: ${inv.status}`,
      `Customer: ${inv.customer.name} (${inv.customer.phone ?? 'N/A'})`,
      '--------------------------------------------------',
      ...items.map((it, idx) => `${idx + 1}. ${it.name} | ${it.quantity} ${it.unit} x ${it.unitPrice} = ${inv.currency} ${it.lineTotal}`),
      '--------------------------------------------------',
      `Subtotal: ${inv.currency} ${roundMoney(inv.subtotal.toString())}`,
      `Discount: ${inv.currency} ${roundMoney(inv.discount.toString())}`,
      `Tax: ${inv.currency} ${roundMoney(inv.taxAmount.toString())}`,
      `GRAND TOTAL: ${inv.currency} ${roundMoney(inv.grandTotal.toString())}`,
      `Paid: ${inv.currency} ${roundMoney(inv.paidAmount.toString())} | Balance Due: ${inv.currency} ${roundMoney(inv.balanceDue.toString())}`,
    ];
    return { filename: `${inv.invoiceNumber}.pdf`, pdf: buildMinimalPdfBuffer(`TAZKO INVOICE ${inv.invoiceNumber}`, lines) };
  }

  // ============================================================================
  // 5. Chat-to-Ledger Negotiation Sync (Commercial Proposals with Optimistic Lock)
  // ============================================================================

  async extractCommercialProposals(params: {
    workspaceId: string;
    conversationId: string;
    messageId?: string;
    overrideText?: string;
  }) {
    const conv = await prisma.conversation.findFirst({
      where: { id: params.conversationId, workspaceId: params.workspaceId },
      include: {
        customer: {
          include: {
            orders: { orderBy: { createdAt: 'desc' }, take: 1 },
          },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
    });
    if (!conv) throw new NotFoundException('Conversation not found');
    if (conv.aiFirewallLocked) throw new ForbiddenException('AI Firewall locked on this conversation');

    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId } });
    const latestMsg = params.messageId ? conv.messages.find((m) => m.id === params.messageId) : conv.messages[0];
    const text = (params.overrideText ?? latestMsg?.body ?? '').trim();
    if (!text) return { proposals: [] };

    const latestOrder = conv.customer.orders[0] ?? null;
    const extracted: Array<{
      proposalType: string;
      termStatus: 'REQUESTED' | 'AGREED_CANDIDATE';
      amount?: string;
      summary: string;
    }> = [];

    const amountMatch = text.match(/(?:rs\.?|pkr|usd|aed)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
    const numStr = amountMatch?.[1] ? roundMoney(amountMatch[1].replace(/,/g, '')) : undefined;

    if (/\b(discount|less|kam kar|choot|reayat|off)\b/i.test(text)) {
      const agreed = /\b(done|agreed|theek hai|ok kar diya|final|manzoor)\b/i.test(text);
      extracted.push({
        proposalType: agreed ? 'AGREED_DISCOUNT' : 'DISCOUNT_REQUEST',
        termStatus: agreed ? 'AGREED_CANDIDATE' : 'REQUESTED',
        amount: numStr,
        summary: `${agreed ? 'Agreed discount candidate' : 'Discount requested'} ${numStr ? `of ${ws?.currency ?? 'PKR'} ${numStr}` : ''} in chat`,
      });
    }
    if (/\b(return|wapis|damaged|kharab|credit note)\b/i.test(text)) {
      extracted.push({
        proposalType: 'RETURN',
        termStatus: 'REQUESTED',
        amount: numStr,
        summary: `Customer return/credit request ${numStr ? `(${ws?.currency ?? 'PKR'} ${numStr})` : ''}`,
      });
    }
    if (/\b(kal de doonga|shaam ko bhej|will pay|payment kar doonga|promise|wada)\b/i.test(text)) {
      // CRITICAL: NEVER treat a payment promise as received money!
      extracted.push({
        proposalType: 'PAYMENT_PROMISE',
        termStatus: 'REQUESTED',
        amount: numStr,
        summary: `Payment promise ONLY (NOT received cash)${numStr ? `: ${ws?.currency ?? 'PKR'} ${numStr}` : ''}`,
      });
    }
    if (/\b(bhej diye|transferred|easypaisa kar diya|jazzcash bheja|paid)\b/i.test(text) && numStr) {
      extracted.push({
        proposalType: 'PARTIAL_PAYMENT_CLAIM',
        termStatus: 'REQUESTED',
        amount: numStr,
        summary: `Unverified payment claim of ${ws?.currency ?? 'PKR'} ${numStr} — requires Payment Shield verification`,
      });
    }

    const created = [];
    for (const item of extracted) {
      const idem = `prop_${conv.id}_${latestMsg?.id ?? 'manual'}_${item.proposalType}_${item.amount ?? '0'}`;
      const existing = await prisma.commercialProposal.findUnique({ where: { idempotencyKey: idem } });
      if (existing) {
        created.push(existing);
        continue;
      }
      const p = await prisma.commercialProposal.create({
        data: {
          workspaceId: params.workspaceId,
          customerId: conv.customerId,
          conversationId: conv.id,
          sourceMessageId: latestMsg?.id ?? null,
          orderId: latestOrder?.id ?? null,
          proposalType: item.proposalType,
          termStatus: item.termStatus,
          amount: item.amount ? new Prisma.Decimal(item.amount) : null,
          currency: ws?.currency ?? 'PKR',
          summary: item.summary,
          evidenceQuote: text.slice(0, 400),
          confidence: 0.85,
          targetEntityVersion: latestOrder?.version ?? 1,
          status: 'PENDING_REVIEW',
          idempotencyKey: idem,
        },
      });
      created.push(p);
    }

    return { proposals: created };
  }

  async listCommercialProposals(workspaceId: string) {
    const proposals = await prisma.commercialProposal.findMany({
      where: { workspaceId },
      include: { customer: { select: { id: true, name: true, phone: true } } },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    return { proposals };
  }

  async applyCommercialProposal(params: {
    workspaceId: string;
    userId: string;
    proposalId: string;
    expectedEntityVersion?: number;
  }) {
    const prop = await prisma.commercialProposal.findFirst({
      where: { id: params.proposalId, workspaceId: params.workspaceId },
    });
    if (!prop) throw new NotFoundException('Commercial proposal not found');
    if (prop.status === 'APPLIED') return { proposal: prop, idempotentReplay: true };
    if (prop.status !== 'PENDING_REVIEW' && prop.status !== 'APPROVED') {
      throw new ConflictException(`Proposal is ${prop.status} and cannot be applied`);
    }

    return prisma.$transaction(async (tx) => {
      let appliedResult: Record<string, unknown> = {};

      if ((prop.proposalType === 'DISCOUNT_REQUEST' || prop.proposalType === 'AGREED_DISCOUNT') && prop.orderId && prop.amount) {
        const order = await tx.order.findFirst({ where: { id: prop.orderId, workspaceId: params.workspaceId } });
        if (!order) throw new NotFoundException('Target order not found');
        const expectedVer = params.expectedEntityVersion ?? prop.targetEntityVersion ?? order.version;
        if (order.version !== expectedVer) {
          throw new ConflictException(
            `Stale commercial proposal: order version is v${order.version}, proposal targeted v${expectedVer}. Review updated order first.`,
          );
        }
        const nextDiscount = new Decimal(order.discount.toString()).plus(prop.amount.toString());
        const nextGrand = Decimal.max(
          0,
          new Decimal(order.subtotal.toString()).minus(nextDiscount).plus(order.tax.toString()).plus(order.deliveryFee.toString()),
        );
        await tx.order.update({
          where: { id: order.id },
          data: {
            discount: new Prisma.Decimal(roundMoney(nextDiscount)),
            grandTotal: new Prisma.Decimal(roundMoney(nextGrand)),
            version: { increment: 1 },
          },
        });
        appliedResult = { orderId: order.id, newDiscount: roundMoney(nextDiscount), newGrandTotal: roundMoney(nextGrand) };
      } else if (prop.proposalType === 'PAYMENT_PROMISE') {
        // Payment promise becomes a tracked Commitment ONLY — NEVER received money or Khata payment!
        const commitment = await tx.commitment.create({
          data: {
            workspaceId: params.workspaceId,
            customerId: prop.customerId,
            conversationId: prop.conversationId,
            sourceMessageId: prop.sourceMessageId,
            owner: 'THEIRS',
            summary: prop.summary,
            evidenceQuote: prop.evidenceQuote,
            dueAt: new Date(Date.now() + 24 * 3600 * 1000),
            status: 'UPCOMING',
          },
        });
        appliedResult = { commitmentId: commitment.id, note: 'Recorded as payment commitment — ledger cash unchanged' };
      } else if (prop.proposalType === 'RETURN' && prop.amount) {
        // Authorized return credit note reduces customer Khata balance with immutable ledger row
        const cust = await tx.customer.findUniqueOrThrow({ where: { id: prop.customerId } });
        const credit = new Decimal(prop.amount.toString());
        const nextBal = new Decimal(cust.khataBalance.toString()).minus(credit);
        await tx.customer.update({
          where: { id: cust.id },
          data: { khataBalance: new Prisma.Decimal(roundMoney(nextBal)) },
        });
        const khata = await tx.khataTransaction.create({
          data: {
            workspaceId: params.workspaceId,
            customerId: cust.id,
            orderId: prop.orderId,
            type: 'REFUND',
            source: 'MANUAL',
            amount: new Prisma.Decimal(roundMoney(credit.neg())),
            balanceAfter: new Prisma.Decimal(roundMoney(nextBal)),
            note: `Approved return credit from chat proposal ${prop.id.slice(-6)}`,
            actorUserId: params.userId,
            idempotencyKey: `khata_prop_${prop.id}`,
          },
        });
        appliedResult = { khataTxId: khata.id, newBalance: roundMoney(nextBal) };
      } else {
        appliedResult = { acknowledged: true, note: 'Proposal approved for operator follow-up' };
      }

      const updated = await tx.commercialProposal.update({
        where: { id: prop.id },
        data: {
          status: 'APPLIED',
          approvedByUserId: params.userId,
          appliedAt: new Date(),
          appliedResultJson: appliedResult as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'COMMERCIAL_PROPOSAL_APPLIED',
          resource: 'CommercialProposal',
          resourceId: prop.id,
          details: appliedResult as Prisma.InputJsonValue,
        },
      });
      return { proposal: updated, appliedResult, idempotentReplay: false };
    });
  }

  async rejectCommercialProposal(workspaceId: string, userId: string, proposalId: string) {
    const prop = await prisma.commercialProposal.findFirst({ where: { id: proposalId, workspaceId } });
    if (!prop) throw new NotFoundException('Commercial proposal not found');
    const updated = await prisma.commercialProposal.update({
      where: { id: prop.id },
      data: { status: 'REJECTED', approvedByUserId: userId },
    });
    return { proposal: updated };
  }

  // ============================================================================
  // 6. Boss on WhatsApp/Telegram (Verified Binding, Private Routing, Zero Leak)
  // ============================================================================

  async listBossBindings(workspaceId: string) {
    const bindings = await prisma.bossChannelBinding.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return { bindings };
  }

  async createBossBinding(params: {
    workspaceId: string;
    userId: string;
    channel: 'WHATSAPP' | 'TELEGRAM';
    externalSenderId: string;
    displayLabel?: string;
  }) {
    const verificationCode = String(100000 + crypto.randomInt(899999));
    const verificationCodeHash = hashToken(`${params.workspaceId}:${params.channel}:${params.externalSenderId}:${verificationCode}`);

    const binding = await prisma.bossChannelBinding.upsert({
      where: {
        workspaceId_channel_externalSenderId: {
          workspaceId: params.workspaceId,
          channel: params.channel,
          externalSenderId: params.externalSenderId.trim(),
        },
      },
      update: {
        userId: params.userId,
        displayLabel: params.displayLabel ?? null,
        verificationCodeHash,
        status: 'PENDING_VERIFICATION',
        revokedAt: null,
      },
      create: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        channel: params.channel,
        externalSenderId: params.externalSenderId.trim(),
        displayLabel: params.displayLabel ?? null,
        verificationCodeHash,
        status: 'PENDING_VERIFICATION',
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        action: 'BOSS_CHANNEL_BINDING_INITIATED',
        resource: 'BossChannelBinding',
        resourceId: binding.id,
        details: { channel: params.channel, externalSenderId: binding.externalSenderId },
      },
    });

    return { binding, verificationCode };
  }

  async verifyBossBinding(workspaceId: string, userId: string, bindingId: string, verificationCode: string) {
    const binding = await prisma.bossChannelBinding.findFirst({ where: { id: bindingId, workspaceId } });
    if (!binding) throw new NotFoundException('Boss binding not found');
    const expected = hashToken(`${workspaceId}:${binding.channel}:${binding.externalSenderId}:${verificationCode.trim()}`);
    if (!binding.verificationCodeHash || binding.verificationCodeHash !== expected) {
      throw new ForbiddenException('Invalid verification code for Boss channel binding');
    }
    const updated = await prisma.bossChannelBinding.update({
      where: { id: binding.id },
      data: { status: 'ACTIVE', verifiedAt: new Date(), verificationCodeHash: null },
    });
    await prisma.auditLog.create({
      data: { workspaceId, userId, action: 'BOSS_CHANNEL_BINDING_VERIFIED', resource: 'BossChannelBinding', resourceId: binding.id },
    });
    return { binding: updated };
  }

  async revokeBossBinding(workspaceId: string, userId: string, bindingId: string) {
    const binding = await prisma.bossChannelBinding.findFirst({ where: { id: bindingId, workspaceId } });
    if (!binding) throw new NotFoundException('Boss binding not found');
    const updated = await prisma.bossChannelBinding.update({
      where: { id: binding.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
    await prisma.auditLog.create({
      data: { workspaceId, userId, action: 'BOSS_CHANNEL_BINDING_REVOKED', resource: 'BossChannelBinding', resourceId: binding.id },
    });
    return { binding: updated };
  }

  /**
   * Executes a private Boss command from an authorized verified WhatsApp/Telegram binding.
   * STRICT SECURITY INVARIANTS:
   * - Requires an ACTIVE verified binding + valid workspace OWNER/ADMIN/SHOPKEEPER membership!
   * - NEVER creates a customer Inbox conversation or leaks into customer threads!
   * - Reuses the existing VoiceOrchestratorService (single conversational brain, zero duplication!).
   * - Third-party outbound messages stay PENDING_REVIEW requiring authenticated visual approval!
   */
  async executeBossCommand(params: {
    workspaceId: string;
    channel: 'WHATSAPP' | 'TELEGRAM';
    externalSenderId: string;
    commandText: string;
  }) {
    const binding = await prisma.bossChannelBinding.findUnique({
      where: {
        workspaceId_channel_externalSenderId: {
          workspaceId: params.workspaceId,
          channel: params.channel,
          externalSenderId: params.externalSenderId.trim(),
        },
      },
    });
    if (!binding || binding.status !== 'ACTIVE') {
      throw new ForbiddenException('Unauthorized Boss command: verified active owner binding required.');
    }

    const [ws, membership] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: params.workspaceId } }),
      prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId: params.workspaceId, userId: binding.userId } },
      }),
    ]);
    if (!ws || !membership || !['OWNER', 'ADMIN', 'SHOPKEEPER', 'MANAGER', 'SUPER_ADMIN'].includes(membership.role)) {
      throw new ForbiddenException('Unauthorized workspace role for Boss command.');
    }

    await prisma.bossChannelBinding.update({
      where: { id: binding.id },
      data: { lastCommandAt: new Date() },
    });

    // If command specifically asks for Supplier payables or Business Pulse, compute deterministic Business Pulse first!
    const lower = params.commandText.toLowerCase();
    let pulseReply: string | null = null;
    let pulseData: Record<string, unknown> | null = null;
    if (/\b(supplier|payables|low stock|margin|hisab|pulse|unverified)\b/i.test(lower)) {
      const pulse = await this.getBusinessPulse(params.workspaceId);
      pulseData = pulse as unknown as Record<string, unknown>;
      pulseReply = `Business Pulse (${ws.name}): Aaj ki sales ${ws.currency} ${pulse.salesToday}, Verified payments ${ws.currency} ${pulse.verifiedPaymentsToday}, Unverified claims ${pulse.unverifiedPaymentClaimsCount}, Customer Udhaar ${ws.currency} ${pulse.pendingCustomerUdhaar}, Supplier Payables ${JSON.stringify(pulse.supplierPayablesByCurrency)}, Low-stock items: ${pulse.lowStockCount}.`;
    }

    const turnResult = pulseReply
      ? {
          spokenResponse: pulseReply,
          displayResponse: pulseReply,
          toolsExecuted: [{ toolName: 'get_business_pulse', kind: 'READ_ONLY', ok: true }],
          actionItems: [],
          visualCards: [],
        }
      : await this.voiceOrchestrator.runOrchestratedTurn({
          workspaceId: ws.id,
          workspaceName: ws.name,
          workspaceMode: ws.mode,
          workspaceAiEnabled: ws.aiEnabled,
          userId: binding.userId,
          role: membership.role as WorkspaceRole,
          rawUtterance: params.commandText,
          providerConfigs: [],
        });

    await prisma.auditLog.create({
      data: {
        workspaceId: ws.id,
        userId: binding.userId,
        action: 'BOSS_COMMAND_EXECUTED',
        resource: 'BossChannelBinding',
        resourceId: binding.id,
        details: {
          channel: params.channel,
          commandPreview: params.commandText.slice(0, 120),
          tools: turnResult.toolsExecuted.map((t) => t.toolName),
          outboundRequiresVisualApproval: true,
        },
      },
    });

    return {
      privateChannel: params.channel,
      leakedToCustomerInbox: false,
      outboundRequiresVisualApproval: true,
      reply: turnResult.spokenResponse,
      displayReply: turnResult.displayResponse,
      toolsExecuted: turnResult.toolsExecuted,
      actionItems: turnResult.actionItems,
      pulse: pulseData,
    };
  }

  // ============================================================================
  // 7. Business Pulse, Predictive Reorder Radar, Smart Wasooli & Worker Scheduling
  // ============================================================================

  async getBusinessPulse(workspaceId: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [
      todayOrders,
      pendingOrdersCount,
      customers,
      todayPayments,
      suppliers,
      unreadConversationsCount,
      marginAlertsRes,
      inventoryRes,
      latestSettlement,
      pendingProposalsCount,
      pendingDraftsCount,
      openQuotationsCount,
      openInvoicesCount,
    ] = await Promise.all([
      prisma.order.findMany({
        where: { workspaceId, createdAt: { gte: startOfDay }, status: { not: 'CANCELLED' } },
      }),
      prisma.order.count({
        where: { workspaceId, status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY'] } },
      }),
      prisma.customer.findMany({ where: { workspaceId }, select: { id: true, khataBalance: true } }),
      prisma.paymentRecord.findMany({ where: { workspaceId, createdAt: { gte: startOfDay } } }),
      prisma.supplier.findMany({ where: { workspaceId, active: true } }),
      prisma.conversation.count({ where: { workspaceId, unreadCount: { gt: 0 }, status: { in: ['OPEN', 'PENDING'] } } }),
      this.finance.getMarginAlerts(workspaceId),
      this.listInventory(workspaceId),
      prisma.dailyCashSettlement.findFirst({ where: { workspaceId }, orderBy: { createdAt: 'desc' } }),
      prisma.commercialProposal.count({ where: { workspaceId, status: 'PENDING_REVIEW' } }),
      prisma.communicationActionItem.count({ where: { workspaceId, status: 'PENDING_REVIEW' } }),
      prisma.quotation.count({ where: { workspaceId, status: { in: ['DRAFT', 'SENT', 'ACCEPTED'] } } }),
      prisma.invoice.count({ where: { workspaceId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } }),
    ]);

    const salesToday = todayOrders.reduce((s, o) => s.plus(o.grandTotal.toString()), new Decimal(0));
    const cashReceiptsToday = todayOrders.reduce((s, o) => s.plus(o.cashCollected.toString()), new Decimal(0));
    const digitalReceiptsToday = todayOrders.reduce((s, o) => s.plus(o.digitalCollected.toString()), new Decimal(0));
    const verifiedPaymentsToday = todayPayments
      .filter((p) => ['BANK_EMAIL_CORROBORATED', 'MANUALLY_CONFIRMED', 'PROVIDER_VERIFIED'].includes(p.evidenceStatus))
      .reduce((s, p) => s.plus(p.amount.toString()), new Decimal(0));
    const unverifiedPaymentClaims = todayPayments.filter((p) =>
      ['CLAIMED_UNVERIFIED', 'SUSPICIOUS'].includes(p.evidenceStatus),
    );
    const suspiciousReceiptsCount = todayPayments.filter((p) => p.evidenceStatus === 'SUSPICIOUS').length;
    const pendingCustomerUdhaar = customers
      .filter((c) => new Decimal(c.khataBalance.toString()).gt(0))
      .reduce((s, c) => s.plus(c.khataBalance.toString()), new Decimal(0));

    const supplierPayablesByCurrency: Record<string, string> = {};
    for (const sup of suppliers) {
      const prev = new Decimal(supplierPayablesByCurrency[sup.currency] ?? '0');
      supplierPayablesByCurrency[sup.currency] = roundMoney(prev.plus(sup.payableBalance.toString()));
    }

    const reorderRadar = await this.getReorderRadar(workspaceId);

    return {
      workspaceName: ws.name,
      currency: ws.currency,
      salesToday: roundMoney(salesToday),
      cashReceiptsToday: roundMoney(cashReceiptsToday),
      digitalReceiptsToday: roundMoney(digitalReceiptsToday),
      verifiedPaymentsToday: roundMoney(verifiedPaymentsToday),
      unverifiedPaymentClaimsCount: unverifiedPaymentClaims.length,
      suspiciousReceiptsCount,
      pendingCustomerUdhaar: roundMoney(pendingCustomerUdhaar),
      supplierPayablesByCurrency,
      unreadConversationsCount,
      pendingOrdersCount,
      lowStockCount: inventoryRes.lowStockCount,
      marginAlertsCount: marginAlertsRes.alerts.length,
      reorderOpportunitiesCount: reorderRadar.opportunities.length,
      openQuotationsCount,
      openInvoicesCount,
      pendingApprovalsCount: pendingProposalsCount + pendingDraftsCount,
      latestCashSettlement: latestSettlement
        ? {
            settlementDate: latestSettlement.settlementDate,
            varianceStatus: latestSettlement.varianceStatus,
            varianceAmount: roundMoney(latestSettlement.varianceAmount.toString()),
            actualCashCounted: roundMoney(latestSettlement.actualCashCounted.toString()),
          }
        : null,
    };
  }

  async getReorderRadar(workspaceId: string) {
    const orders = await prisma.order.findMany({
      where: { workspaceId, status: { not: 'CANCELLED' } },
      include: {
        customer: { select: { id: true, name: true } },
        items: { select: { name: true, quantity: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: 300,
    });
    const opportunities = computePredictiveReorderRadar(
      orders.map((o) => ({
        customerId: o.customerId,
        customerName: o.customer.name,
        createdAt: o.createdAt,
        grandTotal: roundMoney(o.grandTotal.toString()),
        items: o.items.map((i) => ({ name: i.name, quantity: i.quantity.toString() })),
      })),
    );
    return { opportunities };
  }

  async getSmartWasooliRadar(workspaceId: string) {
    const customers = await prisma.customer.findMany({
      where: { workspaceId, khataBalance: { gt: 0 } },
      include: {
        khataTransactions: {
          where: { type: 'PAYMENT_COLLECTION' },
          orderBy: { createdAt: 'desc' },
          take: 12,
        },
      },
      orderBy: { khataBalance: 'desc' },
      take: 30,
    });
    const candidates = customers.map((c) =>
      computeSmartWasooliTiming({
        customerId: c.id,
        customerName: c.name,
        outstandingBalance: c.khataBalance.toString(),
        wasooliOptOut: c.wasooliOptOut,
        paymentDates: c.khataTransactions.map((t) => t.createdAt),
      }),
    );
    return { candidates };
  }

  async scheduleWorkerJob(params: {
    workspaceId: string;
    userId: string;
    jobType:
      | 'DAILY_BRIEFING_DISPATCH'
      | 'PAYMENT_EMAIL_RECONCILE'
      | 'REORDER_RADAR_SCAN'
      | 'SMART_WASOOLI_REMINDER'
      | 'LOW_STOCK_ALERT'
      | 'SUPPLIER_DUE_REMINDER'
      | 'SCHEDULED_COMM_DISPATCH';
    payload?: Record<string, unknown>;
    runAfter?: string;
    idempotencyKey?: string;
  }) {
    const idem = params.idempotencyKey?.trim() || `job_${params.jobType}_${params.workspaceId}_${crypto.randomUUID().slice(0, 8)}`;
    const existing = await prisma.backgroundJob.findUnique({ where: { idempotencyKey: idem } });
    if (existing) return { job: existing, idempotentReplay: true };

    const job = await prisma.backgroundJob.create({
      data: {
        workspaceId: params.workspaceId,
        queue: 'nextgen-automation',
        jobType: params.jobType,
        idempotencyKey: idem,
        payload: { workspaceId: params.workspaceId, userId: params.userId, ...(params.payload ?? {}) },
        runAfter: params.runAfter ? new Date(params.runAfter) : new Date(),
      },
    });
    return { job, idempotentReplay: false };
  }

  // ============================================================================
  // 8. Cross-Language Voice-to-Voice Bridge (Preserves All Numbers & Approvals!)
  // ============================================================================

  private async loadActiveAiConfigs(workspaceId: string): Promise<AiProviderConfig[]> {
    const profiles = await prisma.aiProviderProfile.findMany({
      where: { workspaceId, enabled: true },
      orderBy: [{ isPrimary: 'desc' }, { updatedAt: 'desc' }],
    });
    const encKey = process.env.CREDENTIALS_ENCRYPTION_KEY ?? 'tazko-dev-local-encryption-key-32b';
    const configs: AiProviderConfig[] = [];
    for (const p of profiles) {
      let apiKey: string | undefined;
      if (p.encryptedCredentials) {
        try {
          apiKey = decryptSecret(p.encryptedCredentials, encKey);
        } catch {
          apiKey = undefined;
        }
      }
      if (!apiKey) continue;
      configs.push({
        provider: p.provider as AiProviderConfig['provider'],
        apiKey,
        baseUrl: p.endpoint ?? undefined,
        apiVersion: p.apiVersion ?? undefined,
        lightModel: p.lightModel ?? 'gemini-3.5-flash-lite',
        heavyModel: p.heavyModel ?? 'gemini-3.5-flash',
        translationModel: p.translationModel ?? p.lightModel ?? undefined,
      });
    }
    return configs;
  }

  async translateCrossLanguageVoice(params: {
    workspaceId: string;
    userId: string;
    direction: 'INBOUND' | 'OUTBOUND';
    conversationId?: string;
    messageId?: string;
    sourceLanguage: string;
    targetLanguage: string;
    originalText: string;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId } });
    if (!ws?.aiEnabled) throw new ForbiddenException('AI processing disabled by Workspace AI Firewall');

    if (params.conversationId) {
      const conv = await prisma.conversation.findFirst({ where: { id: params.conversationId, workspaceId: params.workspaceId } });
      if (conv?.aiFirewallLocked) throw new ForbiddenException('AI Firewall locked on this conversation');
    }

    const configs = await this.loadActiveAiConfigs(params.workspaceId);
    const aiRes = await this.gateway.completeText({
      workspaceId: params.workspaceId,
      feature: 'cross_language_voice_bridge',
      complexity: 'light',
      taskKind: 'translation',
      workspaceAiEnabled: ws.aiEnabled,
      providerConfigs: configs,
      systemPrompt:
        `You are TAZKO's Cross-Language Voice Bridge.\n` +
        `Translate naturally from ${params.sourceLanguage} to ${params.targetLanguage}.\n` +
        `STRICT INVARIANT: Preserve EVERY name, number, price, currency amount, quantity, unit, date, and address verbatim without rounding or altering digits.\n` +
        `Return ONLY the translated text.`,
      userPrompt: params.originalText,
    });

    let translatedText =
      aiRes.mode === 'live' && aiRes.data?.trim()
        ? aiRes.data.trim()
        : `[${params.targetLanguage}] ${params.originalText.trim()}`;

    let preservation = verifyNumericPreservation(params.originalText, translatedText);
    if (!preservation.preserved) {
      // Safety net: append preserved exact numbers so amounts/quantities are NEVER silently lost!
      translatedText = `${translatedText} (${preservation.missingNumbers.join(', ')})`;
      preservation = verifyNumericPreservation(params.originalText, translatedText);
    }

    const record = await prisma.voiceTranslationRecord.create({
      data: {
        workspaceId: params.workspaceId,
        conversationId: params.conversationId ?? null,
        messageId: params.messageId ?? null,
        direction: params.direction,
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        originalText: params.originalText,
        translatedText,
        preservedNumbersJson: preservation.sourceNumbers,
        provider: aiRes.provider ?? 'deterministic_fallback',
        model: aiRes.model ?? 'none',
        approvalRequired: params.direction === 'OUTBOUND',
        createdByUserId: params.userId,
      },
    });

    return {
      record,
      numericPreservation: preservation,
      mode: aiRes.mode,
      approvalRequired: params.direction === 'OUTBOUND',
    };
  }

  async listVoiceTranslations(workspaceId: string, conversationId?: string) {
    const records = await prisma.voiceTranslationRecord.findMany({
      where: { workspaceId, ...(conversationId ? { conversationId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return { records };
  }
}
