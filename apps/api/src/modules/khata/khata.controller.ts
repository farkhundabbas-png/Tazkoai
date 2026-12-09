import { BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { evaluateCreditStatus } from '@tazko/commerce';
import { prisma } from '@tazko/database';
import { Decimal } from 'decimal.js';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { RealtimeService } from '../../common/realtime.gateway.js';

const KhataEntrySchema = z.object({
  customerId: z.string(),
  type: z.enum(['CREDIT_SALE', 'PAYMENT_COLLECTION', 'REFUND', 'ADJUSTMENT', 'OPENING_BALANCE']),
  amount: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]),
  note: z.string().max(400).optional(),
  source: z.enum(['MANUAL', 'VOICE_PROPOSAL', 'PAPER_SCAN', 'WASOOLI']).default('MANUAL'),
  idempotencyKey: z.string().max(120).optional(),
});

@ApiTags('Udhaar Khata & Polite Wasooli')
@Controller('api/v1/workspaces/:workspaceId/khata')
export class KhataController {
  constructor(@Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  @RequirePermission('khata:read')
  @Get()
  async getKhataOverview(@Param('workspaceId') workspaceId: string) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [customers, todayCollections, recentTransactions] = await Promise.all([
      prisma.customer.findMany({
        where: { workspaceId },
        include: {
          khataTransactions: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { khataBalance: 'desc' },
      }),
      prisma.khataTransaction.findMany({
        where: {
          workspaceId,
          type: 'PAYMENT_COLLECTION',
          createdAt: { gte: startOfToday },
        },
      }),
      prisma.khataTransaction.findMany({
        where: { workspaceId },
        include: { customer: { select: { id: true, name: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);

    const totalReceivable = customers
      .reduce((acc, c) => acc.plus(Decimal.max(0, new Decimal(c.khataBalance.toString()))), new Decimal(0))
      .toFixed(2);

    const collectedToday = todayCollections
      .reduce((acc, tx) => acc.plus(new Decimal(tx.amount.toString()).abs()), new Decimal(0))
      .toFixed(2);

    const ledgerCustomers = customers.map((c) => {
      const creditStatus = evaluateCreditStatus({
        balance: c.khataBalance.toString(),
        creditLimit: c.creditLimit.toString(),
      });
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        savedAddress: c.savedAddress,
        preferredLang: c.preferredLang,
        wasooliOptOut: c.wasooliOptOut,
        creditLimit: c.creditLimit.toString(),
        khataBalance: c.khataBalance.toString(),
        creditStatus,
        recentTransactions: c.khataTransactions,
      };
    });

    return {
      kpis: {
        totalReceivable,
        collectedToday,
        overLimitCount: ledgerCustomers.filter((c) => c.creditStatus === 'OVER_LIMIT').length,
        activeDebtorsCount: ledgerCustomers.filter((c) => Number(c.khataBalance) > 0).length,
      },
      customers: ledgerCustomers,
      recentTransactions,
    };
  }

  @RequirePermission('khata:write')
  @Post('transactions')
  async recordTransaction(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const data = KhataEntrySchema.parse(body);

    if (data.idempotencyKey) {
      const existingTx = await prisma.khataTransaction.findUnique({
        where: { idempotencyKey: data.idempotencyKey },
      });
      if (existingTx) {
        return { transaction: existingTx, idempotentReplay: true };
      }
    }

    const absAmount = new Decimal(data.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    // PAYMENT_COLLECTION and REFUND reduce customer's debt (signed negative delta)
    const signedDelta =
      data.type === 'PAYMENT_COLLECTION' || data.type === 'REFUND' ? absAmount.negated() : absAmount;

    const result = await prisma.$transaction(async (tx) => {
      // Row-level lock prevents lost updates under simultaneous Khata postings
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${data.customerId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
      const customer = await tx.customer.findFirst({ where: { id: data.customerId, workspaceId } });
      if (!customer) throw new NotFoundException('Customer not found in workspace');

      const currentBal = new Decimal(customer.khataBalance.toString());
      const newBalance = currentBal.plus(signedDelta).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const updatedCustomer = await tx.customer.update({
        where: { id: customer.id },
        data: { khataBalance: newBalance.toFixed(2) },
      });

      const transaction = await tx.khataTransaction.create({
        data: {
          workspaceId,
          customerId: customer.id,
          type: data.type,
          source: data.source,
          amount: signedDelta.toFixed(2),
          balanceAfter: newBalance.toFixed(2),
          note: data.note,
          actorUserId: req.auth!.userId,
          idempotencyKey: data.idempotencyKey,
        },
      });

      await tx.auditLog.create({
        data: {
          workspaceId,
          userId: req.auth!.userId,
          action: `khata.${data.type.toLowerCase()}`,
          resource: 'KhataTransaction',
          resourceId: transaction.id,
          details: { customerId: customer.id, delta: signedDelta.toFixed(2), balanceAfter: newBalance.toFixed(2) },
        },
      });

      return { transaction, customer: updatedCustomer };
    });

    this.realtime.emitToWorkspace(workspaceId, 'khata:updated', {
      customerId: data.customerId,
      balanceAfter: result.customer.khataBalance.toString(),
    });

    const overLimit =
      Number(result.customer.creditLimit) > 0 &&
      Number(result.customer.khataBalance) > Number(result.customer.creditLimit);
    await prisma.notification.create({
      data: {
        workspaceId,
        title: overLimit
          ? `⚠️ Credit Limit Exceeded: ${result.customer.name}`
          : `Khata ${data.type.replace('_', ' ')}: ${result.customer.name}`,
        body: `Delta: ${result.transaction.amount} | New Balance: ${result.customer.khataBalance.toString()}`,
        severity: overLimit ? 'URGENT' : 'INFO',
        linkUrl: '/khata',
      },
    });

    return {
      transaction: result.transaction,
      newBalance: result.customer.khataBalance.toString(),
      idempotentReplay: false,
    };
  }

  /**
   * Immutable Ledger Reversal (never mutates/deletes posted financial transactions!)
   */
  @RequirePermission('khata:write')
  @Post('transactions/:txId/reverse')
  async reverseTransaction(
    @Param('workspaceId') workspaceId: string,
    @Param('txId') txId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { reason } = z.object({ reason: z.string().min(3).max(300) }).parse(body);

    const original = await prisma.khataTransaction.findFirst({ where: { id: txId, workspaceId } });
    if (!original) throw new NotFoundException('Khata transaction not found');

    const reversalKey = `reversal_${original.id}`;
    const alreadyReversed = await prisma.khataTransaction.findUnique({ where: { idempotencyKey: reversalKey } });
    if (alreadyReversed) {
      throw new BadRequestException('This transaction has already been reversed');
    }

    const reversalDelta = new Decimal(original.amount.toString()).negated();

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${original.customerId} FOR UPDATE`;
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: original.customerId } });
      const newBalance = new Decimal(customer.khataBalance.toString()).plus(reversalDelta).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      await tx.customer.update({ where: { id: customer.id }, data: { khataBalance: newBalance.toFixed(2) } });
      const reversal = await tx.khataTransaction.create({
        data: {
          workspaceId,
          customerId: customer.id,
          type: 'REVERSAL',
          source: 'REVERSAL',
          amount: reversalDelta.toFixed(2),
          balanceAfter: newBalance.toFixed(2),
          note: `Reversal of ${original.id}: ${reason}`,
          actorUserId: req.auth!.userId,
          reversedTxId: original.id,
          idempotencyKey: reversalKey,
        },
      });
      return { reversal, newBalance: newBalance.toFixed(2) };
    });

    return result;
  }

  @RequirePermission('khata:read')
  @Get('customers/:customerId/statement.csv')
  async exportCustomerStatementCsv(
    @Param('workspaceId') workspaceId: string,
    @Param('customerId') customerId: string,
    @Res() reply: FastifyReply,
  ) {
    const customer = await prisma.customer.findFirst({ where: { id: customerId, workspaceId } });
    if (!customer) throw new NotFoundException('Customer not found');

    const txs = await prisma.khataTransaction.findMany({
      where: { workspaceId, customerId },
      orderBy: { createdAt: 'asc' },
    });

    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [
      ['Date', 'Type', 'Source', 'Delta', 'Balance After', 'Note'].map(esc).join(','),
      ...txs.map((t) =>
        [t.createdAt.toISOString(), t.type, t.source, t.amount.toString(), t.balanceAfter.toString(), t.note ?? '']
          .map(esc)
          .join(','),
      ),
    ];

    void reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="khata-${customer.id}.csv"`)
      .send(rows.join('\n'));
  }

  @RequirePermission('khata:write')
  @Post('wasooli-reminder')
  async buildPoliteWasooli(
    @Param('workspaceId') workspaceId: string,
    @Body() body: unknown,
  ) {
    const { customerId, language = 'ur' } = z
      .object({ customerId: z.string(), language: z.enum(['ur', 'urdu_script', 'ar', 'en']).default('ur') })
      .parse(body);

    const [workspace, customer] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
      prisma.customer.findFirst({ where: { id: customerId, workspaceId } }),
    ]);
    if (!customer) throw new NotFoundException('Customer not found');
    if (customer.wasooliOptOut) {
      throw new BadRequestException('Customer has opted out of payment reminders');
    }

    const bal = customer.khataBalance.toString();
    const payInfo = workspace.paymentAccountDetails ? `\n${workspace.paymentAccountDetails}` : '';

    const templates: Record<string, string> = {
      ur: `Assalam-o-Alaikum ${customer.name} bhai! Umeed hai aap khairiyat se honge. Aapke khate mein Rs. ${bal} baqiya hain. Jab sahulat ho transfer ya cash karwa dijiyega.${payInfo}\nShukriya — ${workspace.name}`,
      urdu_script: `السلام علیکم ${customer.name} صاحب! امید ہے آپ خیریت سے ہوں گے۔ آپ کے کھاتے میں روپے ${bal} بقایا ہیں۔ سہولت کے مطابق ادائیگی کر دیجیے گا۔${payInfo}\nشکریہ — ${workspace.name}`,
      ar: `السلام عليكم ${customer.name}، نأمل أن تكون بخير. تذكير لطيف بأن الرصيد المستحق في حسابك هو ${bal} ${workspace.currency}.${payInfo}\nشكراً لتعاملكم — ${workspace.name}`,
      en: `Hello ${customer.name}, hope you are well! This is a polite reminder that your pending balance with ${workspace.name} is ${workspace.currency} ${bal}. Please settle at your convenience.${payInfo}\nThank you!`,
    };

    return {
      customerId: customer.id,
      customerName: customer.name,
      balance: bal,
      language,
      rtl: language === 'urdu_script' || language === 'ar',
      requiresHumanApproval: true,
      messageDraft: templates[language],
    };
  }
}
