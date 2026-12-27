export function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function currentSofiaYearMonth(now = new Date()): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Sofia',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? now.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? (now.getUTCMonth() + 1));
  return { year, month };
}

export function utcVatPeriodBounds(year: number, month: number): { start: string; end: string } {
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

/** Краен срок за подаване и внасяне на ДДС по ЗДДС: 14-о число на следващия месец. */
export function vatFilingDeadline(year: number, month: number): string {
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-14`;
}

export function splitVatBalance(salesVat: number, purchasesVat: number) {
  const netVat = round2(salesVat - purchasesVat);
  return {
    netVat,
    vatPayable: netVat > 0 ? netVat : 0,
    vatRefundable: netVat < 0 ? round2(Math.abs(netVat)) : 0,
  };
}
