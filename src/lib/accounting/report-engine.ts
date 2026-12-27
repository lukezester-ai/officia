import { db } from '@/lib/db/db';
import { journalLines, journalHeaders } from '@/lib/db/schema/journal_entries';
import { accountPlan } from '@/lib/db/schema/account_plan';
import { eq, and, gte, lte, sql } from 'drizzle-orm';

const CREDIT_NORMAL_TYPES = new Set(['revenue', 'liability', 'equity']);

function signedBalanceExpr() {
  return sql<number>`SUM(
    CASE
      WHEN ${accountPlan.type} IN ('revenue', 'liability', 'equity') THEN
        CASE WHEN ${journalLines.entryType}::text = 'credit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END
      ELSE
        CASE WHEN ${journalLines.entryType}::text = 'debit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END
    END
  )`;
}

export class ReportEngine {

  // ==================== БАЛАНС ====================
  static async generateBalanceSheet(tenantId: string, asOf: Date) {
    const balances = await this.calculateAccountBalances(tenantId, asOf);

    const assets = balances.filter((a: any) => a.type === 'asset');
    const liabilities = balances.filter((a: any) => a.type === 'liability');
    const equity = balances.filter((a: any) => a.type === 'equity');

    // Include unclosed current-period net result (Revenue - Expenses) in Equity so Assets = Liabilities + Equity
    const totalRevenue = this.sumBalances(balances.filter((a: any) => a.type === 'revenue'));
    const totalExpenses = this.sumBalances(balances.filter((a: any) => a.type === 'expense'));
    const currentResult = Number((totalRevenue - totalExpenses).toFixed(2));
    const equityWithResult = Math.abs(currentResult) > 0.004
      ? [
          ...equity,
          {
            accountId: 'current-period-result',
            accountCode: '123',
            accountName: 'Текущ финансов резултат',
            type: 'equity',
            balance: currentResult,
          },
        ]
      : equity;

    const totalAssets = this.sumBalances(assets);
    const totalLiabilities = this.sumBalances(liabilities);
    const totalEquity = this.sumBalances(equityWithResult);

    return {
      asOf,
      assets: this.groupAccountsByCategory(assets),
      liabilities: this.groupAccountsByCategory(liabilities),
      equity: this.groupAccountsByCategory(equityWithResult),
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalLiabilitiesAndEquity: Number((totalLiabilities + totalEquity).toFixed(2)),
    };
  }

  // ==================== P&L (Приходи и Разходи) ====================
  static async generatePnL(tenantId: string, startDate: Date, endDate: Date) {
    const revenue = await this.sumByAccountType(tenantId, 'revenue', startDate, endDate);
    const expenses = await this.sumByAccountType(tenantId, 'expense', startDate, endDate);
    const profit = Number((revenue - expenses).toFixed(2));

    return {
      period: { start: startDate, end: endDate },
      revenue: {
        total: revenue,
        breakdown: await this.getBreakdown(tenantId, 'revenue', startDate, endDate),
      },
      expenses: {
        total: expenses,
        breakdown: await this.getBreakdown(tenantId, 'expense', startDate, endDate),
      },
      grossProfit: profit,
      netProfit: profit,
    };
  }

  // ==================== Cash Flow ====================
  static async generateCashFlow(tenantId: string, startDate: Date, endDate: Date) {
    const operating = await this.calculateOperatingCashFlow(tenantId, startDate, endDate);
    const investing = await this.calculateInvestingCashFlow(tenantId, startDate, endDate);
    const financing = await this.calculateFinancingCashFlow(tenantId, startDate, endDate);

    return {
      period: { start: startDate, end: endDate },
      operating,
      investing,
      financing,
      netCashFlow: operating + investing + financing,
    };
  }

  // ==================== Помощни методи ====================

  private static async calculateAccountBalances(tenantId: string, asOf: Date) {
    return await db
      .select({
        accountId: journalLines.accountId,
        accountCode: accountPlan.accountNumber,
        accountName: accountPlan.name,
        type: accountPlan.type,
        balance: signedBalanceExpr(),
      })
      .from(journalLines)
      .innerJoin(journalHeaders, eq(journalLines.journalId, journalHeaders.id))
      .innerJoin(accountPlan, eq(journalLines.accountId, accountPlan.id))
      .where(and(
        eq(journalHeaders.tenantId, tenantId),
        eq(journalHeaders.status, 'posted'),
        lte(journalHeaders.entryDate, asOf),
      ))
      .groupBy(journalLines.accountId, accountPlan.accountNumber, accountPlan.name, accountPlan.type);
  }

  static async monthlyTypeTotals(tenantId: string, year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
    return db
      .select({
        month: sql<number>`EXTRACT(MONTH FROM ${journalHeaders.entryDate})::int`,
        type: accountPlan.type,
        total: signedBalanceExpr(),
      })
      .from(journalLines)
      .innerJoin(journalHeaders, eq(journalLines.journalId, journalHeaders.id))
      .innerJoin(accountPlan, eq(journalLines.accountId, accountPlan.id))
      .where(and(
        eq(journalHeaders.tenantId, tenantId),
        eq(journalHeaders.status, 'posted'),
        sql`${accountPlan.type} in ('revenue', 'expense')`,
        gte(journalHeaders.entryDate, start),
        lte(journalHeaders.entryDate, end),
      ))
      .groupBy(sql`EXTRACT(MONTH FROM ${journalHeaders.entryDate})::int`, accountPlan.type);
  }

  private static async sumByAccountType(tenantId: string, type: string, start: Date, end: Date) {
    const isCreditNormal = CREDIT_NORMAL_TYPES.has(type);
    const expr = isCreditNormal
      ? sql<number>`SUM(CASE WHEN ${journalLines.entryType}::text = 'credit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END)`
      : sql<number>`SUM(CASE WHEN ${journalLines.entryType}::text = 'debit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END)`;

    const result = await db
      .select({ total: expr })
      .from(journalLines)
      .innerJoin(journalHeaders, eq(journalLines.journalId, journalHeaders.id))
      .innerJoin(accountPlan, eq(journalLines.accountId, accountPlan.id))
      .where(and(
        eq(journalHeaders.tenantId, tenantId),
        eq(journalHeaders.status, 'posted'),
        eq(accountPlan.type, type),
        gte(journalHeaders.entryDate, start),
        lte(journalHeaders.entryDate, end),
      ));

    return result[0]?.total ? Number(result[0].total) : 0;
  }

  private static async getBreakdown(tenantId: string, type: string, start: Date, end: Date) {
    const isCreditNormal = CREDIT_NORMAL_TYPES.has(type);
    const expr = isCreditNormal
      ? sql<number>`SUM(CASE WHEN ${journalLines.entryType}::text = 'credit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END)`
      : sql<number>`SUM(CASE WHEN ${journalLines.entryType}::text = 'debit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END)`;

    return await db
      .select({
        accountCode: accountPlan.accountNumber,
        accountName: accountPlan.name,
        amount: expr,
      })
      .from(journalLines)
      .innerJoin(journalHeaders, eq(journalLines.journalId, journalHeaders.id))
      .innerJoin(accountPlan, eq(journalLines.accountId, accountPlan.id))
      .where(and(
        eq(journalHeaders.tenantId, tenantId),
        eq(journalHeaders.status, 'posted'),
        eq(accountPlan.type, type),
        gte(journalHeaders.entryDate, start),
        lte(journalHeaders.entryDate, end),
      ))
      .groupBy(accountPlan.accountNumber, accountPlan.name);
  }

  private static groupAccountsByCategory(accountsArr: any[]) {
    const grouped: any = {};
    accountsArr.forEach(acc => {
      const category = acc.accountCode ? acc.accountCode.substring(0, 1) : 'Unknown'; // 1xx, 2xx и т.н.
      if (!grouped[category]) grouped[category] = [];
      grouped[category].push({
        ...acc,
        balance: Number(acc.balance) || 0,
      });
    });
    return grouped;
  }

  private static sumBalances(items: any[]) {
    return Number(
      items.reduce((sum, item) => sum + (Number(item.balance) || 0), 0).toFixed(2),
    );
  }

  // Cash Flow помощни методи (може да се разширят)
  private static async calculateOperatingCashFlow(_tenantId: string, _start: Date, _end: Date) { return 0; }
  private static async calculateInvestingCashFlow(_tenantId: string, _start: Date, _end: Date) { return 0; }
  private static async calculateFinancingCashFlow(_tenantId: string, _start: Date, _end: Date) { return 0; }
}
