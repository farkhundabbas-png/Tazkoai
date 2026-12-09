import {
  calculateDeliveryPaymentSplit,
  calculateOrderTotals,
  evaluateCreditStatus,
  formatOrdersCsv,
  matchOrderTextToRateList,
  type RateListCandidate,
} from '@tazko/commerce';
import { describe, expect, it } from 'vitest';

const SAMPLE_RATE_LIST: RateListCandidate[] = [
  { id: 'r1', name: 'Chakki Aata', unit: 'kg', unitPrice: '140.00', aliases: ['aata', 'flour', 'آٹا'], active: true },
  { id: 'r2', name: 'Basmati Chawal', unit: 'kg', unitPrice: '340.00', aliases: ['chawal', 'rice'], active: true },
  { id: 'r3', name: 'Cooking Oil', unit: 'litre', unitPrice: '560.00', aliases: ['oil', 'tel'], active: true },
  { id: 'r4', name: 'Inactive Item', unit: 'kg', unitPrice: '100.00', aliases: ['olditem'], active: false },
];

describe('@tazko/commerce', () => {
  it('matches multilingual Roman Urdu voice order deterministically against rate list and flags unknown items', () => {
    const result = matchOrderTextToRateList(
      'Do kilo aata, ek kilo chawal aur teen litre oil, 2 pack unknownbiscuit bhej dein',
      SAMPLE_RATE_LIST,
    );

    expect(result.matchedItems).toHaveLength(3);
    expect(result.matchedItems[0]).toMatchObject({ name: 'Chakki Aata', quantity: '2', lineTotal: '280.00' });
    expect(result.matchedItems[1]).toMatchObject({ name: 'Basmati Chawal', quantity: '1', lineTotal: '340.00' });
    expect(result.matchedItems[2]).toMatchObject({ name: 'Cooking Oil', quantity: '3', lineTotal: '1680.00' });
    expect(result.subtotal).toBe('2300.00');
    expect(result.unmatchedSegments).toEqual(['2 pack unknownbiscuit']);
  });

  it('uses exact decimal arithmetic with zero floating-point drift', () => {
    const totals = calculateOrderTotals({
      items: [
        { quantity: '0.1', unitPrice: '0.2' },
        { quantity: '3', unitPrice: '33.33' },
      ],
      discount: '0.01',
      deliveryFee: '50',
    });
    expect(totals.subtotal).toBe('100.01');
    expect(totals.grandTotal).toBe('150.00');
  });

  it('computes exact partial cash + udhaar delivery split and rejects invalid overpayment', () => {
    const split = calculateDeliveryPaymentSplit({
      grandTotal: '2300.00',
      paymentMode: 'PARTIAL_CASH_UDHAAR',
      cashCollected: '1000.00',
    });
    expect(split).toEqual({
      cashCollected: '1000.00',
      digitalCollected: '0.00',
      udhaarAdded: '1300.00',
      paymentStatus: 'PARTIAL',
    });

    expect(() =>
      calculateDeliveryPaymentSplit({
        grandTotal: '500.00',
        paymentMode: 'PARTIAL_CASH_UDHAAR',
        cashCollected: '600.00',
      }),
    ).toThrow();
  });

  it('evaluates credit status and exports clean CSV', () => {
    expect(evaluateCreditStatus({ balance: '0', creditLimit: '5000' })).toBe('CLEAR');
    expect(evaluateCreditStatus({ balance: '6000', creditLimit: '5000' })).toBe('OVER_LIMIT');
    expect(evaluateCreditStatus({ balance: '2000', creditLimit: '5000', daysOverdue: 20 })).toBe('OVERDUE');

    const csv = formatOrdersCsv([
      {
        orderNumber: 'TZ-1001',
        customerName: 'Zainab Ali',
        channel: 'WHATSAPP',
        itemsSummary: '2 kg Aata',
        grandTotal: '280.00',
        paymentStatus: 'PARTIAL',
        deliveryStatus: 'DELIVERED',
        createdAt: '2026-12-09T12:00:00Z',
      },
    ]);
    expect(csv).toContain('"TZ-1001"');
    expect(csv).toContain('"280.00"');
  });
});
