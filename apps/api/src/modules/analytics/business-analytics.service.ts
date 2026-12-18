import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { computePredictiveReorderRadar, computeSmartWasooliTiming } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import { roundMoney } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import {
  getWorkspaceDayBounds,
  getWorkspaceTodayDateKey,
  resolveWorkspaceDateRange,
} from '../../common/workspace-time.js';
import { FinanceService } from '../finance/finance.service.js';

/**
 * Authoritative Business Analytics & Query Service.
 *
 * SINGLE SOURCE OF TRUTH shared by:
 * - DukanDashboard & BusinessProDashboard (`/nextgen/pulse`, `/finance/cash-settlement/preview`)
 * - VoiceToolsService & VoiceOrchestratorService (ALL Dukan & Business Pro voice intelligence tools)
 *
 * Guarantees 100% mathematical & timezone parity between Dashboard widgets and Voice Assistant responses.
 */
@Injectable()
export class BusinessAnalyticsService {
  constructor(@Inject(FinanceService) private readonly finance: FinanceService) {}

  async getBusinessPulse(workspaceId: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const tz = ws.timezone || 'Asia/Karachi';
    const { dateKey, startUtc, endUtc } = getWorkspaceDayBounds(tz);

    const [
      todayOrders,
      pendingOrdersCount,
      overdueDeliveriesCount,
      udhaarAgg,
      highestDebtorRow,
      todayPayments,
      suppliers,
      unreadConversationsCount,
      marginAlertsRes,
      trackedItems,
      latestSettlement,
      cashPreview,
      pendingProposalsCount,
      pendingDraftsCount,
      openQuotationsCount,
      openInvoicesCount,
      reorderRadar,
    ] = await Promise.all([
      prisma.order.findMany({
        where: {
          workspaceId,
          status: { notIn: ['CANCELLED', 'RETURNED'] },
          OR: [
            { deliveredAt: { gte: startUtc, lte: endUtc } },
            { deliveredAt: null, createdAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        select: { grandTotal: true, cashCollected: true, digitalCollected: true, udhaarAdded: true, status: true },
      }),
      prisma.order.count({
        where: {
          workspaceId,
          status: { in: ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY_FOR_DISPATCH', 'ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] },
        },
      }),
      prisma.order.count({
        where: {
          workspaceId,
          status: { in: ['CONFIRMED', 'PREPARING', 'READY_FOR_DISPATCH', 'ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] },
          createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      }),
      prisma.customer.aggregate({
        where: { workspaceId, khataBalance: { gt: 0 } },
        _sum: { khataBalance: true },
      }),
      prisma.customer.findFirst({
        where: { workspaceId, khataBalance: { gt: 0 } },
        orderBy: { khataBalance: 'desc' },
        select: { id: true, name: true, khataBalance: true },
      }),
      prisma.paymentRecord.findMany({
        where: { workspaceId, createdAt: { gte: startUtc, lte: endUtc } },
        select: { amount: true, evidenceStatus: true },
      }),
      prisma.supplier.findMany({ where: { workspaceId, active: true }, select: { currency: true, payableBalance: true } }),
      prisma.conversation.count({ where: { workspaceId, unreadCount: { gt: 0 }, status: { in: ['OPEN', 'PENDING'] } } }),
      this.finance.getMarginAlerts(workspaceId),
      prisma.rateListItem.findMany({
        where: { workspaceId, active: true, trackInventory: true },
        select: { stockQty: true, reservedQty: true, lowStockThreshold: true },
      }),
      prisma.dailyCashSettlement.findFirst({ where: { workspaceId }, orderBy: { createdAt: 'desc' } }),
      this.finance.previewDailyCashSettlement(workspaceId, dateKey),
      prisma.commercialProposal.count({ where: { workspaceId, status: 'PENDING_REVIEW' } }),
      prisma.communicationActionItem.count({ where: { workspaceId, status: 'PENDING_REVIEW' } }),
      prisma.quotation.count({ where: { workspaceId, status: { in: ['DRAFT', 'SENT', 'ACCEPTED'] } } }),
      prisma.invoice.count({ where: { workspaceId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } }),
      this.getReorderRadar(workspaceId),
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
    const pendingCustomerUdhaar = new Decimal(udhaarAgg._sum.khataBalance?.toString() ?? '0');

    const supplierPayablesByCurrency: Record<string, string> = {};
    for (const sup of suppliers) {
      const prev = new Decimal(supplierPayablesByCurrency[sup.currency] ?? '0');
      supplierPayablesByCurrency[sup.currency] = roundMoney(prev.plus(sup.payableBalance.toString()));
    }

    let lowStockCount = 0;
    let outOfStockCount = 0;
    for (const i of trackedItems) {
      const avail = Decimal.max(0, new Decimal(i.stockQty.toString()).minus(i.reservedQty.toString()));
      if (avail.lte(0)) outOfStockCount += 1;
      if (avail.lte(i.lowStockThreshold.toString())) lowStockCount += 1;
    }

    return {
      workspaceName: ws.name,
      timezone: tz,
      dateKey,
      currency: ws.currency,
      salesToday: roundMoney(salesToday),
      ordersTodayCount: todayOrders.length,
      cashReceiptsToday: roundMoney(cashReceiptsToday),
      digitalReceiptsToday: roundMoney(digitalReceiptsToday),
      verifiedPaymentsToday: roundMoney(verifiedPaymentsToday),
      unverifiedPaymentClaimsCount: unverifiedPaymentClaims.length,
      suspiciousReceiptsCount,
      cashInDrawerExpected: cashPreview.expectedCashInDrawer,
      riderCashCollectedToday: cashPreview.riderCashCollected,
      riderCashHandedOverToday: cashPreview.riderCashHandedOver,
      riderCashPendingHandover: cashPreview.riderCashPendingHandover,
      pendingCustomerUdhaar: roundMoney(pendingCustomerUdhaar),
      highestDebtor: highestDebtorRow
        ? {
            customerId: highestDebtorRow.id,
            name: highestDebtorRow.name,
            balance: roundMoney(highestDebtorRow.khataBalance.toString()),
          }
        : null,
      supplierPayablesByCurrency,
      unreadConversationsCount,
      pendingOrdersCount,
      overdueDeliveriesCount,
      lowStockCount,
      outOfStockCount,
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
            expectedCashInDrawer: roundMoney(latestSettlement.expectedCashInDrawer.toString()),
          }
        : null,
    };
  }

  async getSalesAndRevenueSummary(
    workspaceId: string,
    rawRange?: string,
    customFrom?: string,
    customTo?: string,
  ) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const tz = ws.timezone || 'Asia/Karachi';
    const bounds = resolveWorkspaceDateRange(tz, rawRange, customFrom, customTo);

    const [ordersInRange, paymentsInRange, latestOrder] = await Promise.all([
      prisma.order.findMany({
        where: {
          workspaceId,
          OR: [
            { deliveredAt: { gte: bounds.startUtc, lte: bounds.endUtc } },
            { deliveredAt: null, createdAt: { gte: bounds.startUtc, lte: bounds.endUtc } },
          ],
        },
        include: {
          items: { select: { rateListItemId: true, name: true, quantity: true, unitPrice: true, lineTotal: true } },
          customer: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.paymentRecord.findMany({
        where: { workspaceId, createdAt: { gte: bounds.startUtc, lte: bounds.endUtc } },
        select: { amount: true, method: true, evidenceStatus: true },
      }),
      prisma.order.findFirst({
        where: { workspaceId, status: { notIn: ['CANCELLED', 'RETURNED'] } },
        orderBy: { createdAt: 'desc' },
        select: { orderNumber: true, grandTotal: true, createdAt: true, deliveredAt: true },
      }),
    ]);

    const activeOrders = ordersInRange.filter((o) => o.status !== 'CANCELLED' && o.status !== 'RETURNED');
    const cancelledOrders = ordersInRange.filter((o) => o.status === 'CANCELLED' || o.status === 'RETURNED');

    const grossSales = activeOrders.reduce((s, o) => s.plus(o.grandTotal.toString()), new Decimal(0));
    const cashCollected = activeOrders.reduce((s, o) => s.plus(o.cashCollected.toString()), new Decimal(0));
    const digitalCollected = activeOrders.reduce((s, o) => s.plus(o.digitalCollected.toString()), new Decimal(0));
    const udhaarAdded = activeOrders.reduce((s, o) => s.plus(o.udhaarAdded.toString()), new Decimal(0));

    // Calculate verified gross profit ONLY where RateListItem.costPrice exists (zero hallucinated profit!)
    const rateItemIds = Array.from(
      new Set(activeOrders.flatMap((o) => o.items.map((i) => i.rateListItemId).filter((id): id is string => Boolean(id)))),
    );
    const rateItems =
      rateItemIds.length > 0
        ? await prisma.rateListItem.findMany({
            where: { workspaceId, id: { in: rateItemIds } },
            select: { id: true, costPrice: true },
          })
        : [];
    const costMap = new Map(rateItems.filter((r) => r.costPrice !== null).map((r) => [r.id, new Decimal(r.costPrice!.toString())]));

    let totalLines = 0;
    let costedLines = 0;
    let costedRevenue = new Decimal(0);
    let costedCogs = new Decimal(0);
    for (const o of activeOrders) {
      for (const it of o.items) {
        totalLines += 1;
        if (it.rateListItemId && costMap.has(it.rateListItemId)) {
          costedLines += 1;
          costedRevenue = costedRevenue.plus(it.lineTotal.toString());
          costedCogs = costedCogs.plus(costMap.get(it.rateListItemId)!.mul(it.quantity.toString()));
        }
      }
    }

    const paymentBreakdown: Record<string, string> = {};
    let verifiedPaymentsTotal = new Decimal(0);
    let unverifiedClaimsTotal = new Decimal(0);
    for (const p of paymentsInRange) {
      const prev = new Decimal(paymentBreakdown[p.method] ?? '0');
      paymentBreakdown[p.method] = roundMoney(prev.plus(p.amount.toString()));
      if (['BANK_EMAIL_CORROBORATED', 'MANUALLY_CONFIRMED', 'PROVIDER_VERIFIED'].includes(p.evidenceStatus)) {
        verifiedPaymentsTotal = verifiedPaymentsTotal.plus(p.amount.toString());
      } else if (['CLAIMED_UNVERIFIED', 'SUSPICIOUS'].includes(p.evidenceStatus)) {
        unverifiedClaimsTotal = unverifiedClaimsTotal.plus(p.amount.toString());
      }
    }

    // If querying today and salesToday === 0, also compute 7d context so user understands date rollover clearly
    let last7DaysSales: string | null = null;
    if (bounds.range === 'today' && grossSales.eq(0)) {
      const w7 = resolveWorkspaceDateRange(tz, '7d');
      const weekOrders = await prisma.order.findMany({
        where: {
          workspaceId,
          status: { notIn: ['CANCELLED', 'RETURNED'] },
          OR: [
            { deliveredAt: { gte: w7.startUtc, lte: w7.endUtc } },
            { deliveredAt: null, createdAt: { gte: w7.startUtc, lte: w7.endUtc } },
          ],
        },
        select: { grandTotal: true },
      });
      last7DaysSales = roundMoney(weekOrders.reduce((s, o) => s.plus(o.grandTotal.toString()), new Decimal(0)));
    }

    return {
      workspaceName: ws.name,
      currency: ws.currency,
      timezone: tz,
      range: bounds.range,
      label: bounds.label,
      fromDateKey: bounds.fromDateKey,
      toDateKey: bounds.toDateKey,
      ordersCount: activeOrders.length,
      deliveredCount: activeOrders.filter((o) => o.status === 'DELIVERED').length,
      pendingCount: activeOrders.filter((o) => o.status !== 'DELIVERED').length,
      cancelledCount: cancelledOrders.length,
      grossSales: roundMoney(grossSales),
      cashCollected: roundMoney(cashCollected),
      digitalCollected: roundMoney(digitalCollected),
      udhaarAdded: roundMoney(udhaarAdded),
      verifiedPaymentsTotal: roundMoney(verifiedPaymentsTotal),
      unverifiedClaimsTotal: roundMoney(unverifiedClaimsTotal),
      paymentMethodBreakdown: paymentBreakdown,
      profitSummary:
        costedLines > 0
          ? {
              available: true,
              partial: costedLines < totalLines,
              costedLines,
              totalLines,
              estimatedGrossProfit: roundMoney(costedRevenue.minus(costedCogs)),
              costedRevenue: roundMoney(costedRevenue),
              costedCogs: roundMoney(costedCogs),
            }
          : {
              available: false,
              partial: false,
              costedLines: 0,
              totalLines,
              reason:
                totalLines === 0
                  ? 'No active order items in this period.'
                  : 'Cost price is not configured on these rate-list items yet, so profit cannot be computed.',
            },
      last7DaysSales,
      latestRecordedOrder: latestOrder
        ? {
            orderNumber: latestOrder.orderNumber,
            grandTotal: roundMoney(latestOrder.grandTotal.toString()),
            dateKey: getWorkspaceTodayDateKey(tz, latestOrder.deliveredAt ?? latestOrder.createdAt),
          }
        : null,
    };
  }

  async getCashRegisterAndRiderStatus(workspaceId: string, settlementDate?: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const tz = ws.timezone || 'Asia/Karachi';
    const { dateKey, startUtc, endUtc } = getWorkspaceDayBounds(tz, settlementDate);

    const [preview, riders, todayRiderOrders, activeRiderOrders, recentSettlements] = await Promise.all([
      this.finance.previewDailyCashSettlement(workspaceId, dateKey),
      prisma.rider.findMany({ where: { workspaceId, active: true }, orderBy: { name: 'asc' } }),
      prisma.order.findMany({
        where: {
          workspaceId,
          riderId: { not: null },
          status: { notIn: ['CANCELLED', 'RETURNED'] },
          OR: [
            { deliveredAt: { gte: startUtc, lte: endUtc } },
            { deliveredAt: null, createdAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        select: { id: true, orderNumber: true, riderId: true, status: true, cashCollected: true, grandTotal: true },
      }),
      prisma.order.findMany({
        where: {
          workspaceId,
          riderId: { not: null },
          status: { in: ['ASSIGNED_TO_RIDER', 'OUT_FOR_DELIVERY'] },
        },
        select: { id: true, orderNumber: true, riderId: true, status: true, grandTotal: true, cashCollected: true },
      }),
      prisma.dailyCashSettlement.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    const riderBreakdown = riders.map((r) => {
      const rToday = todayRiderOrders.filter((o) => o.riderId === r.id);
      const rActive = activeRiderOrders.filter((o) => o.riderId === r.id);
      const cashToday = rToday.reduce((s, o) => s.plus(o.cashCollected.toString()), new Decimal(0));
      return {
        riderId: r.id,
        riderName: r.name,
        phone: r.phone,
        ordersTodayCount: rToday.length,
        activeDeliveriesCount: rActive.length,
        cashCollectedToday: roundMoney(cashToday),
      };
    });

    return {
      workspaceName: ws.name,
      currency: ws.currency,
      timezone: tz,
      settlementDate: preview.settlementDate,
      openingCash: preview.openingCash,
      counterCashSales: preview.counterCashSales,
      cashCollectionsFromKhata: preview.cashCollections,
      riderCashCollectedToday: preview.riderCashCollected,
      riderCashHandedOverToday: preview.riderCashHandedOver,
      riderCashPendingHandover: preview.riderCashPendingHandover,
      cashExpenses: preview.cashExpenses,
      cashRefunds: preview.cashRefunds,
      cashWithdrawals: preview.cashWithdrawals,
      digitalPaymentsTotal: preview.digitalPaymentsTotal,
      expectedCashInDrawer: preview.expectedCashInDrawer,
      riders: riderBreakdown,
      recentClosings: recentSettlements.map((s) => ({
        settlementDate: s.settlementDate,
        expectedCashInDrawer: roundMoney(s.expectedCashInDrawer.toString()),
        actualCashCounted: roundMoney(s.actualCashCounted.toString()),
        varianceAmount: roundMoney(s.varianceAmount.toString()),
        varianceStatus: s.varianceStatus,
        closedAt: s.createdAt,
      })),
    };
  }

  async getInventoryStatus(workspaceId: string, query?: string, filter: 'ALL' | 'LOW_STOCK' | 'OUT_OF_STOCK' = 'ALL') {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { currency: true, name: true } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const items = await prisma.rateListItem.findMany({
      where: { workspaceId, active: true },
      orderBy: { name: 'asc' },
    });

    const q = (query ?? '').trim().toLowerCase();
    const mapped = items.map((i) => {
      const stock = new Decimal(i.stockQty.toString());
      const reserved = new Decimal(i.reservedQty.toString());
      const available = Decimal.max(0, stock.minus(reserved));
      const threshold = new Decimal(i.lowStockThreshold.toString());
      const isOutOfStock = i.trackInventory && available.lte(0);
      const isLowStock = i.trackInventory && available.lte(threshold);
      return {
        id: i.id,
        name: i.name,
        category: i.category,
        unit: i.unit,
        unitPrice: roundMoney(i.unitPrice.toString()),
        costPrice: i.costPrice ? roundMoney(i.costPrice.toString()) : null,
        trackInventory: i.trackInventory,
        stockQty: stock.toFixed(2),
        reservedQty: reserved.toFixed(2),
        availableQty: available.toFixed(2),
        lowStockThreshold: threshold.toFixed(2),
        isLowStock,
        isOutOfStock,
        aliases: i.aliases,
      };
    });

    const lowStockItems = mapped.filter((i) => i.isLowStock);
    const outOfStockItems = mapped.filter((i) => i.isOutOfStock);
    let filtered = mapped;
    if (filter === 'LOW_STOCK') filtered = lowStockItems;
    else if (filter === 'OUT_OF_STOCK') filtered = outOfStockItems;
    if (q) {
      filtered = filtered.filter(
        (i) => i.name.toLowerCase().includes(q) || i.aliases.some((a) => a.toLowerCase().includes(q)),
      );
    }

    return {
      currency: ws.currency,
      totalActiveItems: mapped.length,
      trackedItemsCount: mapped.filter((i) => i.trackInventory).length,
      lowStockCount: lowStockItems.length,
      outOfStockCount: outOfStockItems.length,
      lowStockItems: lowStockItems.slice(0, 15),
      outOfStockItems: outOfStockItems.slice(0, 15),
      items: filtered.slice(0, 20),
    };
  }

  async getSupplierPayablesSummary(workspaceId: string, query?: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { currency: true } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const suppliers = await prisma.supplier.findMany({
      where: { workspaceId, active: true },
      include: {
        entries: {
          where: { status: 'POSTED', entryType: 'INVOICE' },
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
      orderBy: { payableBalance: 'desc' },
    });

    const q = (query ?? '').trim().toLowerCase();
    const payablesByCurrency: Record<string, string> = {};
    const now = Date.now();
    const overdueBills: Array<{ supplierName: string; invoiceNumber: string | null; amount: string; currency: string; dueDate: Date }> = [];

    for (const s of suppliers) {
      const prev = new Decimal(payablesByCurrency[s.currency] ?? '0');
      payablesByCurrency[s.currency] = roundMoney(prev.plus(s.payableBalance.toString()));
      if (new Decimal(s.payableBalance.toString()).gt(0)) {
        for (const e of s.entries) {
          if (e.dueDate && e.dueDate.getTime() < now) {
            overdueBills.push({
              supplierName: s.name,
              invoiceNumber: e.invoiceNumber,
              amount: roundMoney(e.amount.toString()),
              currency: e.currency,
              dueDate: e.dueDate,
            });
          }
        }
      }
    }

    const filtered = q ? suppliers.filter((s) => s.name.toLowerCase().includes(q)) : suppliers;
    return {
      defaultCurrency: ws.currency,
      supplierCount: suppliers.length,
      payablesByCurrency,
      overdueBillsCount: overdueBills.length,
      overdueBills: overdueBills.slice(0, 10),
      suppliers: filtered.slice(0, 15).map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        currency: s.currency,
        payableBalance: roundMoney(s.payableBalance.toString()),
        paymentTerms: s.paymentTerms,
      })),
    };
  }

  async getPaymentShieldSummary(workspaceId: string, customerQuery?: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { currency: true } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const records = await prisma.paymentRecord.findMany({
      where: {
        workspaceId,
        ...(customerQuery
          ? { customer: { name: { contains: customerQuery.trim(), mode: 'insensitive' } } }
          : {}),
      },
      include: {
        customer: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    const verified = records.filter((r) =>
      ['BANK_EMAIL_CORROBORATED', 'MANUALLY_CONFIRMED', 'PROVIDER_VERIFIED'].includes(r.evidenceStatus),
    );
    const unverified = records.filter((r) => r.evidenceStatus === 'CLAIMED_UNVERIFIED');
    const suspicious = records.filter((r) => r.evidenceStatus === 'SUSPICIOUS');

    return {
      currency: ws.currency,
      totalChecked: records.length,
      verifiedCount: verified.length,
      unverifiedCount: unverified.length,
      suspiciousCount: suspicious.length,
      unverifiedAndSuspicious: [...suspicious, ...unverified].slice(0, 10).map((r) => ({
        id: r.id,
        customerName: r.customer.name,
        orderId: r.orderId ?? null,
        amount: `${r.currency} ${roundMoney(r.amount.toString())}`,
        method: r.method,
        evidenceStatus: r.evidenceStatus,
        riskScore: r.riskScore,
        riskExplanation: r.riskExplanation,
        externalReference: r.externalReference,
        createdAt: r.createdAt,
      })),
      recentVerified: verified.slice(0, 8).map((r) => ({
        id: r.id,
        customerName: r.customer.name,
        orderId: r.orderId ?? null,
        amount: `${r.currency} ${roundMoney(r.amount.toString())}`,
        method: r.method,
        evidenceStatus: r.evidenceStatus,
        createdAt: r.createdAt,
      })),
    };
  }

  async getSoundboxHistory(workspaceId: string, limit = 10) {
    const [config, events] = await Promise.all([
      this.finance.getSoundboxConfig(workspaceId),
      prisma.soundboxEvent.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: Math.min(25, Math.max(1, limit)),
      }),
    ]);
    return {
      config: {
        enabled: config.enabled,
        silentMode: config.silentMode,
        hideAmountPublic: config.hideAmountPublic,
        language: config.language,
      },
      eventsCount: events.length,
      events: events.map((e) => ({
        id: e.id,
        eventType: e.eventType,
        severity: e.severity,
        title: e.title,
        customerName: e.customerName,
        amount: e.amount ? `${e.currency ?? 'PKR'} ${roundMoney(e.amount.toString())}` : null,
        spokenTextPublic: e.spokenTextPublic,
        createdAt: e.createdAt,
      })),
    };
  }

  async getQuotationsAndInvoicesSummary(workspaceId: string, customerQuery?: string) {
    const qFilter = customerQuery?.trim()
      ? { customer: { name: { contains: customerQuery.trim(), mode: 'insensitive' as const } } }
      : {};
    const [quotations, invoices] = await Promise.all([
      prisma.quotation.findMany({
        where: { workspaceId, ...qFilter },
        include: { customer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.invoice.findMany({
        where: { workspaceId, ...qFilter },
        include: { customer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
    ]);

    const openInvoices = invoices.filter((i) => ['ISSUED', 'PARTIALLY_PAID'].includes(i.status));
    const totalUnpaidInvoices = openInvoices.reduce((s, i) => s.plus(i.balanceDue.toString()), new Decimal(0));

    return {
      openQuotationsCount: quotations.filter((q) => ['DRAFT', 'SENT', 'ACCEPTED'].includes(q.status)).length,
      openInvoicesCount: openInvoices.length,
      totalUnpaidInvoicesAmount: roundMoney(totalUnpaidInvoices),
      quotations: quotations.slice(0, 8).map((q) => ({
        quoteNumber: q.quoteNumber,
        customerName: q.customer.name,
        status: q.status,
        grandTotal: `${q.currency} ${roundMoney(q.grandTotal.toString())}`,
        validUntil: q.validUntil,
      })),
      invoices: invoices.slice(0, 8).map((i) => ({
        invoiceNumber: i.invoiceNumber,
        customerName: i.customer.name,
        status: i.status,
        grandTotal: `${i.currency} ${roundMoney(i.grandTotal.toString())}`,
        paidAmount: roundMoney(i.paidAmount.toString()),
        balanceDue: `${i.currency} ${roundMoney(i.balanceDue.toString())}`,
        dueDate: i.dueDate,
      })),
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
}
