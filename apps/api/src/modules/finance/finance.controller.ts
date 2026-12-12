import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { FinanceService } from './finance.service.js';

const IngestEvidenceSchema = z.object({
  source: z.enum(['BANK_EMAIL', 'WALLET_ALERT', 'PROVIDER_WEBHOOK', 'STATEMENT_IMPORT']).default('BANK_EMAIL'),
  trustedMailboxId: z.string().nullable().optional(),
  senderAddress: z.string().nullable().optional(),
  subject: z.string().nullable().optional(),
  rawRef: z.string().nullable().optional(),
  receivingAccount: z.string().nullable().optional(),
  amount: z.union([z.number(), z.string()]),
  currency: z.string().max(8).optional(),
  direction: z.enum(['CREDIT', 'DEBIT']).default('CREDIT'),
  occurredAt: z.string().nullable().optional(),
  rawExcerpt: z.string().nullable().optional(),
});

const SubmitPaymentProofSchema = z.object({
  customerId: z.string().min(1),
  orderId: z.string().nullable().optional(),
  invoiceId: z.string().nullable().optional(),
  amount: z.union([z.number(), z.string()]),
  currency: z.string().max(8).optional(),
  direction: z.enum(['CREDIT', 'DEBIT', 'REFUND']).default('CREDIT'),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'EASYPAISA', 'JAZZCASH', 'CARD', 'OTHER']).default('BANK_TRANSFER'),
  externalReference: z.string().nullable().optional(),
  receivingAccount: z.string().nullable().optional(),
  transactionTimestamp: z.string().nullable().optional(),
  proofBase64: z.string().max(8_000_000).nullable().optional(),
  proofMimeType: z.string().max(64).nullable().optional(),
  proofStorageKey: z.string().nullable().optional(),
  ocrExtractedJson: z.record(z.unknown()).nullable().optional(),
  idempotencyKey: z.string().max(120).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const ConfirmPaymentSchema = z.object({
  // SECURITY: User-facing manual confirmation endpoint ONLY permits MANUALLY_CONFIRMED.
  // PROVIDER_VERIFIED is reserved exclusively for signed payment-gateway webhooks!
  verificationMode: z.enum(['MANUALLY_CONFIRMED']).default('MANUALLY_CONFIRMED'),
  allocations: z
    .array(
      z.object({
        orderId: z.string().optional(),
        invoiceId: z.string().optional(),
        amount: z.union([z.number(), z.string()]),
        note: z.string().optional(),
        idempotencyKey: z.string().max(120).optional(),
      }),
    )
    .optional(),
  note: z.string().max(500).optional(),
});

const ReversePaymentSchema = z.object({
  kind: z.enum(['REVERSAL', 'REFUND']).default('REVERSAL'),
  amount: z.union([z.number(), z.string()]).optional(),
  reason: z.string().min(2).max(500),
});

const CashMovementSchema = z.object({
  movementType: z.enum(['OPENING', 'EXPENSE', 'WITHDRAWAL', 'RIDER_HANDOVER', 'REFUND_CASH', 'ADJUSTMENT']),
  amount: z.union([z.number(), z.string()]),
  currency: z.string().max(8).optional(),
  riderId: z.string().nullable().optional(),
  orderId: z.string().nullable().optional(),
  note: z.string().min(1).max(400),
  idempotencyKey: z.string().max(120).optional(),
});

const CloseCashSchema = z.object({
  settlementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  actualCashCounted: z.union([z.number(), z.string()]),
  openingCashOverride: z.union([z.number(), z.string()]).optional(),
  notes: z.string().max(500).optional(),
  correctionOfId: z.string().nullable().optional(),
});

const CreateSupplierSchema = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().max(40).optional(),
  email: z.string().email().optional(),
  address: z.string().max(300).optional(),
  currency: z.string().max(8).optional(),
  paymentTerms: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
});

const SupplierEntrySchema = z.object({
  entryType: z.enum(['INVOICE', 'PAYMENT', 'RETURN_CREDIT', 'ADJUSTMENT', 'REVERSAL']),
  amount: z.union([z.number(), z.string()]),
  currency: z.string().max(8).optional(),
  invoiceNumber: z.string().max(80).optional(),
  dueDate: z.string().optional(),
  items: z
    .array(
      z.object({
        rateListItemId: z.string().optional(),
        name: z.string().min(1),
        quantity: z.number().positive(),
        unitCost: z.number().nonnegative(),
      }),
    )
    .optional(),
  note: z.string().max(500).optional(),
  idempotencyKey: z.string().max(120).optional(),
});

@Controller('api/v1/workspaces/:workspaceId/finance')
export class FinanceController {
  constructor(@Inject(FinanceService) private readonly finance: FinanceService) {}

  // --- Soundbox ---
  @RequirePermission('orders:read')
  @Get('soundbox')
  getSoundbox(@Param('workspaceId') workspaceId: string) {
    return this.finance.listSoundboxEvents(workspaceId);
  }

  @RequirePermission('workspace:manage')
  @Patch('soundbox/config')
  updateSoundbox(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    return this.finance.updateSoundboxConfig(workspaceId, req.auth!.userId, body);
  }

  // --- 4-Layer Payment Shield & Allocations ---
  @RequirePermission('khata:read')
  @Get('payments')
  listPayments(@Param('workspaceId') workspaceId: string) {
    return this.finance.listPayments(workspaceId);
  }

  @RequirePermission('khata:write')
  @Post('payments/evidence')
  ingestEvidence(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = IngestEvidenceSchema.parse(body);
    return this.finance.ingestPaymentEvidence({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('khata:write')
  @Post('payments/verify-proof')
  submitProof(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = SubmitPaymentProofSchema.parse(body);
    const proofBuffer = data.proofBase64
      ? Buffer.from(data.proofBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
      : null;
    return this.finance.submitPaymentProof({
      workspaceId,
      userId: req.auth!.userId,
      customerId: data.customerId,
      orderId: data.orderId,
      invoiceId: data.invoiceId,
      amount: data.amount,
      currency: data.currency,
      direction: data.direction,
      method: data.method,
      externalReference: data.externalReference,
      receivingAccount: data.receivingAccount,
      transactionTimestamp: data.transactionTimestamp,
      proofBuffer,
      proofMimeType: data.proofMimeType,
      proofStorageKey: data.proofStorageKey,
      ocrExtractedJson: data.ocrExtractedJson,
      idempotencyKey: data.idempotencyKey,
      notes: data.notes,
    });
  }

  @RequirePermission('khata:write')
  @Post('payments/:paymentId/confirm')
  confirmPayment(
    @Param('workspaceId') workspaceId: string,
    @Param('paymentId') paymentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = ConfirmPaymentSchema.parse(body ?? {});
    return this.finance.confirmAndAllocatePayment({
      workspaceId,
      userId: req.auth!.userId,
      paymentId,
      verificationMode: data.verificationMode,
      allocations: data.allocations,
      note: data.note,
    });
  }

  @RequirePermission('khata:write')
  @Post('payments/:paymentId/reject')
  rejectPayment(
    @Param('workspaceId') workspaceId: string,
    @Param('paymentId') paymentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { reason?: string },
  ) {
    return this.finance.rejectPayment(workspaceId, req.auth!.userId, paymentId, body?.reason ?? 'Rejected by shopkeeper');
  }

  @RequirePermission('khata:write')
  @Post('payments/:paymentId/reverse')
  reversePayment(
    @Param('workspaceId') workspaceId: string,
    @Param('paymentId') paymentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = ReversePaymentSchema.parse(body);
    return this.finance.reverseOrRefundPayment({
      workspaceId,
      userId: req.auth!.userId,
      paymentId,
      kind: data.kind,
      amount: data.amount,
      reason: data.reason,
    });
  }

  // --- Shaam Ka Hisab (Daily Cash Settlement) ---
  @RequirePermission('khata:write')
  @Post('cash-movements')
  recordCashMovement(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CashMovementSchema.parse(body);
    return this.finance.recordCashMovement({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('reports:read')
  @Get('cash-settlement/preview')
  previewCash(@Param('workspaceId') workspaceId: string, @Query('date') date?: string) {
    return this.finance.previewDailyCashSettlement(workspaceId, date);
  }

  @RequirePermission('khata:write')
  @Post('cash-settlement/close')
  closeCash(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CloseCashSchema.parse(body);
    return this.finance.closeDailyCashSettlement({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('reports:read')
  @Get('cash-settlements')
  listCashSettlements(@Param('workspaceId') workspaceId: string) {
    return this.finance.listDailyCashSettlements(workspaceId);
  }

  // --- Supplier Intelligence & Margin Guard ---
  @RequirePermission('khata:read')
  @Get('suppliers')
  listSuppliers(@Param('workspaceId') workspaceId: string) {
    return this.finance.listSuppliers(workspaceId);
  }

  @RequirePermission('khata:write')
  @Post('suppliers')
  createSupplier(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreateSupplierSchema.parse(body);
    return this.finance.createSupplier({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('khata:write')
  @Post('suppliers/:supplierId/entries')
  postSupplierEntry(
    @Param('workspaceId') workspaceId: string,
    @Param('supplierId') supplierId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = SupplierEntrySchema.parse(body);
    return this.finance.postSupplierLedgerEntry({ workspaceId, userId: req.auth!.userId, supplierId, ...data });
  }

  @RequirePermission('khata:write')
  @Post('suppliers/:supplierId/entries/:entryId/reverse')
  reverseSupplierEntry(
    @Param('workspaceId') workspaceId: string,
    @Param('supplierId') supplierId: string,
    @Param('entryId') entryId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { reason?: string },
  ) {
    return this.finance.reverseSupplierEntry({
      workspaceId,
      userId: req.auth!.userId,
      supplierId,
      entryId,
      reason: body?.reason?.trim() || 'Audited supplier ledger reversal',
    });
  }

  @RequirePermission('ratelist:read')
  @Get('margin-alerts')
  getMarginAlerts(@Param('workspaceId') workspaceId: string) {
    return this.finance.getMarginAlerts(workspaceId);
  }

  @RequirePermission('ratelist:write')
  @Post('margin-alerts/:rateListItemId/apply')
  applyMarginSuggestion(
    @Param('workspaceId') workspaceId: string,
    @Param('rateListItemId') rateListItemId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { newSellingPrice: number | string; reason?: string },
  ) {
    return this.finance.applyAuthorizedRateSuggestion({
      workspaceId,
      userId: req.auth!.userId,
      rateListItemId,
      newSellingPrice: body.newSellingPrice,
      reason: body.reason,
    });
  }
}
