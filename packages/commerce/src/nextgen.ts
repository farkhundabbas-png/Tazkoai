import { roundMoney } from '@tazko/shared';
import { Decimal } from 'decimal.js';
import crypto from 'node:crypto';

// ============================================================================
// 1. Payment Shield (4-Layer) Deterministic Helpers
// ============================================================================

export function normalizePaymentReference(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
  return cleaned.length >= 4 ? cleaned : null;
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Deterministic 64-bit byte-bucket perceptual fingerprint for receipt images.
 * Useful for catching near-identical re-saved screenshots; never claimed as 100% tamper detection.
 */
export function computePerceptualHash64(buffer: Buffer): string {
  if (buffer.length === 0) return '0000000000000000';
  const buckets = new Array<number>(64).fill(0);
  const counts = new Array<number>(64).fill(0);
  const start = Math.min(64, Math.floor(buffer.length * 0.05));
  const end = Math.max(start + 1, buffer.length - Math.floor(buffer.length * 0.02));
  const span = Math.max(1, end - start);
  for (let i = start; i < end; i++) {
    const idx = Math.min(63, Math.floor(((i - start) * 64) / span));
    buckets[idx] = (buckets[idx] ?? 0) + (buffer[i] ?? 0);
    counts[idx] = (counts[idx] ?? 0) + 1;
  }
  const avgs = buckets.map((sum, i) => (counts[i] ? sum / counts[i]! : 0));
  const mean = avgs.reduce((a, b) => a + b, 0) / 64;
  let bits = '';
  for (let i = 0; i < 64; i++) {
    bits += avgs[i]! >= mean ? '1' : '0';
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistanceHex64(a?: string | null, b?: string | null): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    dist += ((x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1));
  }
  return dist;
}

const EDITING_TOOL_MARKERS = [
  'adobe photoshop',
  'photoshop',
  'gimp',
  'canva',
  'picsart',
  'snapseed',
  'lightroom',
  'pixelmator',
  'paint.net',
  'coreldraw',
  'illustrator',
  'affinity photo',
  'photopea',
  'figma',
];

export interface ImageRiskAnalysis {
  riskIndicators: string[];
  detectedEditors: string[];
  riskScoreDelta: number;
  explanation: string;
}

export function inspectImageMetadataRisk(buffer: Buffer, mimeType?: string): ImageRiskAnalysis {
  const indicators: string[] = [];
  const editors: string[] = [];
  let score = 0;

  if (buffer.length < 256) {
    indicators.push('TINY_IMAGE_PAYLOAD');
    score += 15;
  }

  // Scan first 64KB + last 16KB as ASCII/Latin1 for XMP/EXIF/Software headers
  const head = buffer.subarray(0, Math.min(buffer.length, 65536)).toString('latin1').toLowerCase();
  const tail = buffer.length > 65536 ? buffer.subarray(Math.max(0, buffer.length - 16384)).toString('latin1').toLowerCase() : '';
  const sample = `${head}\n${tail}`;

  for (const marker of EDITING_TOOL_MARKERS) {
    if (sample.includes(marker)) {
      editors.push(marker);
    }
  }
  if (editors.length > 0) {
    indicators.push(`EDITING_TOOL_METADATA:${editors.join(',')}`);
    score += 45;
  }

  if (mimeType && !/^image\/(png|jpeg|jpg|webp|heic)$/i.test(mimeType) && mimeType !== 'application/pdf') {
    indicators.push('UNEXPECTED_MIME_TYPE');
    score += 10;
  }

  const explanation =
    editors.length > 0
      ? `Editing software metadata detected (${editors.join(', ')}). Treat as a risk indicator requiring independent bank/wallet confirmation — not definitive fraud proof.`
      : indicators.length > 0
        ? `Image risk indicators found (${indicators.join(', ')}). Remember: a clean-looking screenshot is never standalone proof of payment.`
        : 'No editing software markers found in image headers. Screenshot alone still remains unverified until independently confirmed.';

  return { riskIndicators: indicators, detectedEditors: editors, riskScoreDelta: score, explanation };
}

export interface PaymentShieldInput {
  amount: string | number;
  currency: string;
  direction?: 'CREDIT' | 'DEBIT' | 'REFUND';
  expectedCurrency: string;
  outstandingOrderAmount?: string | number | null;
  expectedReceivingAccount?: string | null;
  claimedReceivingAccount?: string | null;
  claimedReference?: string | null;
  transactionTimestamp?: Date | null;
  exactDuplicateSha256Found: boolean;
  nearDuplicatePerceptualFound: boolean;
  duplicateReferenceFound: boolean;
  imageRisk: ImageRiskAnalysis;
  evidenceMatch?: {
    kind: 'EXACT_REF_TRUSTED' | 'AMOUNT_ONLY_CANDIDATE' | 'UNTRUSTED_OR_SPOOFED' | 'INSUFFICIENT_REMAINING' | 'NONE';
    evidenceId?: string;
    detail?: string;
  };
}

export interface PaymentShieldEvaluation {
  evidenceStatus:
    | 'CLAIMED_UNVERIFIED'
    | 'SUSPICIOUS'
    | 'BANK_EMAIL_CORROBORATED';
  riskScore: number;
  riskFlags: string[];
  isPartialPayment: boolean;
  explanation: string;
}

/**
 * 4-Layer Payment Proof Verification Shield evaluator.
 * STRICT INVARIANTS:
 * - Never auto-promotes to PROVIDER_VERIFIED from screenshots or bank emails.
 * - Legitimate partial payments are allowed and NEVER flagged as fraudulent solely for being partial.
 * - Amount-only bank email matches stay CLAIMED_UNVERIFIED (candidate requiring review).
 * - Spoofed / untrusted bank emails NEVER corroborate a payment.
 */
export function evaluatePaymentShield(input: PaymentShieldInput): PaymentShieldEvaluation {
  const flags: string[] = [];
  let riskScore = 0;

  // Layer 1: Duplicate & Replay Detection
  if (input.exactDuplicateSha256Found) {
    flags.push('EXACT_DUPLICATE_RECEIPT_SHA256');
    riskScore += 70;
  } else if (input.nearDuplicatePerceptualFound) {
    flags.push('SIMILAR_RECEIPT_PERCEPTUAL_MATCH');
    riskScore += 45;
  }
  if (input.duplicateReferenceFound) {
    flags.push('DUPLICATE_TRANSACTION_REFERENCE');
    riskScore += 65;
  }

  // Layer 2: Business Validation
  const amt = new Decimal(input.amount);
  if (amt.lte(0)) {
    flags.push('NON_POSITIVE_AMOUNT');
    riskScore += 50;
  }
  if (input.direction && input.direction !== 'CREDIT') {
    flags.push('NON_CREDIT_DIRECTION');
    riskScore += 60;
  }
  if (input.currency.toUpperCase() !== input.expectedCurrency.toUpperCase()) {
    flags.push('CURRENCY_MISMATCH');
    riskScore += 40;
  }
  if (
    input.expectedReceivingAccount &&
    input.claimedReceivingAccount &&
    !input.expectedReceivingAccount
      .toLowerCase()
      .replace(/\s+/g, '')
      .includes(input.claimedReceivingAccount.toLowerCase().replace(/\s+/g, '')) &&
    !input.claimedReceivingAccount
      .toLowerCase()
      .replace(/\s+/g, '')
      .includes(input.expectedReceivingAccount.toLowerCase().replace(/\s+/g, ''))
  ) {
    flags.push('RECEIVING_ACCOUNT_MISMATCH');
    riskScore += 55;
  }

  // Layer 2b: Timestamp sanity check (future receipts or receipts older than 30 days)
  if (input.transactionTimestamp && !Number.isNaN(input.transactionTimestamp.getTime())) {
    const nowMs = Date.now();
    const tsMs = input.transactionTimestamp.getTime();
    if (tsMs > nowMs + 10 * 60 * 1000) {
      flags.push('FUTURE_TIMESTAMP');
      riskScore += 50;
    } else if (nowMs - tsMs > 30 * 24 * 60 * 60 * 1000) {
      flags.push('STALE_RECEIPT_OVER_30D');
      riskScore += 35;
    }
  }

  let isPartialPayment = false;
  if (input.outstandingOrderAmount !== null && input.outstandingOrderAmount !== undefined) {
    const out = new Decimal(input.outstandingOrderAmount);
    if (amt.gt(0) && amt.lt(out)) {
      isPartialPayment = true;
      // Legitimate partial payment — informational only, ZERO fraud penalty!
      flags.push('PARTIAL_PAYMENT_ALLOWED');
    } else if (amt.gt(out) && out.gt(0)) {
      flags.push('OVERPAYMENT_ADVANCE_CANDIDATE');
    }
  }

  // Layer 3: Image Risk Indicators
  for (const ind of input.imageRisk.riskIndicators) {
    flags.push(ind);
  }
  riskScore += input.imageRisk.riskScoreDelta;

  // Layer 4: Independent Payment Evidence
  const ev = input.evidenceMatch;
  if (ev?.kind === 'UNTRUSTED_OR_SPOOFED') {
    flags.push('SPOOFED_OR_UNTRUSTED_PAYMENT_EMAIL');
    riskScore += 60;
  } else if (ev?.kind === 'INSUFFICIENT_REMAINING') {
    flags.push('BANK_EVIDENCE_ALREADY_ALLOCATED');
    riskScore += 65;
  } else if (ev?.kind === 'AMOUNT_ONLY_CANDIDATE') {
    flags.push('AMOUNT_ONLY_BANK_CANDIDATE_REQUIRES_REVIEW');
  }

  const clampedScore = Math.min(100, riskScore);
  const hasHighRisk =
    flags.includes('EXACT_DUPLICATE_RECEIPT_SHA256') ||
    flags.includes('DUPLICATE_TRANSACTION_REFERENCE') ||
    flags.includes('RECEIVING_ACCOUNT_MISMATCH') ||
    flags.includes('SPOOFED_OR_UNTRUSTED_PAYMENT_EMAIL') ||
    flags.includes('BANK_EVIDENCE_ALREADY_ALLOCATED') ||
    clampedScore >= 45;

  if (hasHighRisk) {
    return {
      evidenceStatus: 'SUSPICIOUS',
      riskScore: clampedScore,
      riskFlags: flags,
      isPartialPayment,
      explanation: `Flagged for review (${flags.join(', ')}). ${input.imageRisk.explanation}`,
    };
  }

  if (ev?.kind === 'EXACT_REF_TRUSTED') {
    return {
      evidenceStatus: 'BANK_EMAIL_CORROBORATED',
      riskScore: clampedScore,
      riskFlags: flags,
      isPartialPayment,
      explanation:
        'Corroborated by a trusted bank/wallet credit email matching reference, currency, and available amount (still distinct from direct provider API verification).',
    };
  }

  return {
    evidenceStatus: 'CLAIMED_UNVERIFIED',
    riskScore: clampedScore,
    riskFlags: flags,
    isPartialPayment,
    explanation: isPartialPayment
      ? `Valid partial payment claim of ${roundMoney(amt)} ${input.currency}. Awaiting independent bank/wallet evidence or manual confirmation.`
      : ev?.kind === 'AMOUNT_ONLY_CANDIDATE'
        ? 'An amount-only bank alert candidate exists, but reference did not match — requires manual review before confirming.'
        : 'Payment proof recorded as claimed/unverified. Confirm via your bank app or wait for trusted bank alert corroboration.',
  };
}

// ============================================================================
// 2. Daily Cash Settlement (Shaam Ka Hisab) Deterministic Engine
// ============================================================================

export interface CashSettlementInputs {
  openingCash: string | number;
  counterCashSales: string | number;
  cashCollections: string | number;
  /** Total cash riders collected from customers on deliveries (informational; NOT added to drawer until handed over!). */
  riderCashCollected: string | number;
  /** Cash physically handed over by riders to the shop counter (prevents double-counting!). */
  riderCashHandedOver: string | number;
  cashExpenses: string | number;
  cashRefunds: string | number;
  cashWithdrawals: string | number;
  digitalPaymentsTotal: string | number;
  actualCashCounted: string | number;
}

export interface CashSettlementResult {
  expectedCashInDrawer: string;
  actualCashCounted: string;
  varianceAmount: string;
  varianceStatus: 'BALANCED' | 'SHORTAGE' | 'SURPLUS';
  riderCashPendingHandover: string;
  digitalPaymentsTotal: string;
}

export function calculateDailyCashSettlement(input: CashSettlementInputs): CashSettlementResult {
  const opening = new Decimal(input.openingCash);
  const counterSales = new Decimal(input.counterCashSales);
  const collections = new Decimal(input.cashCollections);
  const riderCollected = new Decimal(input.riderCashCollected);
  const riderHandover = new Decimal(input.riderCashHandedOver);
  const expenses = new Decimal(input.cashExpenses);
  const refunds = new Decimal(input.cashRefunds);
  const withdrawals = new Decimal(input.cashWithdrawals);
  const digital = new Decimal(input.digitalPaymentsTotal);
  const counted = new Decimal(input.actualCashCounted);

  // CRITICAL: Only riderCashHandedOver enters the drawer — NEVER add both riderCashCollected and counter cash!
  const expected = opening
    .plus(counterSales)
    .plus(collections)
    .plus(riderHandover)
    .minus(expenses)
    .minus(refunds)
    .minus(withdrawals);

  const variance = counted.minus(expected);
  const varianceStatus: 'BALANCED' | 'SHORTAGE' | 'SURPLUS' = variance.eq(0)
    ? 'BALANCED'
    : variance.lt(0)
      ? 'SHORTAGE'
      : 'SURPLUS';

  const riderPending = Decimal.max(0, riderCollected.minus(riderHandover));

  return {
    expectedCashInDrawer: roundMoney(expected),
    actualCashCounted: roundMoney(counted),
    varianceAmount: roundMoney(variance),
    varianceStatus,
    riderCashPendingHandover: roundMoney(riderPending),
    digitalPaymentsTotal: roundMoney(digital),
  };
}

// ============================================================================
// 3. Supplier Margin Guard Calculator
// ============================================================================

export function calculateGrossMargin(params: {
  costPrice: string | number;
  sellingPrice: string | number;
  minMarginPct?: string | number;
}) {
  const cost = new Decimal(params.costPrice);
  const sell = new Decimal(params.sellingPrice);
  const minPct = new Decimal(params.minMarginPct ?? 10);
  if (sell.lte(0)) {
    return {
      grossMarginAmount: roundMoney(sell.minus(cost)),
      grossMarginPct: '0.00',
      belowThreshold: true,
      suggestedSellingPrice: roundMoney(cost.times(new Decimal(1).plus(minPct.div(100)))),
    };
  }
  const marginAmt = sell.minus(cost);
  const marginPct = marginAmt.div(sell).times(100);
  const belowThreshold = marginPct.lt(minPct);
  // Target selling price so (sell - cost) / sell = minPct/100 => sell = cost / (1 - minPct/100)
  const denom = new Decimal(1).minus(minPct.div(100));
  const suggested = denom.gt(0) ? cost.div(denom) : cost.times(1.2);
  return {
    grossMarginAmount: roundMoney(marginAmt),
    grossMarginPct: marginPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    belowThreshold,
    suggestedSellingPrice: roundMoney(suggested),
  };
}

// ============================================================================
// 4. Predictive Reorder Radar & Smart Wasooli Timing (Deterministic)
// ============================================================================

export interface HistoricalOrderPoint {
  customerId: string;
  customerName: string;
  createdAt: Date;
  grandTotal: string;
  items: Array<{ name: string; quantity: string }>;
}

export interface ReorderOpportunity {
  customerId: string;
  customerName: string;
  orderCount: number;
  averageIntervalDays: number;
  daysSinceLastOrder: number;
  overdueByDays: number;
  usualItems: string[];
  suggestionNote: string;
}

export function computePredictiveReorderRadar(
  orders: HistoricalOrderPoint[],
  now = new Date(),
): ReorderOpportunity[] {
  const byCustomer = new Map<string, HistoricalOrderPoint[]>();
  for (const o of orders) {
    const arr = byCustomer.get(o.customerId) ?? [];
    arr.push(o);
    byCustomer.set(o.customerId, arr);
  }

  const results: ReorderOpportunity[] = [];
  for (const [customerId, list] of byCustomer.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const diffDays = (sorted[i]!.createdAt.getTime() - sorted[i - 1]!.createdAt.getTime()) / (86400 * 1000);
      if (diffDays > 0) gaps.push(diffDays);
    }
    if (gaps.length === 0) continue;
    const avgGap = Math.max(1, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length));
    const last = sorted[sorted.length - 1]!;
    const daysSince = Math.floor((now.getTime() - last.createdAt.getTime()) / (86400 * 1000));
    if (daysSince >= Math.max(1, avgGap - 1)) {
      const itemFreq = new Map<string, number>();
      for (const o of sorted) {
        for (const it of o.items) {
          itemFreq.set(it.name, (itemFreq.get(it.name) ?? 0) + 1);
        }
      }
      const usualItems = [...itemFreq.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([n]) => n);
      results.push({
        customerId,
        customerName: last.customerName,
        orderCount: sorted.length,
        averageIntervalDays: avgGap,
        daysSinceLastOrder: daysSince,
        overdueByDays: Math.max(0, daysSince - avgGap),
        usualItems,
        suggestionNote: `Based on ${sorted.length} past orders (~every ${avgGap}d), last order was ${daysSince}d ago. Suggestion only — confirm before contacting.`,
      });
    }
  }
  return results.sort((a, b) => b.overdueByDays - a.overdueByDays);
}

export interface PaymentTimingCandidate {
  customerId: string;
  customerName: string;
  outstandingBalance: string;
  wasooliOptOut: boolean;
  historicalPaymentsCount: number;
  typicalDayOfMonth: number | null;
  confidenceLabel: 'EVIDENCE_BASED' | 'INSUFFICIENT_HISTORY';
  recommendation: string;
}

export function computeSmartWasooliTiming(params: {
  customerId: string;
  customerName: string;
  outstandingBalance: string;
  wasooliOptOut: boolean;
  paymentDates: Date[];
}): PaymentTimingCandidate {
  if (params.wasooliOptOut) {
    return {
      customerId: params.customerId,
      customerName: params.customerName,
      outstandingBalance: roundMoney(params.outstandingBalance),
      wasooliOptOut: true,
      historicalPaymentsCount: params.paymentDates.length,
      typicalDayOfMonth: null,
      confidenceLabel: 'INSUFFICIENT_HISTORY',
      recommendation: 'Customer opted out of Wasooli reminders — do not send automated follow-ups.',
    };
  }
  if (params.paymentDates.length < 3) {
    return {
      customerId: params.customerId,
      customerName: params.customerName,
      outstandingBalance: roundMoney(params.outstandingBalance),
      wasooliOptOut: false,
      historicalPaymentsCount: params.paymentDates.length,
      typicalDayOfMonth: null,
      confidenceLabel: 'INSUFFICIENT_HISTORY',
      recommendation: `Only ${params.paymentDates.length} past payment(s) recorded — send polite manual reminder during business hours (no inferred salary date).`,
    };
  }
  const days = params.paymentDates.map((d) => d.getUTCDate()).sort((a, b) => a - b);
  const medianDay = days[Math.floor(days.length / 2)]!;
  return {
    customerId: params.customerId,
    customerName: params.customerName,
    outstandingBalance: roundMoney(params.outstandingBalance),
    wasooliOptOut: false,
    historicalPaymentsCount: params.paymentDates.length,
    typicalDayOfMonth: medianDay,
    confidenceLabel: 'EVIDENCE_BASED',
    recommendation: `Historical payments (${params.paymentDates.length} records) cluster around day ${medianDay} of the month. Suggest drafting a polite reminder around day ${medianDay} (subject to quiet hours & approval).`,
  };
}

// ============================================================================
// 5. Product Alias Disambiguation & Cross-Language Numeric Preservation
// ============================================================================

export function normalizeAliasKey(alias: string): string {
  return alias
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface AliasMatchResult {
  status: 'MATCHED' | 'AMBIGUOUS' | 'UNMATCHED';
  matches: Array<{ rateListItemId: string; name: string; brand?: string | null; unit: string; unitPrice: string }>;
}

export function resolveProductByAlias(
  query: string,
  catalog: Array<{
    id: string;
    name: string;
    brand?: string | null;
    unit: string;
    unitPrice: string;
    aliases: string[];
    approvedAliases?: string[];
  }>,
): AliasMatchResult {
  const q = normalizeAliasKey(query);
  if (!q) return { status: 'UNMATCHED', matches: [] };
  const exact: typeof catalog = [];
  const partial: typeof catalog = [];

  for (const item of catalog) {
    const keys = [item.name, ...(item.aliases ?? []), ...(item.approvedAliases ?? [])]
      .map(normalizeAliasKey)
      .filter(Boolean);
    if (keys.includes(q)) {
      exact.push(item);
    } else if (keys.some((k) => k.includes(q) || q.includes(k))) {
      partial.push(item);
    }
  }

  const chosen = exact.length > 0 ? exact : partial;
  if (chosen.length === 0) return { status: 'UNMATCHED', matches: [] };
  const mapped = chosen.map((c) => ({
    rateListItemId: c.id,
    name: c.name,
    brand: c.brand,
    unit: c.unit,
    unitPrice: c.unitPrice,
  }));
  return { status: mapped.length === 1 ? 'MATCHED' : 'AMBIGUOUS', matches: mapped };
}

export function extractNormalizedNumbers(text: string): string[] {
  const matches = text.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? [];
  return matches.map((m) => m.replace(/,/g, ''));
}

export function verifyNumericPreservation(sourceText: string, translatedText: string): {
  preserved: boolean;
  sourceNumbers: string[];
  missingNumbers: string[];
} {
  const sourceNumbers = extractNormalizedNumbers(sourceText);
  const targetSet = new Set(extractNormalizedNumbers(translatedText));
  const missingNumbers = sourceNumbers.filter((n) => !targetSet.has(n));
  return {
    preserved: missingNumbers.length === 0,
    sourceNumbers,
    missingNumbers,
  };
}

// ============================================================================
// 6. Zero-Dependency Multi-Page Paginated PDF 1.4 Generator (Quotations & Invoices)
//    - Uses Courier monospace for aligned tabular columns
//    - Word-wraps long lines cleanly at 82 chars (zero horizontal clipping!)
//    - Paginates across multiple pages with Page X of Y footers (NEVER truncates totals!)
//    - Transliterates common Urdu/Arabic characters to readable Latin instead of blank spaces
// ============================================================================

const ARABIC_URDU_LATIN_MAP: Record<string, string> = {
  ا: 'a', آ: 'aa', ب: 'b', پ: 'p', ت: 't', ٹ: 't', ث: 's', ج: 'j', چ: 'ch', ح: 'h', خ: 'kh',
  د: 'd', ڈ: 'd', ذ: 'z', ر: 'r', ڑ: 'r', ز: 'z', ژ: 'zh', س: 's', ش: 'sh', ص: 's', ض: 'z',
  ط: 't', ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ک: 'k', ك: 'k', گ: 'g', ل: 'l', م: 'm',
  ن: 'n', ں: 'n', و: 'o', ہ: 'h', ه: 'h', ة: 'h', ی: 'y', ي: 'y', ے: 'e', ء: "'",
};

function sanitizePdfLine(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (ch === '—' || ch === '–') {
      out += '-';
    } else if (ch === '·' || ch === '•') {
      out += '|';
    } else if (ARABIC_URDU_LATIN_MAP[ch]) {
      out += ARABIC_URDU_LATIN_MAP[ch];
    } else if (code >= 0x0660 && code <= 0x0669) {
      out += String(code - 0x0660);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - 0x06f0);
    } else {
      out += ' ';
    }
  }
  return out.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLine(raw: string, maxCols = 80): string[] {
  const trimmed = raw.trimEnd();
  if (trimmed.length <= maxCols) return [trimmed];
  const result: string[] = [];
  let rest = trimmed;
  while (rest.length > maxCols) {
    let cut = rest.lastIndexOf(' ', maxCols);
    if (cut < Math.floor(maxCols * 0.4)) cut = maxCols;
    result.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) result.push(rest);
  return result;
}

export function buildMinimalPdfBuffer(title: string, lines: string[]): Buffer {
  const wrapped: string[] = [];
  for (const l of [title, '='.repeat(Math.min(78, Math.max(24, title.length))), ...lines]) {
    wrapped.push(...wrapLine(l, 80));
  }

  const linesPerPage = 44;
  const pages: string[][] = [];
  for (let i = 0; i < wrapped.length; i += linesPerPage) {
    pages.push(wrapped.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([title]);

  // Object layout:
  // 1 = Catalog, 2 = Pages, 3 = Font (/F1 Courier)
  // For each page idx p: pageObjId = 4 + p*2, contentObjId = 5 + p*2
  const pageObjIds = pages.map((_, idx) => 4 + idx * 2);
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
  ];

  pages.forEach((pageLines, pageIdx) => {
    const pageObjId = 4 + pageIdx * 2;
    const contentObjId = 5 + pageIdx * 2;
    const footer = `--- Page ${pageIdx + 1} of ${pages.length} | Generated by TAZKO AI ---`;
    const allLines = [...pageLines, '', footer];
    const textOps = [
      'BT',
      '/F1 10 Tf',
      '38 760 Td',
      '15 TL',
      ...allLines.map((line, idx) => `${idx === 0 ? '' : 'T* '}(${sanitizePdfLine(line)}) Tj`),
      'ET',
    ].join('\n');

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObjId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(textOps, 'utf8')} >>\nstream\n${textOps}\nendstream\nendobj\n`,
    );
  });

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}
