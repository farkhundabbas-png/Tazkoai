import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  calculateDailyCashSettlement,
  calculateGrossMargin,
  computePerceptualHash64,
  computeSha256Hex,
  evaluatePaymentShield,
  hammingDistanceHex64,
  inspectImageMetadataRisk,
  normalizePaymentReference,
} from '@tazko/commerce';
import { Prisma, prisma } from '@tazko/database';
import { roundMoney } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import crypto from 'node:crypto';
import { RealtimeService } from '../../common/realtime.gateway.js';

export interface SoundboxConfig {
  enabled: boolean;
  volume: number; // 0..1
  silentMode: boolean;
  quietHoursStart: string; // "22:00"
  quietHoursEnd: string; // "07:00"
  language: 'ur-Latn' | 'ur' | 'en';
  /** Privacy-preserving defaults for public shop counters! */
  hideRevenuePublic: boolean;
  hideCustomerNamePublic: boolean;
  hideAmountPublic: boolean;
}

export const DEFAULT_SOUNDBOX_CONFIG: SoundboxConfig = {
  enabled: true,
  volume: 0.85,
  silentMode: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  language: 'ur-Latn',
  hideRevenuePublic: true,
  hideCustomerNamePublic: true,
  hideAmountPublic: true,
};

const TRUSTED_BANK_SENDER_DOMAINS = [
  'meezanbank.com',
  'hbl.com',
  'ubl.com.pk',
  'alfalah.com',
  'bankalfalah.com',
  'mcb.com.pk',
  'sc.com',
  'faysalbank.com',
  'easypaisa.com.pk',
  'jazzcash.com.pk',
  'sadapay.pk',
  'nayapay.com',
  'raast.pk',
  'stripe.com',
  'payfast.pk',
];

@Injectable()
export class FinanceService {
  constructor(@Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  // ============================================================================
  // 1. TAZKO AI Soundbox (Privacy-Preserving Committed Event Emitter)
  // ============================================================================

  async getSoundboxConfig(workspaceId: string): Promise<SoundboxConfig> {
    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { soundboxConfigJson: true },
    });
    const stored =
      ws?.soundboxConfigJson && typeof ws.soundboxConfigJson === 'object'
        ? (ws.soundboxConfigJson as Partial<SoundboxConfig>)
        : {};
    return { ...DEFAULT_SOUNDBOX_CONFIG, ...stored };
  }

  async updateSoundboxConfig(workspaceId: string, userId: string, patch: Partial<SoundboxConfig>): Promise<SoundboxConfig> {
    const current = await this.getSoundboxConfig(workspaceId);
    const next: SoundboxConfig = {
      ...current,
      ...patch,
      volume: Math.max(0, Math.min(1, Number(patch.volume ?? current.volume))),
    };
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { soundboxConfigJson: next as unknown as Prisma.InputJsonValue },
    });
    await prisma.auditLog.create({
      data: { workspaceId, userId, action: 'SOUNDBOX_CONFIG_UPDATED', resource: 'Workspace', resourceId: workspaceId, details: next as unknown as Prisma.InputJsonValue },
    });
    return next;
  }

  async emitCommittedSoundboxEvent(params: {
    workspaceId: string;
    eventType:
      | 'PAYMENT_VERIFIED'
      | 'CASH_SETTLED'
      | 'CASH_SHORTAGE'
      | 'RECEIPT_SUSPICIOUS'
      | 'CUSTOMER_CONFIRMED'
      | 'NEW_CUSTOMER_ORDER';
    severity: 'SUCCESS' | 'WARN' | 'ALERT' | 'INFO';
    amount?: string | null;
    currency?: string | null;
    customerName?: string | null;
    referenceId?: string | null;
    title: string;
    spokenTextPublic: string;
    spokenTextPrivate: string;
    dedupeKey: string;
  }) {
    const existing = await prisma.soundboxEvent.findUnique({ where: { dedupeKey: params.dedupeKey } });
    if (existing) return existing;

    const created = await prisma.soundboxEvent.create({
      data: {
        workspaceId: params.workspaceId,
        eventType: params.eventType,
        severity: params.severity,
        amount: params.amount ? new Prisma.Decimal(params.amount) : null,
        currency: params.currency ?? null,
        customerName: params.customerName ?? null,
        referenceId: params.referenceId ?? null,
        title: params.title,
        spokenTextPublic: params.spokenTextPublic,
        spokenTextPrivate: params.spokenTextPrivate,
        dedupeKey: params.dedupeKey,
      },
    });

    const cfg = await this.getSoundboxConfig(params.workspaceId);
    const usePublicSafeText = cfg.hideRevenuePublic || cfg.hideCustomerNamePublic || cfg.hideAmountPublic;

    this.realtime.emitToWorkspace(params.workspaceId, 'soundbox:event', {
      id: created.id,
      eventType: created.eventType,
      severity: created.severity,
      title: created.title,
      spokenText: usePublicSafeText ? created.spokenTextPublic : created.spokenTextPrivate,
      spokenTextPublic: created.spokenTextPublic,
      spokenTextPrivate: created.spokenTextPrivate,
      dedupeKey: created.dedupeKey,
      amountHidden: cfg.hideAmountPublic,
      customerHidden: cfg.hideCustomerNamePublic,
      createdAt: created.createdAt.toISOString(),
    });
    return created;
  }

  async listSoundboxEvents(workspaceId: string, limit = 25) {
    const [config, events] = await Promise.all([
      this.getSoundboxConfig(workspaceId),
      prisma.soundboxEvent.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: Math.min(50, limit),
      }),
    ]);
    return { config, events };
  }

  // ============================================================================
  // 2. 4-Layer Payment Proof Verification Shield & Atomic Allocation Engine
  // ============================================================================

  async ingestPaymentEvidence(params: {
    workspaceId: string;
    userId?: string;
    source: 'BANK_EMAIL' | 'WALLET_ALERT' | 'PROVIDER_WEBHOOK' | 'STATEMENT_IMPORT';
    trustedMailboxId?: string | null;
    senderAddress?: string | null;
    subject?: string | null;
    rawRef?: string | null;
    receivingAccount?: string | null;
    amount: string | number;
    currency?: string;
    direction?: 'CREDIT' | 'DEBIT';
    occurredAt?: string | Date | null;
    rawExcerpt?: string | null;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const amountStr = roundMoney(params.amount);
    if (new Decimal(amountStr).lte(0)) throw new BadRequestException('Evidence amount must be positive');

    const currency = (params.currency || ws.currency || 'PKR').toUpperCase();
    const direction = params.direction ?? 'CREDIT';
    const normalizedRef = normalizePaymentReference(params.rawRef);

    // Authenticity verification for bank/wallet emails
    let authenticityStatus: 'TRUSTED' | 'UNTRUSTED_SENDER' | 'SPOOF_SUSPECTED' = 'TRUSTED';
    if (params.source === 'BANK_EMAIL' || params.source === 'WALLET_ALERT') {
      const senderLower = (params.senderAddress ?? '').trim().toLowerCase();
      const domain = senderLower.includes('@') ? senderLower.split('@')[1] ?? '' : '';
      const isKnownBankDomain = TRUSTED_BANK_SENDER_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));

      if (!senderLower || !domain) {
        authenticityStatus = 'UNTRUSTED_SENDER';
      } else if (!isKnownBankDomain) {
        // Check if subject pretends to be a bank alert from a spoofed free-mail/unknown domain
        const pretendsBank = /\b(meezan|hbl|ubl|easypaisa|jazzcash|raast|bank alert|credit alert|transfer received)\b/i.test(
          `${params.subject ?? ''} ${params.rawExcerpt ?? ''}`,
        );
        authenticityStatus = pretendsBank ? 'SPOOF_SUSPECTED' : 'UNTRUSTED_SENDER';
      }

      if (params.trustedMailboxId) {
        const mailbox = await prisma.communicationAccount.findFirst({
          where: { id: params.trustedMailboxId, workspaceId: params.workspaceId },
        });
        if (!mailbox || mailbox.status === 'DISCONNECTED') {
          authenticityStatus = 'UNTRUSTED_SENDER';
        }
      }
    }

    const fingerprintHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          workspaceId: params.workspaceId,
          source: params.source,
          sender: (params.senderAddress ?? '').toLowerCase(),
          ref: normalizedRef ?? '',
          amount: amountStr,
          currency,
          direction,
          occurredAt: params.occurredAt ? new Date(params.occurredAt).toISOString().slice(0, 16) : '',
        }),
      )
      .digest('hex');

    const existing = await prisma.paymentEvidenceRecord.findUnique({ where: { fingerprintHash } });
    if (existing) return { evidence: existing, idempotentReplay: true };

    const evidence = await prisma.paymentEvidenceRecord.create({
      data: {
        workspaceId: params.workspaceId,
        source: params.source,
        trustedMailboxId: params.trustedMailboxId ?? null,
        senderAddress: params.senderAddress ?? null,
        subject: params.subject ?? null,
        rawRef: params.rawRef ?? null,
        normalizedRef,
        receivingAccount: params.receivingAccount ?? null,
        amount: new Prisma.Decimal(amountStr),
        currency,
        direction,
        occurredAt: params.occurredAt ? new Date(params.occurredAt) : new Date(),
        authenticityStatus,
        allocatedAmount: new Prisma.Decimal('0.00'),
        remainingAmount: new Prisma.Decimal(amountStr),
        fingerprintHash,
        rawExcerpt: params.rawExcerpt?.slice(0, 1000) ?? null,
      },
    });

    return { evidence, idempotentReplay: false };
  }

  async submitPaymentProof(params: {
    workspaceId: string;
    userId: string;
    customerId: string;
    orderId?: string | null;
    invoiceId?: string | null;
    amount: string | number;
    currency?: string;
    direction?: 'CREDIT' | 'DEBIT' | 'REFUND';
    method?: 'CASH' | 'BANK_TRANSFER' | 'EASYPAISA' | 'JAZZCASH' | 'CARD' | 'OTHER';
    externalReference?: string | null;
    receivingAccount?: string | null;
    transactionTimestamp?: string | Date | null;
    proofBuffer?: Buffer | null;
    proofMimeType?: string | null;
    proofStorageKey?: string | null;
    ocrExtractedJson?: Record<string, unknown> | null;
    idempotencyKey?: string | null;
    notes?: string | null;
  }) {
    const [ws, customer] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: params.workspaceId } }),
      prisma.customer.findFirst({ where: { id: params.customerId, workspaceId: params.workspaceId } }),
    ]);
    if (!ws) throw new NotFoundException('Workspace not found');
    if (!customer) throw new NotFoundException('Customer not found in workspace');

    const idemKey = params.idempotencyKey?.trim() || `pay_${crypto.randomUUID()}`;
    const existingByIdem = await prisma.paymentRecord.findUnique({ where: { idempotencyKey: idemKey } });
    if (existingByIdem) {
      return { payment: existingByIdem, idempotentReplay: true };
    }

    let outstandingOrderAmount: string | null = null;
    if (params.orderId) {
      const order = await prisma.order.findFirst({ where: { id: params.orderId, workspaceId: params.workspaceId } });
      if (!order) throw new NotFoundException('Order not found in workspace');
      outstandingOrderAmount = roundMoney(Decimal.max(0, new Decimal(order.grandTotal.toString()).minus(order.paidAllocated.toString())));
    } else if (params.invoiceId) {
      const inv = await prisma.invoice.findFirst({ where: { id: params.invoiceId, workspaceId: params.workspaceId } });
      if (!inv) throw new NotFoundException('Invoice not found in workspace');
      outstandingOrderAmount = roundMoney(inv.balanceDue.toString());
    }

    const amountStr = roundMoney(params.amount);
    const currency = (params.currency || ws.currency || 'PKR').toUpperCase();
    const normalizedRef = normalizePaymentReference(params.externalReference);

    // Layer 1: SHA-256 + Perceptual similarity + Duplicate reference
    const proofSha256 = params.proofBuffer ? computeSha256Hex(params.proofBuffer) : null;
    const proofPerceptualHash = params.proofBuffer ? computePerceptualHash64(params.proofBuffer) : null;

    const [dupSha, recentProofs, dupRef] = await Promise.all([
      proofSha256
        ? prisma.paymentRecord.findFirst({
            where: { workspaceId: params.workspaceId, proofSha256, evidenceStatus: { not: 'REJECTED' } },
          })
        : Promise.resolve(null),
      proofPerceptualHash
        ? prisma.paymentRecord.findMany({
            where: { workspaceId: params.workspaceId, proofPerceptualHash: { not: null }, evidenceStatus: { not: 'REJECTED' } },
            select: { id: true, proofPerceptualHash: true },
            orderBy: { createdAt: 'desc' },
            take: 100,
          })
        : Promise.resolve([]),
      normalizedRef
        ? prisma.paymentRecord.findFirst({
            where: { workspaceId: params.workspaceId, normalizedReference: normalizedRef, evidenceStatus: { not: 'REJECTED' } },
          })
        : Promise.resolve(null),
    ]);

    const nearDuplicatePerceptualFound =
      !dupSha &&
      Boolean(
        proofPerceptualHash &&
          recentProofs.some((r) => hammingDistanceHex64(proofPerceptualHash, r.proofPerceptualHash) <= 10),
      );

    // Layer 3: Image Metadata & Editing-Tool Risk Indicators
    const imageRisk = params.proofBuffer
      ? inspectImageMetadataRisk(params.proofBuffer, params.proofMimeType ?? undefined)
      : {
          riskIndicators: [],
          detectedEditors: [],
          riskScoreDelta: 0,
          explanation: 'No receipt image binary attached; verification relies on independent payment evidence or manual confirmation.',
        };

    // Layer 4: Independent Bank/Wallet Evidence Check (NEVER promotes to PROVIDER_VERIFIED!)
    let evidenceMatch:
      | {
          kind: 'EXACT_REF_TRUSTED' | 'AMOUNT_ONLY_CANDIDATE' | 'UNTRUSTED_OR_SPOOFED' | 'INSUFFICIENT_REMAINING' | 'NONE';
          evidenceId?: string;
          detail?: string;
        }
      | undefined = { kind: 'NONE' };

    let matchedEvidenceId: string | null = null;
    const claimedAmtDec = new Decimal(amountStr);

    if (normalizedRef) {
      const refEv = await prisma.paymentEvidenceRecord.findFirst({
        where: { workspaceId: params.workspaceId, normalizedRef },
        orderBy: { createdAt: 'desc' },
      });
      if (refEv) {
        if (refEv.authenticityStatus !== 'TRUSTED') {
          evidenceMatch = { kind: 'UNTRUSTED_OR_SPOOFED', evidenceId: refEv.id, detail: refEv.authenticityStatus };
        } else if (refEv.direction !== 'CREDIT' || refEv.currency.toUpperCase() !== currency) {
          evidenceMatch = { kind: 'UNTRUSTED_OR_SPOOFED', evidenceId: refEv.id, detail: 'Direction or currency mismatch' };
        } else if (new Decimal(refEv.remainingAmount.toString()).lt(claimedAmtDec)) {
          evidenceMatch = { kind: 'INSUFFICIENT_REMAINING', evidenceId: refEv.id, detail: 'Bank credit already fully allocated' };
        } else {
          evidenceMatch = { kind: 'EXACT_REF_TRUSTED', evidenceId: refEv.id };
          matchedEvidenceId = refEv.id;
        }
      }
    }

    if (evidenceMatch.kind === 'NONE') {
      // Check amount-only candidate — MUST stay candidate requiring review (NEVER auto-corroborate!)
      const amtEv = await prisma.paymentEvidenceRecord.findFirst({
        where: {
          workspaceId: params.workspaceId,
          currency,
          direction: 'CREDIT',
          amount: new Prisma.Decimal(amountStr),
        },
        orderBy: { createdAt: 'desc' },
      });
      if (amtEv) {
        if (amtEv.authenticityStatus !== 'TRUSTED') {
          evidenceMatch = { kind: 'UNTRUSTED_OR_SPOOFED', evidenceId: amtEv.id };
        } else if (new Decimal(amtEv.remainingAmount.toString()).lt(claimedAmtDec)) {
          evidenceMatch = { kind: 'INSUFFICIENT_REMAINING', evidenceId: amtEv.id };
        } else {
          evidenceMatch = { kind: 'AMOUNT_ONLY_CANDIDATE', evidenceId: amtEv.id };
        }
      }
    }

    const evaluation = evaluatePaymentShield({
      amount: amountStr,
      currency,
      direction: params.direction ?? 'CREDIT',
      expectedCurrency: ws.currency,
      outstandingOrderAmount,
      expectedReceivingAccount: ws.paymentAccountDetails,
      claimedReceivingAccount: params.receivingAccount,
      claimedReference: params.externalReference,
      exactDuplicateSha256Found: Boolean(dupSha),
      nearDuplicatePerceptualFound,
      duplicateReferenceFound: Boolean(dupRef),
      imageRisk,
      evidenceMatch,
    });

    const payment = await prisma.$transaction(async (tx) => {
      // Reserve matched bank evidence atomically if corroborated so one bank tx can NEVER be double-allocated!
      if (evaluation.evidenceStatus === 'BANK_EMAIL_CORROBORATED' && matchedEvidenceId) {
        const updatedEv = await tx.paymentEvidenceRecord.updateMany({
          where: {
            id: matchedEvidenceId,
            workspaceId: params.workspaceId,
            remainingAmount: { gte: new Prisma.Decimal(amountStr) },
          },
          data: {
            allocatedAmount: { increment: new Prisma.Decimal(amountStr) },
            remainingAmount: { decrement: new Prisma.Decimal(amountStr) },
          },
        });
        if (updatedEv.count !== 1) {
          evaluation.evidenceStatus = 'SUSPICIOUS';
          evaluation.riskFlags.push('BANK_EVIDENCE_ALREADY_ALLOCATED');
          evaluation.riskScore = Math.min(100, evaluation.riskScore + 65);
          matchedEvidenceId = null;
        }
      }

      const created = await tx.paymentRecord.create({
        data: {
          workspaceId: params.workspaceId,
          customerId: params.customerId,
          orderId: params.orderId ?? null,
          invoiceId: params.invoiceId ?? null,
          amount: new Prisma.Decimal(amountStr),
          currency,
          direction: params.direction ?? 'CREDIT',
          method: params.method ?? 'BANK_TRANSFER',
          evidenceStatus: evaluation.evidenceStatus,
          externalReference: params.externalReference ?? null,
          normalizedReference: normalizedRef,
          receivingAccount: params.receivingAccount ?? null,
          transactionTimestamp: params.transactionTimestamp ? new Date(params.transactionTimestamp) : null,
          proofStorageKey: params.proofStorageKey ?? null,
          proofSha256,
          proofPerceptualHash,
          riskScore: evaluation.riskScore,
          riskFlagsJson: evaluation.riskFlags,
          riskExplanation: evaluation.explanation,
          ocrExtractedJson: (params.ocrExtractedJson ?? undefined) as Prisma.InputJsonValue | undefined,
          corroboratedEvidenceId: matchedEvidenceId,
          allocatedAmount: new Prisma.Decimal('0.00'),
          unallocatedAmount: new Prisma.Decimal(amountStr),
          idempotencyKey: idemKey,
          actorUserId: params.userId,
          notes: params.notes ?? null,
        },
      });

      if (matchedEvidenceId) {
        await tx.paymentEvidenceRecord.update({
          where: { id: matchedEvidenceId },
          data: { matchedPaymentId: created.id },
        });
      }

      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'PAYMENT_PROOF_EVALUATED',
          resource: 'PaymentRecord',
          resourceId: created.id,
          details: {
            evidenceStatus: created.evidenceStatus,
            riskScore: created.riskScore,
            riskFlags: evaluation.riskFlags,
            amount: amountStr,
            currency,
          },
        },
      });

      return created;
    });

    // Soundbox warning ONLY for committed suspicious receipt!
    if (payment.evidenceStatus === 'SUSPICIOUS') {
      await this.emitCommittedSoundboxEvent({
        workspaceId: params.workspaceId,
        eventType: 'RECEIPT_SUSPICIOUS',
        severity: 'ALERT',
        amount: amountStr,
        currency,
        customerName: customer.name,
        referenceId: payment.id,
        title: 'Suspicious Payment Receipt Flagged',
        spokenTextPublic: 'Khabardaar! Ek payment receipt review ke liye flag hui hai. Pehle bank app check karein.',
        spokenTextPrivate: `Khabardaar! ${customer.name} ki ${currency} ${amountStr} ki receipt suspicious flag hui hai.`,
        dedupeKey: `sb_suspicious_${payment.id}`,
      });
    } else if (payment.evidenceStatus === 'BANK_EMAIL_CORROBORATED') {
      await this.emitCommittedSoundboxEvent({
        workspaceId: params.workspaceId,
        eventType: 'PAYMENT_VERIFIED',
        severity: 'SUCCESS',
        amount: amountStr,
        currency,
        customerName: customer.name,
        referenceId: payment.id,
        title: 'Bank Email Corroborated Payment',
        spokenTextPublic: 'Bank email se ek payment match ho gayi hai.',
        spokenTextPrivate: `${customer.name} ki ${currency} ${amountStr} payment bank email se match ho gayi hai.`,
        dedupeKey: `sb_corroborated_${payment.id}`,
      });
    }

    return { payment, evaluation, idempotentReplay: false };
  }

  /**
   * Explicitly confirm a payment (MANUALLY_CONFIRMED or PROVIDER_VERIFIED) and optionally allocate atomically!
   */
  async confirmAndAllocatePayment(params: {
    workspaceId: string;
    userId: string;
    paymentId: string;
    verificationMode: 'MANUALLY_CONFIRMED' | 'PROVIDER_VERIFIED';
    allocations?: Array<{ orderId?: string; invoiceId?: string; amount: string | number; note?: string }>;
    note?: string;
  }) {
    const payment = await prisma.paymentRecord.findFirst({
      where: { id: params.paymentId, workspaceId: params.workspaceId },
      include: { customer: true },
    });
    if (!payment) throw new NotFoundException('Payment record not found in workspace');
    if (payment.evidenceStatus === 'REJECTED' || payment.evidenceStatus === 'REVERSED') {
      throw new ConflictException(`Cannot confirm payment in status ${payment.evidenceStatus}`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const confirmed = await tx.paymentRecord.update({
        where: { id: payment.id },
        data: {
          evidenceStatus: params.verificationMode,
          notes: params.note ? `${payment.notes ? `${payment.notes}\n` : ''}${params.note}` : payment.notes,
        },
      });

      const targetAllocs =
        params.allocations && params.allocations.length > 0
          ? params.allocations
          : payment.orderId || payment.invoiceId
            ? [{ orderId: payment.orderId ?? undefined, invoiceId: payment.invoiceId ?? undefined, amount: payment.unallocatedAmount.toString() }]
            : [];

      const createdAllocations = [];
      let remaining = new Decimal(confirmed.unallocatedAmount.toString());

      for (const alloc of targetAllocs) {
        const reqAmt = new Decimal(roundMoney(alloc.amount));
        if (reqAmt.lte(0)) throw new BadRequestException('Allocation amount must be positive');
        if (reqAmt.gt(remaining)) {
          throw new ConflictException(`Allocation ${roundMoney(reqAmt)} exceeds remaining unallocated payment ${roundMoney(remaining)}`);
        }

        let allocationType: 'PAYMENT' | 'OVERPAYMENT' | 'ADVANCE' = 'PAYMENT';

        if (alloc.orderId) {
          const order = await tx.order.findFirst({ where: { id: alloc.orderId, workspaceId: params.workspaceId } });
          if (!order) throw new NotFoundException(`Order ${alloc.orderId} not found`);
          const newPaid = new Decimal(order.paidAllocated.toString()).plus(reqAmt);
          const grand = new Decimal(order.grandTotal.toString());
          if (newPaid.gt(grand)) allocationType = 'OVERPAYMENT';
          const newPayStatus = newPaid.gte(grand) ? 'PAID' : newPaid.gt(0) ? 'PARTIAL' : 'UNPAID';
          const newVerifStatus =
            params.verificationMode === 'PROVIDER_VERIFIED' ? 'PROVIDER_VERIFIED' : 'MANUALLY_CONFIRMED';

          await tx.order.update({
            where: { id: order.id },
            data: {
              paidAllocated: new Prisma.Decimal(roundMoney(newPaid)),
              digitalCollected:
                payment.method !== 'CASH'
                  ? { increment: new Prisma.Decimal(roundMoney(reqAmt)) }
                  : undefined,
              cashCollected:
                payment.method === 'CASH'
                  ? { increment: new Prisma.Decimal(roundMoney(reqAmt)) }
                  : undefined,
              paymentStatus: newPayStatus,
              paymentVerificationStatus: newVerifStatus,
              version: { increment: 1 },
            },
          });
        } else if (alloc.invoiceId) {
          const inv = await tx.invoice.findFirst({ where: { id: alloc.invoiceId, workspaceId: params.workspaceId } });
          if (!inv) throw new NotFoundException(`Invoice ${alloc.invoiceId} not found`);
          const newPaid = new Decimal(inv.paidAmount.toString()).plus(reqAmt);
          const grand = new Decimal(inv.grandTotal.toString());
          const newDue = Decimal.max(0, grand.minus(newPaid));
          if (newPaid.gt(grand)) allocationType = 'OVERPAYMENT';
          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              paidAmount: new Prisma.Decimal(roundMoney(newPaid)),
              balanceDue: new Prisma.Decimal(roundMoney(newDue)),
              status: newDue.eq(0) ? 'PAID' : 'PARTIALLY_PAID',
              version: { increment: 1 },
            },
          });
        } else {
          allocationType = 'ADVANCE';
        }

        const allocRow = await tx.paymentAllocation.create({
          data: {
            workspaceId: params.workspaceId,
            paymentId: payment.id,
            orderId: alloc.orderId ?? null,
            invoiceId: alloc.invoiceId ?? null,
            customerId: payment.customerId,
            amount: new Prisma.Decimal(roundMoney(reqAmt)),
            currency: payment.currency,
            allocationType,
            idempotencyKey: `alloc_${payment.id}_${alloc.orderId ?? alloc.invoiceId ?? 'adv'}_${crypto.randomUUID().slice(0, 8)}`,
            actorUserId: params.userId,
            note: alloc.note ?? null,
          },
        });
        createdAllocations.push(allocRow);
        remaining = remaining.minus(reqAmt);
      }

      // Reduce customer Khata balance cleanly by total confirmed payment (immutable KhataTransaction!)
      const alreadyBooked = await tx.khataTransaction.findUnique({ where: { idempotencyKey: `khata_pay_${payment.id}` } });
      if (!alreadyBooked) {
        const freshCustomer = await tx.customer.findUniqueOrThrow({ where: { id: payment.customerId } });
        const curBal = new Decimal(freshCustomer.khataBalance.toString());
        const payAmt = new Decimal(payment.amount.toString());
        const nextBal = curBal.minus(payAmt);
        await tx.customer.update({
          where: { id: freshCustomer.id },
          data: { khataBalance: new Prisma.Decimal(roundMoney(nextBal)) },
        });
        await tx.khataTransaction.create({
          data: {
            workspaceId: params.workspaceId,
            customerId: freshCustomer.id,
            orderId: payment.orderId ?? null,
            type: 'PAYMENT_COLLECTION',
            source: 'WASOOLI',
            amount: new Prisma.Decimal(roundMoney(payAmt.neg())),
            balanceAfter: new Prisma.Decimal(roundMoney(nextBal)),
            note: `Confirmed ${payment.method} payment (${params.verificationMode})${payment.externalReference ? ` Ref: ${payment.externalReference}` : ''}`,
            actorUserId: params.userId,
            idempotencyKey: `khata_pay_${payment.id}`,
          },
        });
      }

      const finalAllocated = new Decimal(payment.amount.toString()).minus(remaining);
      const finalPayment = await tx.paymentRecord.update({
        where: { id: payment.id },
        data: {
          allocatedAmount: new Prisma.Decimal(roundMoney(finalAllocated)),
          unallocatedAmount: new Prisma.Decimal(roundMoney(remaining)),
        },
        include: { allocations: true },
      });

      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'PAYMENT_CONFIRMED_AND_ALLOCATED',
          resource: 'PaymentRecord',
          resourceId: payment.id,
          details: {
            verificationMode: params.verificationMode,
            allocationsCount: createdAllocations.length,
            unallocatedAdvance: roundMoney(remaining),
          },
        },
      });

      return finalPayment;
    });

    await this.emitCommittedSoundboxEvent({
      workspaceId: params.workspaceId,
      eventType: 'PAYMENT_VERIFIED',
      severity: 'SUCCESS',
      amount: roundMoney(updated.amount.toString()),
      currency: updated.currency,
      customerName: payment.customer.name,
      referenceId: updated.id,
      title: 'Payment Verified & Allocated',
      spokenTextPublic: 'Ek verified payment receive aur record ho gayi hai.',
      spokenTextPrivate: `${payment.customer.name} se ${updated.currency} ${roundMoney(updated.amount.toString())} ki verified payment receive ho gayi hai.`,
      dedupeKey: `sb_verified_${updated.id}`,
    });

    return { payment: updated };
  }

  async rejectPayment(workspaceId: string, userId: string, paymentId: string, reason: string) {
    const payment = await prisma.paymentRecord.findFirst({ where: { id: paymentId, workspaceId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.evidenceStatus === 'MANUALLY_CONFIRMED' || payment.evidenceStatus === 'PROVIDER_VERIFIED') {
      throw new ConflictException('Confirmed payments cannot be rejected — use audited reversal instead.');
    }
    const updated = await prisma.$transaction(async (tx) => {
      if (payment.corroboratedEvidenceId) {
        await tx.paymentEvidenceRecord.update({
          where: { id: payment.corroboratedEvidenceId },
          data: {
            allocatedAmount: { decrement: payment.amount },
            remainingAmount: { increment: payment.amount },
            matchedPaymentId: null,
          },
        });
      }
      const p = await tx.paymentRecord.update({
        where: { id: payment.id },
        data: { evidenceStatus: 'REJECTED', notes: reason },
      });
      await tx.auditLog.create({
        data: { workspaceId, userId, action: 'PAYMENT_REJECTED', resource: 'PaymentRecord', resourceId: p.id, details: { reason } },
      });
      return p;
    });
    return { payment: updated };
  }

  async reverseOrRefundPayment(params: {
    workspaceId: string;
    userId: string;
    paymentId: string;
    kind: 'REVERSAL' | 'REFUND';
    amount?: string | number;
    reason: string;
  }) {
    const payment = await prisma.paymentRecord.findFirst({
      where: { id: params.paymentId, workspaceId: params.workspaceId },
      include: { allocations: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.evidenceStatus === 'REVERSED' || payment.evidenceStatus === 'REJECTED') {
      throw new ConflictException(`Payment is already ${payment.evidenceStatus}`);
    }

    const revAmt = new Decimal(roundMoney(params.amount ?? payment.amount.toString()));
    if (revAmt.lte(0) || revAmt.gt(new Decimal(payment.amount.toString()))) {
      throw new BadRequestException('Reversal/refund amount must be between 0 and original payment amount');
    }

    return prisma.$transaction(async (tx) => {
      // Reverse allocations proportionally on linked orders & invoices
      let remainingToReverse = revAmt;
      for (const alloc of payment.allocations) {
        if (remainingToReverse.lte(0)) break;
        const allocAmt = new Decimal(alloc.amount.toString());
        const cut = Decimal.min(allocAmt, remainingToReverse);
        if (alloc.orderId) {
          const order = await tx.order.findUnique({ where: { id: alloc.orderId } });
          if (order) {
            const nextPaid = Decimal.max(0, new Decimal(order.paidAllocated.toString()).minus(cut));
            await tx.order.update({
              where: { id: order.id },
              data: {
                paidAllocated: new Prisma.Decimal(roundMoney(nextPaid)),
                paymentStatus: params.kind === 'REFUND' && nextPaid.eq(0) ? 'REFUNDED' : nextPaid.gt(0) ? 'PARTIAL' : 'UNPAID',
                version: { increment: 1 },
              },
            });
          }
        }
        if (alloc.invoiceId) {
          const inv = await tx.invoice.findUnique({ where: { id: alloc.invoiceId } });
          if (inv) {
            const nextPaid = Decimal.max(0, new Decimal(inv.paidAmount.toString()).minus(cut));
            const nextDue = Decimal.max(0, new Decimal(inv.grandTotal.toString()).minus(nextPaid));
            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                paidAmount: new Prisma.Decimal(roundMoney(nextPaid)),
                balanceDue: new Prisma.Decimal(roundMoney(nextDue)),
                status: nextDue.eq(0) ? 'PAID' : nextPaid.gt(0) ? 'PARTIALLY_PAID' : 'ISSUED',
                version: { increment: 1 },
              },
            });
          }
        }
        await tx.paymentAllocation.create({
          data: {
            workspaceId: params.workspaceId,
            paymentId: payment.id,
            orderId: alloc.orderId,
            invoiceId: alloc.invoiceId,
            customerId: payment.customerId,
            amount: new Prisma.Decimal(roundMoney(cut.neg())),
            currency: payment.currency,
            allocationType: params.kind,
            idempotencyKey: `rev_alloc_${payment.id}_${alloc.id}_${crypto.randomUUID().slice(0, 8)}`,
            actorUserId: params.userId,
            note: params.reason,
          },
        });
        remainingToReverse = remainingToReverse.minus(cut);
      }

      // Restore customer Khata balance with immutable reversal/refund transaction
      const cust = await tx.customer.findUniqueOrThrow({ where: { id: payment.customerId } });
      const nextBal = new Decimal(cust.khataBalance.toString()).plus(revAmt);
      await tx.customer.update({
        where: { id: cust.id },
        data: { khataBalance: new Prisma.Decimal(roundMoney(nextBal)) },
      });
      await tx.khataTransaction.create({
        data: {
          workspaceId: params.workspaceId,
          customerId: cust.id,
          orderId: payment.orderId ?? null,
          type: params.kind === 'REFUND' ? 'REFUND' : 'REVERSAL',
          source: 'REVERSAL',
          amount: new Prisma.Decimal(roundMoney(revAmt)),
          balanceAfter: new Prisma.Decimal(roundMoney(nextBal)),
          note: `${params.kind}: ${params.reason}`,
          actorUserId: params.userId,
          idempotencyKey: `khata_rev_${payment.id}_${crypto.randomUUID().slice(0, 8)}`,
        },
      });

      const updated = await tx.paymentRecord.update({
        where: { id: payment.id },
        data: {
          evidenceStatus: 'REVERSED',
          notes: `${payment.notes ? `${payment.notes}\n` : ''}[${params.kind}] ${params.reason}`,
        },
      });

      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: `PAYMENT_${params.kind}`,
          resource: 'PaymentRecord',
          resourceId: payment.id,
          details: { amount: roundMoney(revAmt), reason: params.reason },
        },
      });

      return { payment: updated, reversedAmount: roundMoney(revAmt), newCustomerBalance: roundMoney(nextBal) };
    });
  }

  async listPayments(workspaceId: string) {
    const [payments, evidence] = await Promise.all([
      prisma.paymentRecord.findMany({
        where: { workspaceId },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          allocations: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 60,
      }),
      prisma.paymentEvidenceRecord.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);
    return { payments, evidence };
  }

  // ============================================================================
  // 3. Shaam Ka Hisab — Daily Cash Settlement (Zero Rider/Counter Double-Count)
  // ============================================================================

  async recordCashMovement(params: {
    workspaceId: string;
    userId: string;
    movementType: 'OPENING' | 'EXPENSE' | 'WITHDRAWAL' | 'RIDER_HANDOVER' | 'REFUND_CASH' | 'ADJUSTMENT';
    amount: string | number;
    currency?: string;
    riderId?: string | null;
    orderId?: string | null;
    note: string;
    idempotencyKey?: string;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const amountStr = roundMoney(params.amount);
    if (new Decimal(amountStr).lte(0)) throw new BadRequestException('Cash movement amount must be positive');
    const idem = params.idempotencyKey?.trim() || `cash_${crypto.randomUUID()}`;
    const existing = await prisma.cashDrawerMovement.findUnique({ where: { idempotencyKey: idem } });
    if (existing) return { movement: existing, idempotentReplay: true };

    const movement = await prisma.cashDrawerMovement.create({
      data: {
        workspaceId: params.workspaceId,
        movementType: params.movementType,
        amount: new Prisma.Decimal(amountStr),
        currency: (params.currency || ws.currency || 'PKR').toUpperCase(),
        riderId: params.riderId ?? null,
        orderId: params.orderId ?? null,
        note: params.note.trim(),
        actorUserId: params.userId,
        idempotencyKey: idem,
      },
    });
    await prisma.auditLog.create({
      data: { workspaceId: params.workspaceId, userId: params.userId, action: `CASH_${params.movementType}`, resource: 'CashDrawerMovement', resourceId: movement.id, details: { amount: amountStr, note: params.note } },
    });
    return { movement, idempotentReplay: false };
  }

  async previewDailyCashSettlement(workspaceId: string, settlementDate?: string) {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const dateKey = settlementDate || new Date().toISOString().slice(0, 10);
    const start = new Date(`${dateKey}T00:00:00.000Z`);
    const end = new Date(`${dateKey}T23:59:59.999Z`);

    const [orders, movements, cashKhata, digitalPayments] = await Promise.all([
      prisma.order.findMany({
        where: { workspaceId, updatedAt: { gte: start, lte: end }, status: { not: 'CANCELLED' } },
        select: { id: true, orderNumber: true, riderId: true, cashCollected: true, digitalCollected: true },
      }),
      prisma.cashDrawerMovement.findMany({
        where: { workspaceId, occurredAt: { gte: start, lte: end } },
        orderBy: { occurredAt: 'asc' },
      }),
      prisma.khataTransaction.findMany({
        where: {
          workspaceId,
          type: 'PAYMENT_COLLECTION',
          orderId: null, // Only standalone Khata cash collections (order cash already counted separately!)
          createdAt: { gte: start, lte: end },
          note: { not: { contains: 'BANK_TRANSFER' } },
        },
      }),
      prisma.paymentRecord.findMany({
        where: {
          workspaceId,
          method: { not: 'CASH' },
          evidenceStatus: { in: ['BANK_EMAIL_CORROBORATED', 'MANUALLY_CONFIRMED', 'PROVIDER_VERIFIED'] },
          createdAt: { gte: start, lte: end },
        },
      }),
    ]);

    // STRICT ANTI-DOUBLE-COUNTING:
    // - Counter cash sales = cashCollected on orders with NO rider assigned
    // - Rider cash collected = cashCollected on orders WITH a rider assigned (stays in rider's hand until RIDER_HANDOVER!)
    // - Rider cash handed over = explicit RIDER_HANDOVER CashDrawerMovement entries!
    let counterCashSales = new Decimal(0);
    let riderCashCollected = new Decimal(0);
    let digitalTotal = new Decimal(0);
    for (const o of orders) {
      if (o.riderId) riderCashCollected = riderCashCollected.plus(o.cashCollected.toString());
      else counterCashSales = counterCashSales.plus(o.cashCollected.toString());
      digitalTotal = digitalTotal.plus(o.digitalCollected.toString());
    }
    for (const dp of digitalPayments) {
      if (!dp.orderId) digitalTotal = digitalTotal.plus(dp.amount.toString());
    }

    let openingCash = new Decimal(0);
    let riderCashHandedOver = new Decimal(0);
    let cashExpenses = new Decimal(0);
    let cashRefunds = new Decimal(0);
    let cashWithdrawals = new Decimal(0);

    for (const m of movements) {
      const amt = new Decimal(m.amount.toString());
      if (m.movementType === 'OPENING') openingCash = openingCash.plus(amt);
      else if (m.movementType === 'RIDER_HANDOVER') riderCashHandedOver = riderCashHandedOver.plus(amt);
      else if (m.movementType === 'EXPENSE') cashExpenses = cashExpenses.plus(amt);
      else if (m.movementType === 'REFUND_CASH') cashRefunds = cashRefunds.plus(amt);
      else if (m.movementType === 'WITHDRAWAL') cashWithdrawals = cashWithdrawals.plus(amt);
    }

    let cashCollections = new Decimal(0);
    for (const k of cashKhata) {
      cashCollections = cashCollections.plus(new Decimal(k.amount.toString()).abs());
    }

    const preview = calculateDailyCashSettlement({
      openingCash: roundMoney(openingCash),
      counterCashSales: roundMoney(counterCashSales),
      cashCollections: roundMoney(cashCollections),
      riderCashCollected: roundMoney(riderCashCollected),
      riderCashHandedOver: roundMoney(riderCashHandedOver),
      cashExpenses: roundMoney(cashExpenses),
      cashRefunds: roundMoney(cashRefunds),
      cashWithdrawals: roundMoney(cashWithdrawals),
      digitalPaymentsTotal: roundMoney(digitalTotal),
      actualCashCounted: 0,
    });

    return {
      settlementDate: dateKey,
      currency: ws.currency,
      openingCash: roundMoney(openingCash),
      counterCashSales: roundMoney(counterCashSales),
      cashCollections: roundMoney(cashCollections),
      riderCashCollected: roundMoney(riderCashCollected),
      riderCashHandedOver: roundMoney(riderCashHandedOver),
      riderCashPendingHandover: preview.riderCashPendingHandover,
      cashExpenses: roundMoney(cashExpenses),
      cashRefunds: roundMoney(cashRefunds),
      cashWithdrawals: roundMoney(cashWithdrawals),
      digitalPaymentsTotal: preview.digitalPaymentsTotal,
      expectedCashInDrawer: preview.expectedCashInDrawer,
      movements,
    };
  }

  async closeDailyCashSettlement(params: {
    workspaceId: string;
    userId: string;
    settlementDate?: string;
    actualCashCounted: string | number;
    openingCashOverride?: string | number;
    notes?: string;
    correctionOfId?: string | null;
  }) {
    const preview = await this.previewDailyCashSettlement(params.workspaceId, params.settlementDate);
    const openingCash = params.openingCashOverride !== undefined ? roundMoney(params.openingCashOverride) : preview.openingCash;

    const calc = calculateDailyCashSettlement({
      openingCash,
      counterCashSales: preview.counterCashSales,
      cashCollections: preview.cashCollections,
      riderCashCollected: preview.riderCashCollected,
      riderCashHandedOver: preview.riderCashHandedOver,
      cashExpenses: preview.cashExpenses,
      cashRefunds: preview.cashRefunds,
      cashWithdrawals: preview.cashWithdrawals,
      digitalPaymentsTotal: preview.digitalPaymentsTotal,
      actualCashCounted: params.actualCashCounted,
    });

    const record = await prisma.$transaction(async (tx) => {
      if (params.correctionOfId) {
        await tx.dailyCashSettlement.updateMany({
          where: { id: params.correctionOfId, workspaceId: params.workspaceId },
          data: { status: 'CORRECTED' },
        });
      }
      const created = await tx.dailyCashSettlement.create({
        data: {
          workspaceId: params.workspaceId,
          settlementDate: preview.settlementDate,
          currency: preview.currency,
          openingCash: new Prisma.Decimal(openingCash),
          counterCashSales: new Prisma.Decimal(preview.counterCashSales),
          cashCollections: new Prisma.Decimal(preview.cashCollections),
          riderCashCollected: new Prisma.Decimal(preview.riderCashCollected),
          riderCashHandedOver: new Prisma.Decimal(preview.riderCashHandedOver),
          cashExpenses: new Prisma.Decimal(preview.cashExpenses),
          cashRefunds: new Prisma.Decimal(preview.cashRefunds),
          cashWithdrawals: new Prisma.Decimal(preview.cashWithdrawals),
          digitalPaymentsTotal: new Prisma.Decimal(calc.digitalPaymentsTotal),
          expectedCashInDrawer: new Prisma.Decimal(calc.expectedCashInDrawer),
          actualCashCounted: new Prisma.Decimal(calc.actualCashCounted),
          varianceAmount: new Prisma.Decimal(calc.varianceAmount),
          varianceStatus: calc.varianceStatus,
          breakdownJson: {
            riderCashPendingHandover: calc.riderCashPendingHandover,
            movementCount: preview.movements.length,
          },
          status: 'CLOSED',
          correctionOfId: params.correctionOfId ?? null,
          notes: params.notes ?? null,
          closedByUserId: params.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'DAILY_CASH_SETTLEMENT_CLOSED',
          resource: 'DailyCashSettlement',
          resourceId: created.id,
          details: {
            date: preview.settlementDate,
            expected: calc.expectedCashInDrawer,
            counted: calc.actualCashCounted,
            varianceStatus: calc.varianceStatus,
            varianceAmount: calc.varianceAmount,
          },
        },
      });
      return created;
    });

    await this.emitCommittedSoundboxEvent({
      workspaceId: params.workspaceId,
      eventType: calc.varianceStatus === 'SHORTAGE' ? 'CASH_SHORTAGE' : 'CASH_SETTLED',
      severity: calc.varianceStatus === 'SHORTAGE' ? 'WARN' : 'SUCCESS',
      amount: calc.varianceAmount,
      currency: preview.currency,
      referenceId: record.id,
      title: `Shaam Ka Hisab: ${calc.varianceStatus}`,
      spokenTextPublic:
        calc.varianceStatus === 'SHORTAGE'
          ? 'Shaam ka hisab close hua hai, lekin cash mein kami detect hui hai. Register check karein.'
          : 'Shabash! Shaam ka hisab mukammal aur record ho gaya hai.',
      spokenTextPrivate:
        calc.varianceStatus === 'SHORTAGE'
          ? `Shaam ke hisab mein ${preview.currency} ${roundMoney(new Decimal(calc.varianceAmount).abs())} ki kami hai.`
          : calc.varianceStatus === 'SURPLUS'
            ? `Shaam ka hisab close hua, ${preview.currency} ${calc.varianceAmount} extra cash mila hai.`
            : `Shabash! Shaam ka hisab bilkul barabar hai (${preview.currency} ${calc.actualCashCounted}).`,
      dedupeKey: `sb_cash_${record.id}`,
    });

    return { settlement: record, summary: calc };
  }

  async listDailyCashSettlements(workspaceId: string) {
    const settlements = await prisma.dailyCashSettlement.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return { settlements };
  }

  // ============================================================================
  // 4. Supplier Intelligence, Immutable Supplier Ledger & Margin Guard
  // ============================================================================

  async listSuppliers(workspaceId: string) {
    const suppliers = await prisma.supplier.findMany({
      where: { workspaceId, active: true },
      include: {
        entries: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { payableBalance: 'desc' },
    });
    // Group payables cleanly by currency (NEVER combine incompatible currencies!)
    const payablesByCurrency: Record<string, string> = {};
    for (const s of suppliers) {
      const prev = new Decimal(payablesByCurrency[s.currency] ?? '0');
      payablesByCurrency[s.currency] = roundMoney(prev.plus(s.payableBalance.toString()));
    }
    return { suppliers, payablesByCurrency };
  }

  async createSupplier(params: {
    workspaceId: string;
    userId: string;
    name: string;
    phone?: string;
    email?: string;
    address?: string;
    currency?: string;
    paymentTerms?: string;
    notes?: string;
  }) {
    const ws = await prisma.workspace.findUnique({ where: { id: params.workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    const supplier = await prisma.supplier.create({
      data: {
        workspaceId: params.workspaceId,
        name: params.name.trim(),
        phone: params.phone?.trim() || null,
        email: params.email?.trim() || null,
        address: params.address?.trim() || null,
        currency: (params.currency || ws.currency || 'PKR').toUpperCase(),
        paymentTerms: params.paymentTerms?.trim() || null,
        notes: params.notes?.trim() || null,
      },
    });
    return { supplier };
  }

  async postSupplierLedgerEntry(params: {
    workspaceId: string;
    userId: string;
    supplierId: string;
    entryType: 'INVOICE' | 'PAYMENT' | 'RETURN_CREDIT' | 'ADJUSTMENT' | 'REVERSAL';
    amount: string | number;
    currency?: string;
    invoiceNumber?: string;
    dueDate?: string;
    items?: Array<{ rateListItemId?: string; name: string; quantity: number; unitCost: number }>;
    note?: string;
    idempotencyKey?: string;
  }) {
    const supplier = await prisma.supplier.findFirst({ where: { id: params.supplierId, workspaceId: params.workspaceId } });
    if (!supplier) throw new NotFoundException('Supplier not found in workspace');
    const entryCurrency = (params.currency || supplier.currency).toUpperCase();
    if (entryCurrency !== supplier.currency) {
      throw new BadRequestException(
        `Currency mismatch: supplier account is in ${supplier.currency}, cannot mix ${entryCurrency} balance.`,
      );
    }

    const idem = params.idempotencyKey?.trim() || `sup_${crypto.randomUUID()}`;
    const existing = await prisma.supplierLedgerEntry.findUnique({ where: { idempotencyKey: idem } });
    if (existing) return { entry: existing, idempotentReplay: true };

    const rawAmt = new Decimal(roundMoney(params.amount)).abs();
    if (rawAmt.lte(0)) throw new BadRequestException('Amount must be positive');
    const signedDelta =
      params.entryType === 'PAYMENT' || params.entryType === 'RETURN_CREDIT' ? rawAmt.neg() : rawAmt;

    return prisma.$transaction(async (tx) => {
      const fresh = await tx.supplier.findUniqueOrThrow({ where: { id: supplier.id } });
      const nextBal = new Decimal(fresh.payableBalance.toString()).plus(signedDelta);

      const entry = await tx.supplierLedgerEntry.create({
        data: {
          workspaceId: params.workspaceId,
          supplierId: supplier.id,
          entryType: params.entryType,
          amount: new Prisma.Decimal(roundMoney(signedDelta)),
          balanceAfter: new Prisma.Decimal(roundMoney(nextBal)),
          currency: supplier.currency,
          invoiceNumber: params.invoiceNumber ?? null,
          dueDate: params.dueDate ? new Date(params.dueDate) : null,
          itemsJson: params.items ? (params.items as unknown as Prisma.InputJsonValue) : undefined,
          idempotencyKey: idem,
          actorUserId: params.userId,
          note: params.note ?? null,
        },
      });

      await tx.supplier.update({
        where: { id: supplier.id },
        data: { payableBalance: new Prisma.Decimal(roundMoney(nextBal)) },
      });

      // If supplier invoice includes items mapped to RateListItem:
      // 1. Update costPrice (NEVER silently change selling unitPrice!)
      // 2. Increase stockQty via immutable StockMovement!
      const marginAlerts: Array<{
        rateListItemId: string;
        name: string;
        costPrice: string;
        sellingPrice: string;
        grossMarginPct: string;
        suggestedSellingPrice: string;
      }> = [];

      if (params.entryType === 'INVOICE' && params.items?.length) {
        for (const it of params.items) {
          if (!it.rateListItemId) continue;
          const rli = await tx.rateListItem.findFirst({
            where: { id: it.rateListItemId, workspaceId: params.workspaceId },
          });
          if (!rli) continue;
          const newCost = roundMoney(it.unitCost);
          const qtyDec = new Decimal(it.quantity);
          const nextStock = new Decimal(rli.stockQty.toString()).plus(qtyDec);

          await tx.rateListItem.update({
            where: { id: rli.id },
            data: {
              costPrice: new Prisma.Decimal(newCost),
              stockQty: new Prisma.Decimal(nextStock.toFixed(3)),
            },
          });

          await tx.stockMovement.create({
            data: {
              workspaceId: params.workspaceId,
              rateListItemId: rli.id,
              movementType: 'SUPPLIER_PURCHASE',
              quantityDelta: new Prisma.Decimal(qtyDec.toFixed(3)),
              reservedDelta: new Prisma.Decimal('0.000'),
              stockAfter: new Prisma.Decimal(nextStock.toFixed(3)),
              unitCost: new Prisma.Decimal(newCost),
              referenceType: 'SupplierLedgerEntry',
              referenceId: entry.id,
              note: `Supplier invoice ${params.invoiceNumber ?? entry.id.slice(-6)}`,
              actorUserId: params.userId,
              idempotencyKey: `sm_sup_${entry.id}_${rli.id}`,
            },
          });

          const margin = calculateGrossMargin({
            costPrice: newCost,
            sellingPrice: rli.unitPrice.toString(),
            minMarginPct: rli.minMarginPct.toString(),
          });
          if (margin.belowThreshold) {
            marginAlerts.push({
              rateListItemId: rli.id,
              name: rli.name,
              costPrice: newCost,
              sellingPrice: roundMoney(rli.unitPrice.toString()),
              grossMarginPct: margin.grossMarginPct,
              suggestedSellingPrice: margin.suggestedSellingPrice,
            });
          }
        }
      }

      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: `SUPPLIER_${params.entryType}`,
          resource: 'SupplierLedgerEntry',
          resourceId: entry.id,
          details: { supplierId: supplier.id, delta: roundMoney(signedDelta), balanceAfter: roundMoney(nextBal) },
        },
      });

      return { entry, payableBalanceAfter: roundMoney(nextBal), marginAlerts, idempotentReplay: false };
    });
  }

  async getMarginAlerts(workspaceId: string) {
    const items = await prisma.rateListItem.findMany({
      where: { workspaceId, active: true, costPrice: { not: null } },
    });
    const alerts = [];
    for (const item of items) {
      const m = calculateGrossMargin({
        costPrice: item.costPrice!.toString(),
        sellingPrice: item.unitPrice.toString(),
        minMarginPct: item.minMarginPct.toString(),
      });
      if (m.belowThreshold) {
        alerts.push({
          rateListItemId: item.id,
          name: item.name,
          unit: item.unit,
          costPrice: roundMoney(item.costPrice!.toString()),
          sellingPrice: roundMoney(item.unitPrice.toString()),
          minMarginPct: item.minMarginPct.toString(),
          grossMarginPct: m.grossMarginPct,
          grossMarginAmount: m.grossMarginAmount,
          suggestedSellingPrice: m.suggestedSellingPrice,
        });
      }
    }
    return { alerts };
  }

  async applyAuthorizedRateSuggestion(params: {
    workspaceId: string;
    userId: string;
    rateListItemId: string;
    newSellingPrice: string | number;
    reason?: string;
  }) {
    const item = await prisma.rateListItem.findFirst({
      where: { id: params.rateListItemId, workspaceId: params.workspaceId },
    });
    if (!item) throw new NotFoundException('Rate list item not found');
    const nextPrice = roundMoney(params.newSellingPrice);
    if (new Decimal(nextPrice).lte(0)) throw new BadRequestException('Selling price must be positive');

    return prisma.$transaction(async (tx) => {
      const updated = await tx.rateListItem.update({
        where: { id: item.id },
        data: { unitPrice: new Prisma.Decimal(nextPrice) },
      });
      await tx.rateListHistory.create({
        data: {
          rateListItemId: item.id,
          oldPrice: item.unitPrice,
          newPrice: new Prisma.Decimal(nextPrice),
          changedBy: params.userId,
          reason: params.reason ?? 'Authorized Margin Guard rate update',
        },
      });
      await tx.auditLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          action: 'RATE_LIST_PRICE_UPDATED_FROM_MARGIN_GUARD',
          resource: 'RateListItem',
          resourceId: item.id,
          details: { oldPrice: item.unitPrice.toString(), newPrice: nextPrice },
        },
      });
      return { item: updated };
    });
  }
}
