import { Decimal } from 'decimal.js';
import { formatCurrency, roundMoney } from '@tazko/shared';

export interface RateListCandidate {
  id: string;
  name: string;
  unit: string;
  unitPrice: string; // Decimal string e.g. "140.00"
  aliases: string[];
  active: boolean;
}

export interface MatchedOrderItem {
  rateListItemId: string;
  name: string;
  unit: string;
  quantity: string; // Decimal string
  unitPrice: string;
  lineTotal: string;
  matchedAlias: string;
}

export interface OrderParseResult {
  matchedItems: MatchedOrderItem[];
  unmatchedSegments: string[];
  subtotal: string;
}

// Roman Urdu / English / Urdu word-to-number map for voice note transcripts
const WORD_NUMBERS: Record<string, number> = {
  aik: 1,
  ek: 1,
  one: 1,
  ایک: 1,
  do: 2,
  two: 2,
  دو: 2,
  teen: 3,
  three: 3,
  تین: 3,
  chaar: 4,
  char: 4,
  four: 4,
  چار: 4,
  paanch: 5,
  panch: 5,
  five: 5,
  پانچ: 5,
  chay: 6,
  che: 6,
  six: 6,
  saat: 7,
  seven: 7,
  aath: 8,
  eight: 8,
  nau: 9,
  nine: 9,
  das: 10,
  ten: 10,
  aadha: 0.5,
  adha: 0.5,
  half: 0.5,
  آدھا: 0.5,
  pao: 0.25,
  dedh: 1.5,
  dhai: 2.5,
};

function normalizeOrderText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(aur|and|bhej dein|bhej do|chahiye|chahye|de dein|de do|please|plz|bhai|salam)\b/gi, ',')
    .replace(/[;+\n]/g, ',');
}

function parseLeadingQuantity(segment: string): { qty: Decimal; rest: string } {
  const trimmed = segment.trim();
  const numMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(?:kilo|kg|kgs|litre|liter|ltr|l|pcs|pc|pack|packs|packet|dozen|bottle|box|g|gm)?\b\s*(.*)$/i);
  if (numMatch && numMatch[1]) {
    return { qty: new Decimal(numMatch[1]), rest: (numMatch[2] ?? '').trim() };
  }

  const tokens = trimmed.split(/\s+/);
  const first = tokens[0]?.toLowerCase() ?? '';
  if (first && WORD_NUMBERS[first] !== undefined) {
    const remaining = tokens.slice(1).join(' ').replace(/^(?:kilo|kg|kgs|litre|liter|ltr|pcs|pack|dozen|bottle)\b\s*/i, '');
    return { qty: new Decimal(WORD_NUMBERS[first]!), rest: remaining.trim() };
  }

  return { qty: new Decimal(1), rest: trimmed };
}

/**
 * Deterministic Voice/Text-to-Order matcher against actual workspace rate list.
 * NEVER invents products or prices; flags unmatched segments for shopkeeper confirmation.
 */
export function matchOrderTextToRateList(
  orderText: string,
  rateList: RateListCandidate[],
): OrderParseResult {
  const activeItems = rateList.filter((r) => r.active);
  const segments = normalizeOrderText(orderText)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const matchedItems: MatchedOrderItem[] = [];
  const unmatchedSegments: string[] = [];

  for (const segment of segments) {
    const { qty, rest } = parseLeadingQuantity(segment);
    const searchTarget = (rest || segment).toLowerCase();

    let bestMatch: { item: RateListCandidate; alias: string } | null = null;
    for (const item of activeItems) {
      const candidates = [item.name, ...item.aliases]
        .map((a) => a.trim().toLowerCase())
        .filter((a) => a.length > 0)
        .sort((a, b) => b.length - a.length);

      for (const alias of candidates) {
        if (searchTarget.includes(alias)) {
          if (!bestMatch || alias.length > bestMatch.alias.length) {
            bestMatch = { item, alias };
          }
          break;
        }
      }
    }

    if (bestMatch) {
      const unitPrice = new Decimal(bestMatch.item.unitPrice);
      const lineTotal = qty.times(unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      matchedItems.push({
        rateListItemId: bestMatch.item.id,
        name: bestMatch.item.name,
        unit: bestMatch.item.unit,
        quantity: qty.toString(),
        unitPrice: roundMoney(unitPrice),
        lineTotal: roundMoney(lineTotal),
        matchedAlias: bestMatch.alias,
      });
    } else if (segment.length >= 2) {
      unmatchedSegments.push(segment);
    }
  }

  const subtotal = matchedItems.reduce((acc, item) => acc.plus(new Decimal(item.lineTotal)), new Decimal(0));

  return {
    matchedItems,
    unmatchedSegments,
    subtotal: roundMoney(subtotal),
  };
}

// ============================================================================
// Deterministic Bill Calculation & Delivery Split Validation
// ============================================================================

export interface BillLineInput {
  quantity: string | number;
  unitPrice: string | number;
}

export interface BillTotals {
  subtotal: string;
  discount: string;
  tax: string;
  deliveryFee: string;
  grandTotal: string;
}

export function calculateOrderTotals(params: {
  items: BillLineInput[];
  discount?: string | number;
  tax?: string | number;
  deliveryFee?: string | number;
}): BillTotals {
  let subtotal = new Decimal(0);
  for (const item of params.items) {
    const q = new Decimal(item.quantity);
    const p = new Decimal(item.unitPrice);
    if (q.lte(0) || p.lt(0)) {
      throw new Error('Order line item quantity must be > 0 and unitPrice >= 0');
    }
    subtotal = subtotal.plus(q.times(p).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
  }

  const discount = new Decimal(params.discount ?? 0);
  const tax = new Decimal(params.tax ?? 0);
  const deliveryFee = new Decimal(params.deliveryFee ?? 0);
  if (discount.lt(0) || tax.lt(0) || deliveryFee.lt(0)) {
    throw new Error('Discount, tax, and deliveryFee must be non-negative');
  }

  const grandTotal = Decimal.max(0, subtotal.minus(discount).plus(tax).plus(deliveryFee));
  return {
    subtotal: roundMoney(subtotal),
    discount: roundMoney(discount),
    tax: roundMoney(tax),
    deliveryFee: roundMoney(deliveryFee),
    grandTotal: roundMoney(grandTotal),
  };
}

export type DeliveryPaymentMode = 'FULL_CASH' | 'PARTIAL_CASH_UDHAAR' | 'FULL_UDHAAR' | 'DIGITAL_TRANSFER';

export interface DeliverySplitResult {
  cashCollected: string;
  digitalCollected: string;
  udhaarAdded: string;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UDHAAR';
}

export function calculateDeliveryPaymentSplit(params: {
  grandTotal: string | number;
  paymentMode: DeliveryPaymentMode;
  cashCollected?: string | number;
}): DeliverySplitResult {
  const total = new Decimal(params.grandTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (total.lt(0)) throw new Error('Grand total cannot be negative');

  if (params.paymentMode === 'FULL_CASH') {
    return {
      cashCollected: roundMoney(total),
      digitalCollected: '0.00',
      udhaarAdded: '0.00',
      paymentStatus: 'PAID',
    };
  }
  if (params.paymentMode === 'DIGITAL_TRANSFER') {
    return {
      cashCollected: '0.00',
      digitalCollected: roundMoney(total),
      udhaarAdded: '0.00',
      paymentStatus: 'PAID',
    };
  }
  if (params.paymentMode === 'FULL_UDHAAR') {
    return {
      cashCollected: '0.00',
      digitalCollected: '0.00',
      udhaarAdded: roundMoney(total),
      paymentStatus: 'UDHAAR',
    };
  }

  // PARTIAL_CASH_UDHAAR
  const cash = new Decimal(params.cashCollected ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (cash.lt(0) || cash.gt(total)) {
    throw new Error('Partial cash collected must be between 0 and grandTotal');
  }
  const udhaar = total.minus(cash);
  return {
    cashCollected: roundMoney(cash),
    digitalCollected: '0.00',
    udhaarAdded: roundMoney(udhaar),
    paymentStatus: udhaar.eq(0) ? 'PAID' : cash.eq(0) ? 'UDHAAR' : 'PARTIAL',
  };
}

export function evaluateCreditStatus(params: {
  balance: string | number;
  creditLimit: string | number;
  daysOverdue?: number;
}): 'CLEAR' | 'REGULAR' | 'OVERDUE' | 'OVER_LIMIT' {
  const bal = new Decimal(params.balance);
  const limit = new Decimal(params.creditLimit);
  if (bal.lte(0)) return 'CLEAR';
  if (limit.gt(0) && bal.gt(limit)) return 'OVER_LIMIT';
  if ((params.daysOverdue ?? 0) >= 15) return 'OVERDUE';
  return 'REGULAR';
}

export function formatOrdersCsv(
  rows: Array<{
    orderNumber: string;
    customerName: string;
    channel: string;
    itemsSummary: string;
    grandTotal: string;
    paymentStatus: string;
    deliveryStatus: string;
    createdAt: string;
  }>,
): string {
  const escape = (val: string) => `"${String(val).replace(/"/g, '""')}"`;
  const header = ['Order #', 'Customer', 'Channel', 'Items', 'Grand Total', 'Payment Status', 'Delivery Status', 'Created At'];
  const lines = [
    header.map(escape).join(','),
    ...rows.map((r) =>
      [
        r.orderNumber,
        r.customerName,
        r.channel,
        r.itemsSummary,
        r.grandTotal,
        r.paymentStatus,
        r.deliveryStatus,
        r.createdAt,
      ]
        .map(escape)
        .join(','),
    ),
  ];
  return lines.join('\n');
}

export function formatWhatsAppReceiptText(params: {
  shopName: string;
  orderNumber: string;
  customerName: string;
  items: Array<{ name: string; quantity: string; unit: string; lineTotal: string }>;
  grandTotal: string;
  cashCollected: string;
  udhaarAdded: string;
  newKhataBalance: string;
  currency?: string;
  includeWatermark?: boolean;
}): string {
  const cur = params.currency ?? 'PKR';
  const lines = [
    `🧾 *${params.shopName} — Digital Bill*`,
    `Order: ${params.orderNumber} | Customer: ${params.customerName}`,
    '────────────────────',
    ...params.items.map((i) => `• ${i.name} (${i.quantity} ${i.unit}) — ${formatCurrency(i.lineTotal, cur)}`),
    '────────────────────',
    `*Grand Total:* ${formatCurrency(params.grandTotal, cur)}`,
    `Cash Received: ${formatCurrency(params.cashCollected, cur)}`,
    `Added to Udhaar: ${formatCurrency(params.udhaarAdded, cur)}`,
    `Current Khata Balance: ${formatCurrency(params.newKhataBalance, cur)}`,
  ];
  if (params.includeWatermark) {
    lines.push('', '_Powered by Tazko_');
  }
  return lines.join('\n');
}

export * from './nextgen.js';
