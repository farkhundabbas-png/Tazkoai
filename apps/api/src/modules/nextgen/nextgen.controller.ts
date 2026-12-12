import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { NextGenService } from './nextgen.service.js';

const CreatePassbookSchema = z.object({
  customerId: z.string().min(1),
  scopeType: z.enum(['ORDER', 'PAYMENT', 'KHATA_ENTRY', 'STATEMENT']).default('ORDER'),
  scopeEntityId: z.string().nullable().optional(),
  expiresInHours: z.number().int().min(1).max(720).optional(),
});

const StockMovementSchema = z.object({
  rateListItemId: z.string().min(1),
  movementType: z.enum([
    'OPENING',
    'STOCK_IN',
    'STOCK_OUT',
    'SUPPLIER_PURCHASE',
    'ORDER_RESERVE',
    'ORDER_FULFILL',
    'ORDER_RELEASE',
    'CUSTOMER_RETURN',
    'SUPPLIER_RETURN',
    'ADJUSTMENT',
  ]),
  quantity: z.union([z.number(), z.string()]),
  unitCost: z.union([z.number(), z.string()]).optional(),
  lowStockThreshold: z.union([z.number(), z.string()]).optional(),
  note: z.string().max(400).optional(),
  idempotencyKey: z.string().max(120).optional(),
});

const CreateAliasSchema = z.object({
  rateListItemId: z.string().min(1),
  alias: z.string().min(1).max(120),
  language: z.string().max(24).optional(),
  autoApprove: z.boolean().optional(),
});

const CreateQuotationSchema = z.object({
  customerId: z.string().min(1),
  conversationId: z.string().optional(),
  items: z
    .array(
      z.object({
        rateListItemId: z.string().optional(),
        name: z.string().min(1),
        unit: z.string().optional(),
        quantity: z.union([z.number(), z.string()]),
        unitPrice: z.union([z.number(), z.string()]),
      }),
    )
    .min(1),
  discount: z.union([z.number(), z.string()]).optional(),
  taxRate: z.union([z.number(), z.string()]).optional(),
  paymentTerms: z.string().max(240).optional(),
  validDays: z.number().int().min(1).max(180).optional(),
  notes: z.string().max(500).optional(),
});

const CreateBossBindingSchema = z.object({
  channel: z.enum(['WHATSAPP', 'TELEGRAM']),
  externalSenderId: z.string().min(3).max(120),
  displayLabel: z.string().max(120).optional(),
});

const BossCommandSchema = z.object({
  channel: z.enum(['WHATSAPP', 'TELEGRAM']),
  externalSenderId: z.string().min(3).max(120),
  commandText: z.string().min(1).max(1000),
});

const CrossLangVoiceSchema = z.object({
  direction: z.enum(['INBOUND', 'OUTBOUND']),
  conversationId: z.string().optional(),
  messageId: z.string().optional(),
  sourceLanguage: z.string().min(2).max(24),
  targetLanguage: z.string().min(2).max(24),
  originalText: z.string().min(1).max(3000),
});

const ScheduleJobSchema = z.object({
  jobType: z.enum([
    'DAILY_BRIEFING_DISPATCH',
    'PAYMENT_EMAIL_RECONCILE',
    'REORDER_RADAR_SCAN',
    'SMART_WASOOLI_REMINDER',
    'LOW_STOCK_ALERT',
    'SUPPLIER_DUE_REMINDER',
    'SCHEDULED_COMM_DISPATCH',
  ]),
  payload: z
    .object({
      actionId: z.string().min(1).max(120).optional(),
      expectedVersion: z.number().int().positive().optional(),
    })
    .strict()
    .optional(),
  runAfter: z.string().max(64).optional(),
  idempotencyKey: z.string().max(120).optional(),
});

const UpdateQuotationStatusSchema = z.object({
  status: z.enum(['SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED']),
});

const CreditNoteSchema = z.object({
  amount: z.union([z.number().positive(), z.string().min(1)]),
  reason: z.string().min(2).max(300),
});

@Controller('api/v1/workspaces/:workspaceId/nextgen')
export class NextGenController {
  constructor(@Inject(NextGenService) private readonly nextgen: NextGenService) {}

  // --- Business Pulse, Reorder Radar & Smart Wasooli ---
  @RequirePermission('reports:read')
  @Get('pulse')
  getPulse(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.getBusinessPulse(workspaceId);
  }

  @RequirePermission('reports:read')
  @Get('radar/reorders')
  getReorders(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.getReorderRadar(workspaceId);
  }

  @RequirePermission('khata:read')
  @Get('radar/wasooli')
  getWasooli(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.getSmartWasooliRadar(workspaceId);
  }

  @RequirePermission('workspace:manage')
  @Post('jobs/schedule')
  scheduleJob(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = ScheduleJobSchema.parse(body);
    return this.nextgen.scheduleWorkerJob({
      workspaceId,
      userId: req.auth!.userId,
      jobType: data.jobType,
      payload: data.payload,
      runAfter: data.runAfter,
      idempotencyKey: data.idempotencyKey,
    });
  }

  // --- Mutual Trust Ledger ---
  @RequirePermission('khata:read')
  @Get('mutual-ledger/links')
  listPassbookLinks(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.listMutualLedgerLinks(workspaceId);
  }

  @RequirePermission('khata:write')
  @Post('mutual-ledger/links')
  createPassbookLink(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreatePassbookSchema.parse(body);
    return this.nextgen.createMutualLedgerLink({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('khata:write')
  @Post('mutual-ledger/links/:linkId/revoke')
  revokePassbookLink(
    @Param('workspaceId') workspaceId: string,
    @Param('linkId') linkId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.nextgen.revokeMutualLedgerLink(workspaceId, req.auth!.userId, linkId);
  }

  @RequirePermission('khata:write')
  @Post('mutual-ledger/links/:linkId/resolve')
  resolveDispute(
    @Param('workspaceId') workspaceId: string,
    @Param('linkId') linkId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { resolutionNote?: string },
  ) {
    return this.nextgen.resolveMutualLedgerDispute(workspaceId, req.auth!.userId, linkId, body?.resolutionNote ?? 'Resolved with customer');
  }

  // --- Smart Inventory Lite & Product Aliases ---
  @RequirePermission('ratelist:read')
  @Get('inventory')
  listInventory(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.listInventory(workspaceId);
  }

  @RequirePermission('ratelist:write')
  @Post('inventory/movements')
  recordStockMovement(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = StockMovementSchema.parse(body);
    return this.nextgen.recordStockMovement({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('ratelist:write')
  @Post('aliases')
  createAlias(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreateAliasSchema.parse(body);
    return this.nextgen.createProductAlias({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('ratelist:write')
  @Post('aliases/:aliasId/approve')
  approveAlias(
    @Param('workspaceId') workspaceId: string,
    @Param('aliasId') aliasId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.nextgen.approveProductAlias(workspaceId, req.auth!.userId, aliasId);
  }

  @RequirePermission('ratelist:read')
  @Get('aliases/resolve')
  resolveAlias(@Param('workspaceId') workspaceId: string, @Query('q') q: string) {
    return this.nextgen.resolveProductAliasQuery(workspaceId, q ?? '');
  }

  // --- Smart Quotation & Invoice ---
  @RequirePermission('orders:read')
  @Get('quotations-invoices')
  listQuotesAndInvoices(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.listQuotationsAndInvoices(workspaceId);
  }

  @RequirePermission('orders:write')
  @Post('quotations')
  createQuotation(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreateQuotationSchema.parse(body);
    return this.nextgen.createQuotation({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('orders:write')
  @Post('quotations/:quotationId/convert')
  convertQuotation(
    @Param('workspaceId') workspaceId: string,
    @Param('quotationId') quotationId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { createOrder?: boolean },
  ) {
    return this.nextgen.convertQuotation({
      workspaceId,
      userId: req.auth!.userId,
      quotationId,
      createOrder: body?.createOrder,
    });
  }

  @RequirePermission('orders:write')
  @Patch('quotations/:quotationId')
  updateQuotationStatus(
    @Param('workspaceId') workspaceId: string,
    @Param('quotationId') quotationId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = UpdateQuotationStatusSchema.parse(body);
    return this.nextgen.updateQuotationStatus({ workspaceId, userId: req.auth!.userId, quotationId, status: data.status });
  }

  @RequirePermission('orders:write')
  @Post('invoices/:invoiceId/credit-note')
  issueCreditNote(
    @Param('workspaceId') workspaceId: string,
    @Param('invoiceId') invoiceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreditNoteSchema.parse(body);
    return this.nextgen.issueInvoiceCreditNote({ workspaceId, userId: req.auth!.userId, invoiceId, ...data });
  }

  @RequirePermission('orders:read')
  @Get('quotations/:quotationId/pdf')
  async downloadQuotationPdf(
    @Param('workspaceId') workspaceId: string,
    @Param('quotationId') quotationId: string,
    @Res() reply: FastifyReply,
  ) {
    const { filename, pdf } = await this.nextgen.buildDocumentPdf(workspaceId, 'quotation', quotationId);
    reply.header('Content-Type', 'application/pdf');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Disposition', `inline; filename="${filename}"`);
    return reply.send(pdf);
  }

  @RequirePermission('orders:read')
  @Get('invoices/:invoiceId/pdf')
  async downloadInvoicePdf(
    @Param('workspaceId') workspaceId: string,
    @Param('invoiceId') invoiceId: string,
    @Res() reply: FastifyReply,
  ) {
    const { filename, pdf } = await this.nextgen.buildDocumentPdf(workspaceId, 'invoice', invoiceId);
    reply.header('Content-Type', 'application/pdf');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Disposition', `inline; filename="${filename}"`);
    return reply.send(pdf);
  }

  // --- Chat-to-Ledger Commercial Proposals ---
  @RequirePermission('inbox:read')
  @Get('proposals')
  listProposals(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.listCommercialProposals(workspaceId);
  }

  @RequirePermission('ai:use')
  @Post('proposals/extract')
  extractProposals(
    @Param('workspaceId') workspaceId: string,
    @Body() body: { conversationId: string; messageId?: string; overrideText?: string },
  ) {
    return this.nextgen.extractCommercialProposals({ workspaceId, ...body });
  }

  @RequirePermission('khata:write')
  @Post('proposals/:proposalId/apply')
  applyProposal(
    @Param('workspaceId') workspaceId: string,
    @Param('proposalId') proposalId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { expectedEntityVersion?: number },
  ) {
    return this.nextgen.applyCommercialProposal({
      workspaceId,
      userId: req.auth!.userId,
      proposalId,
      expectedEntityVersion: body?.expectedEntityVersion,
    });
  }

  @RequirePermission('khata:write')
  @Post('proposals/:proposalId/reject')
  rejectProposal(
    @Param('workspaceId') workspaceId: string,
    @Param('proposalId') proposalId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.nextgen.rejectCommercialProposal(workspaceId, req.auth!.userId, proposalId);
  }

  // --- Boss on WhatsApp/Telegram ---
  @RequirePermission('workspace:manage')
  @Get('boss/bindings')
  listBossBindings(@Param('workspaceId') workspaceId: string) {
    return this.nextgen.listBossBindings(workspaceId);
  }

  @RequirePermission('workspace:manage')
  @Post('boss/bindings')
  createBossBinding(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CreateBossBindingSchema.parse(body);
    return this.nextgen.createBossBinding({ workspaceId, userId: req.auth!.userId, ...data });
  }

  @RequirePermission('workspace:manage')
  @Post('boss/bindings/:bindingId/verify')
  verifyBossBinding(
    @Param('workspaceId') workspaceId: string,
    @Param('bindingId') bindingId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { verificationCode: string },
  ) {
    return this.nextgen.verifyBossBinding(workspaceId, req.auth!.userId, bindingId, body.verificationCode ?? '');
  }

  @RequirePermission('workspace:manage')
  @Post('boss/bindings/:bindingId/revoke')
  revokeBossBinding(
    @Param('workspaceId') workspaceId: string,
    @Param('bindingId') bindingId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.nextgen.revokeBossBinding(workspaceId, req.auth!.userId, bindingId);
  }

  @RequirePermission('workspace:manage')
  @Post('boss/command')
  executeBossCommand(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = BossCommandSchema.parse(body);
    return this.nextgen.executeBossCommand({ workspaceId, actorUserId: req.auth!.userId, ...data });
  }

  // --- Cross-Language Voice Bridge ---
  @RequirePermission('ai:use')
  @Get('voice-bridge')
  listVoiceTranslations(@Param('workspaceId') workspaceId: string, @Query('conversationId') conversationId?: string) {
    return this.nextgen.listVoiceTranslations(workspaceId, conversationId);
  }

  @RequirePermission('ai:use')
  @Post('voice-bridge/translate')
  translateCrossLang(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = CrossLangVoiceSchema.parse(body);
    return this.nextgen.translateCrossLanguageVoice({ workspaceId, userId: req.auth!.userId, ...data });
  }
}
