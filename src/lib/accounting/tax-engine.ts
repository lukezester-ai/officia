import { db } from '@/lib/db/db';
import { taxDeclarations } from '@/lib/db/schema/tax_declarations';
import { vatJournals } from '@/lib/db/schema/vat_journals';
import { ReportEngine } from './report-engine';
import { eq, and, sql } from 'drizzle-orm';

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export class TaxEngine {

  // ДДС декларация (по година и месец)
  static async generateDDSDeclaration(tenantId: string, year: number, month: number) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const periodStartStr = formatYmd(year, month, 1);
    const periodEndStr = formatYmd(year, month, lastDay);

    const sales = await this.getVATTotals(tenantId, 'sales', year, month);
    const purchases = await this.getVATTotals(tenantId, 'purchases', year, month);

    const payableVAT = sales.vat - purchases.vat;

    const report = {
      periodStart: periodStartStr,
      periodEnd: periodEndStr,
      salesNet: sales.net,
      salesVAT: sales.vat,
      purchasesNet: purchases.net,
      purchasesVAT: purchases.vat,
      payableVAT,
      rate: 20, // 20% стандартна ставка
    };

    // Запис в базата
    const result = await db.insert(taxDeclarations).values({
      tenantId,
      type: 'dds',
      periodStart: report.periodStart,
      periodEnd: report.periodEnd,
      totalAmount: payableVAT.toFixed(2),
      data: report,
      status: 'draft',
    }).returning();

    return result[0];
  }

  // Данък печалба (Corporate Tax)
  static async generateProfitTax(tenantId: string, year: number) {
    const periodStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const periodEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    // Извличане на PnL от съществуващия ReportEngine
    const pnl = await ReportEngine.generatePnL(tenantId, periodStart, periodEnd);
    const accountingProfit = pnl.netProfit;

    const report = {
      year,
      accountingProfit,
      taxableProfit: accountingProfit,
      taxRate: 10,
      taxAmount: accountingProfit > 0 ? Number((accountingProfit * 0.10).toFixed(2)) : 0,
    };

    const result = await db.insert(taxDeclarations).values({
      tenantId,
      type: 'profit_tax',
      periodStart: formatYmd(year, 1, 1),
      periodEnd: formatYmd(year, 12, 31),
      totalAmount: report.taxAmount.toFixed(2),
      data: report,
      status: 'draft',
    }).returning();

    return result[0];
  }

  // Помощен метод за сумиране на данъчна основа и ДДС от vatJournals
  private static async getVATTotals(
    tenantId: string,
    type: 'sales' | 'purchases',
    year: number,
    month: number,
  ): Promise<{ net: number; vat: number }> {
    const result = await db.select({
      totalNet: sql<number>`COALESCE(SUM(${vatJournals.netAmount}), 0)`,
      totalVAT: sql<number>`COALESCE(SUM(${vatJournals.vatAmount}), 0)`,
    })
      .from(vatJournals)
      .where(and(
        eq(vatJournals.tenantId, tenantId),
        eq(vatJournals.type, type),
        eq(vatJournals.periodYear, year),
        eq(vatJournals.periodMonth, month),
      ));

    return {
      net: Number(result[0]?.totalNet || 0),
      vat: Number(result[0]?.totalVAT || 0),
    };
  }

  // ==================== XML ЕКСПОРТ ЗА НАП ====================
  static async generateDDSXml(declarationId: string, tenantId: string) {
    const declarations = await db
      .select()
      .from(taxDeclarations)
      .where(and(eq(taxDeclarations.id, declarationId), eq(taxDeclarations.tenantId, tenantId)));
    const declaration = declarations[0];

    if (!declaration) throw new Error('Декларацията не е намерена');

    // Взимаме данните за фирмата (tenant)
    const { tenants } = await import('@/lib/db/schema/tenants');
    const tenantRecords = await db.select().from(tenants).where(eq(tenants.id, tenantId));
    const company = tenantRecords[0] || { bulstat: '', name: 'Неизвестна фирма', address: '' };

    return this.buildDDSXmlForNAP(declaration.data, company);
  }

  private static buildDDSXmlForNAP(data: any, company: any): string {
    const salesVAT = Number(data?.salesVAT) || 0;
    const purchasesVAT = Number(data?.purchasesVAT) || 0;
    const salesNet = data?.salesNet !== undefined ? Number(data.salesNet) || 0 : salesVAT / 0.2;
    const purchasesNet = data?.purchasesNet !== undefined ? Number(data.purchasesNet) || 0 : purchasesVAT / 0.2;
    const payableVAT = Number(data?.payableVAT) || 0;

    return `<?xml version="1.0" encoding="UTF-8"?>
<Декларация xmlns="http://nap.bg">
  <Идентификация>
    <ЕИК>${escapeXml(company.bulstat || '')}</ЕИК>
    <Име>${escapeXml(company.name || '')}</Име>
    <Адрес>${escapeXml(company.address || '')}</Адрес>
  </Идентификация>

  <Период>
    <Начало>${escapeXml(data?.periodStart || '')}</Начало>
    <Край>${escapeXml(data?.periodEnd || '')}</Край>
  </Период>

  <Данни>
    <Продажби>
      <Общо>${salesVAT.toFixed(2)}</Общо>
      <Облагаеми>${salesNet.toFixed(2)}</Облагаеми>
    </Продажби>

    <Покупки>
      <Общо>${purchasesVAT.toFixed(2)}</Общо>
      <Облагаеми>${purchasesNet.toFixed(2)}</Облагаеми>
    </Покупки>

    <Резултат>
      <ДДСЗаПлащане>${(payableVAT > 0 ? payableVAT : 0).toFixed(2)}</ДДСЗаПлащане>
      <ДДСЗаВъзстановяване>${(payableVAT < 0 ? Math.abs(payableVAT) : 0).toFixed(2)}</ДДСЗаВъзстановяване>
    </Резултат>
  </Данни>

  <Подпис>
    <Дата>${new Date().toISOString().slice(0, 10)}</Дата>
    <Име>Управител</Име>
  </Подпис>
</Декларация>`;
  }

  // ==================== ВАЛИДАЦИЯ НА XML ====================
  static async validateDDSXml(xmlContent: string): Promise<{ valid: boolean; errors: string[] }> {
    const errors: string[] = [];

    try {
      // Парсваме с xml2js вместо с тежки native библиотеки (libxmljs2), за да не счупим билда в Render
      const { parseStringPromise } = await import('xml2js');
      const parsed = await parseStringPromise(xmlContent);
      const dds = parsed.Декларация;

      if (!dds) {
        return { valid: false, errors: ['Липсва коренният елемент <Декларация>'] };
      }

      if (!dds.Идентификация?.[0]?.ЕИК?.[0]) {
        errors.push('Липсва ЕИК на фирмата.');
      }

      const payableVAT = parseFloat(dds.Данни?.[0]?.Резултат?.[0]?.ДДСЗаПлащане?.[0] || '0');
      if (payableVAT < 0) {
        errors.push('Отрицателна стойност за ДДС за плащане.');
      }

      const salesVAT = parseFloat(dds.Данни?.[0]?.Продажби?.[0]?.Общо?.[0] || '0');
      if (isNaN(salesVAT)) {
        errors.push('Грешен формат на ДДС Продажби.');
      }

      return { valid: errors.length === 0, errors };
    } catch (err: any) {
      return { valid: false, errors: [`Грешка при парсване на XML: ${err.message}`] };
    }
  }
}
