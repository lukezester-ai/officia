import {
  daysBetweenYmd,
  splitVatBalance,
  toIsoYmd,
  utcVatPeriodBounds,
  vatFilingDeadline,
} from './read-only-helpers';

describe('read-only AI tool helpers', () => {
  it('computes UTC month bounds accurately including leap years', () => {
    expect(utcVatPeriodBounds(2024, 2)).toEqual({ start: '2024-02-01', end: '2024-02-29' });
    expect(utcVatPeriodBounds(2026, 2)).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(utcVatPeriodBounds(2026, 12)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
  });

  it('computes Bulgarian ZDDS filing deadline as the 14th of the following month', () => {
    expect(vatFilingDeadline(2026, 5)).toBe('2026-06-14');
    expect(vatFilingDeadline(2026, 12)).toBe('2027-01-14');
  });

  it('splits positive VAT into payable and negative VAT into refundable', () => {
    expect(splitVatBalance(1200.555, 200.111)).toEqual({
      netVat: 1000.44,
      vatPayable: 1000.44,
      vatRefundable: 0,
    });
    expect(splitVatBalance(100, 350.25)).toEqual({
      netVat: -250.25,
      vatPayable: 0,
      vatRefundable: 250.25,
    });
    expect(splitVatBalance(200, 200)).toEqual({
      netVat: 0,
      vatPayable: 0,
      vatRefundable: 0,
    });
  });

  it('formats dates and computes contract expiry day deltas cleanly', () => {
    expect(toIsoYmd(new Date('2026-12-27T18:00:00Z'))).toBe('2026-12-27');
    expect(toIsoYmd('2027-01-15T00:00:00.000Z')).toBe('2027-01-15');
    expect(toIsoYmd(null)).toBeNull();
    expect(daysBetweenYmd('2026-12-27', '2027-01-06')).toBe(10);
    expect(daysBetweenYmd('2026-12-27', '2026-12-20')).toBe(-7);
  });
});
