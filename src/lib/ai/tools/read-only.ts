import { tool } from 'ai';
import { z } from 'zod';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db/db';
import { invoices } from '@/lib/db/schema/invoices';
import { inventoryItems, inventoryMovements } from '@/lib/db/schema/inventory';
import { vatJournals } from '@/lib/db/schema/vat_journals';
import { taxDeclarations } from '@/lib/db/schema/tax_declarations';
import { bankAccounts } from '@/lib/db/schema/bank_accounts';
import { bankTransactions } from '@/lib/db/schema/bank_transactions';
import { counterparties } from '@/lib/db/schema/counterparties';
import { contracts, contractParties } from '@/lib/db/schema/contracts';
import { getInvoiceEffectiveAmount } from '@/lib/utils/invoice-amount';
import { fetchVatPeriodDocuments, vatLineAmounts } from '@/lib/tax/vat-period';
import {
  currentSofiaYearMonth,
  daysBetweenYmd,
  round2,
  splitVatBalance,
  todaySofiaYmd,
  toIsoYmd,
  utcVatPeriodBounds,
  vatFilingDeadline,
} from './read-only-helpers';

const MAX_ROWS = 50;
const MAX_DECLARATIONS = 24;

/** Инструменти само за четене: нищо не създават и не променят. */
export const buildReadOnlyTools = (tenantId: string) => ({
  getUnpaidInvoices: tool({
    description: 'Неплатени продажни фактури (издадени, изпратени или просрочени) на фирмата.',
    inputSchema: z.object({
      onlyOverdue: z.boolean().optional().describe('Само тези с минал падеж'),
    }),
    execute: async ({ onlyOverdue }) => {
      const rows = await db.select().from(invoices).where(and(
        eq(invoices.tenantId, tenantId),
        inArray(invoices.status, ['issued', 'sent', 'overdue']),
      ));
      const today = todaySofiaYmd();
      const list = rows
        .map((row) => ({
          number: row.invoiceNumber,
          client: row.clientName ?? row.counterpartyName,
          dueDate: row.dueDate,
          amount: getInvoiceEffectiveAmount(row),
          overdue: row.status === 'overdue' || Boolean(row.dueDate && row.dueDate < today),
        }))
        .filter((row) => !onlyOverdue || row.overdue)
        .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
      return {
        currency: 'EUR' as const,
        count: list.length,
        total: round2(list.reduce((sum, row) => sum + row.amount, 0)),
        invoices: list.slice(0, MAX_ROWS),
        truncated: list.length > MAX_ROWS,
      };
    },
  }),

  getStockLevels: tool({
    description: 'Текущи складови наличности на фирмата.',
    inputSchema: z.object({
      search: z.string().optional().describe('Част от името или кода на артикула'),
    }),
    execute: async ({ search }) => {
      const items = await db.select().from(inventoryItems).where(eq(inventoryItems.tenantId, tenantId));
      const movements = await db.select().from(inventoryMovements).where(eq(inventoryMovements.tenantId, tenantId));

      // Същата формула като в екрана „Склад“.
      const stock = new Map<string, number>();
      for (const m of movements) {
        const sign = m.type === 'in' || m.type === 'adjustment' ? 1 : m.type === 'out' ? -1 : 0;
        stock.set(m.itemId, (stock.get(m.itemId) ?? 0) + sign * Number(m.quantity || 0));
      }

      const term = search?.trim().toLowerCase();
      const list = items
        .filter((item) => !term || `${item.name} ${item.sku}`.toLowerCase().includes(term))
        .map((item) => ({
          sku: item.sku,
          name: item.name,
          unit: item.unitOfMeasure,
          quantity: Math.round((stock.get(item.id) ?? 0) * 1000) / 1000,
        }))
        .sort((a, b) => a.quantity - b.quantity);
      return { count: list.length, items: list.slice(0, MAX_ROWS), truncated: list.length > MAX_ROWS };
    },
  }),

  getVatSummary: tool({
    description:
      'ДДС справка за избран данъчен период (месец и година, по подразбиране текущият месец): продажби, покупки, ДДС за внасяне/възстановяване, записи в ДДС дневниците, липсващи ЕИК и краен срок по ЗДДС.',
    inputSchema: z.object({
      year: z.number().int().min(2000).max(2100).optional().describe('Година (напр. 2026); по подразбиране текущата'),
      month: z.number().int().min(1).max(12).optional().describe('Месец от 1 до 12; по подразбиране текущият'),
    }),
    execute: async ({ year, month }) => {
      const current = currentSofiaYearMonth();
      const targetYear = year ?? current.year;
      const targetMonth = month ?? current.month;
      const { start, end } = utcVatPeriodBounds(targetYear, targetMonth);

      const [{ sales, purchases, salesTotals, purchaseTotals }, journalRows] = await Promise.all([
        fetchVatPeriodDocuments(tenantId, start, end),
        db
          .select()
          .from(vatJournals)
          .where(
            and(
              eq(vatJournals.tenantId, tenantId),
              eq(vatJournals.periodYear, targetYear),
              eq(vatJournals.periodMonth, targetMonth),
            ),
          ),
      ]);

      // Проблеми за ДДС (същата проверка като в екрана „ДДС“).
      const problems: Array<{
        kind: 'sales' | 'purchase';
        invoiceNumber: string | null;
        counterparty: string | null;
        issue: string;
      }> = [];

      for (const inv of sales) {
        if (vatLineAmounts(inv).vat > 0 && !inv.counterpartyEik) {
          problems.push({
            kind: 'sales',
            invoiceNumber: inv.invoiceNumber,
            counterparty: inv.counterpartyName ?? inv.clientName,
            issue: 'Начислено ДДС, но липсва ЕИК на контрагента.',
          });
        }
      }
      for (const inv of purchases) {
        if (vatLineAmounts(inv).vat > 0 && !inv.supplierEik) {
          problems.push({
            kind: 'purchase',
            invoiceNumber: inv.invoiceNumber,
            counterparty: inv.supplierName,
            issue: 'Данъчен кредит, но липсва ЕИК на доставчика.',
          });
        }
      }

      const journalSales = journalRows.filter((r) => r.type === 'sales');
      const journalPurchases = journalRows.filter((r) => r.type === 'purchases');
      const journalSalesVat = round2(journalSales.reduce((s, r) => s + (Number(r.vatAmount) || 0), 0));
      const journalPurchasesVat = round2(journalPurchases.reduce((s, r) => s + (Number(r.vatAmount) || 0), 0));

      const docBalance = splitVatBalance(salesTotals.vat, purchaseTotals.vat);
      const journalBalance = splitVatBalance(journalSalesVat, journalPurchasesVat);

      return {
        currency: 'EUR' as const,
        period: `${targetYear}-${String(targetMonth).padStart(2, '0')}`,
        periodStart: start,
        periodEnd: end,
        filingDeadline: vatFilingDeadline(targetYear, targetMonth),
        fromDocuments: {
          salesCount: sales.length,
          salesNet: round2(salesTotals.net),
          salesVat: round2(salesTotals.vat),
          salesGross: round2(salesTotals.gross),
          purchasesCount: purchases.length,
          purchasesNet: round2(purchaseTotals.net),
          purchasesVat: round2(purchaseTotals.vat),
          purchasesGross: round2(purchaseTotals.gross),
          ...docBalance,
        },
        fromVatJournals: {
          salesCount: journalSales.length,
          salesNet: round2(journalSales.reduce((s, r) => s + (Number(r.netAmount) || 0), 0)),
          salesVat: journalSalesVat,
          purchasesCount: journalPurchases.length,
          purchasesNet: round2(journalPurchases.reduce((s, r) => s + (Number(r.netAmount) || 0), 0)),
          purchasesVat: journalPurchasesVat,
          ...journalBalance,
        },
        problemsCount: problems.length,
        problems: problems.slice(0, MAX_ROWS),
        problemsTruncated: problems.length > MAX_ROWS,
      };
    },
  }),

  getVatDeclarations: tool({
    description: 'Списък на запазените и подадени ДДС декларации (ЗДДС) на фирмата със статус, сума и входящ номер от НАП.',
    inputSchema: z.object({
      year: z.number().int().min(2000).max(2100).optional().describe('Филтър по година (напр. 2026)'),
    }),
    execute: async ({ year }) => {
      const rows = await db
        .select()
        .from(taxDeclarations)
        .where(and(eq(taxDeclarations.tenantId, tenantId), eq(taxDeclarations.type, 'dds')))
        .orderBy(desc(taxDeclarations.periodStart), desc(taxDeclarations.createdAt));

      const yearPrefix = year ? `${year}-` : null;
      const filtered = rows
        .filter((r) => !yearPrefix || String(r.periodStart ?? '').startsWith(yearPrefix))
        .map((r) => ({
          periodStart: r.periodStart,
          periodEnd: r.periodEnd,
          status: r.status ?? 'draft',
          totalAmount: round2(Number(r.totalAmount ?? 0)),
          receiptNumber: r.receiptNumber ?? null,
          submittedAt: toIsoYmd(r.submittedAt),
        }));

      return {
        currency: 'EUR' as const,
        count: filtered.length,
        declarations: filtered.slice(0, MAX_DECLARATIONS),
        truncated: filtered.length > MAX_DECLARATIONS,
      };
    },
  }),

  getBankActivity: tool({
    description: 'Банкови сметки, салда и банкови движения (входящи, изходящи, несъпоставени/за преглед) на фирмата.',
    inputSchema: z.object({
      onlyUnreconciled: z.boolean().optional().describe('Само несъпоставените (неравнени) движения'),
      direction: z.enum(['all', 'in', 'out']).optional().describe('Посока: in (постъпления), out (плащания) или all'),
      days: z.number().int().min(1).max(365).optional().describe('Филтър за последните N дни'),
      search: z.string().optional().describe('Търсене по контрагент или основание за плащане'),
    }),
    execute: async ({ onlyUnreconciled, direction, days, search }) => {
      const accounts = await db
        .select()
        .from(bankAccounts)
        .where(eq(bankAccounts.tenantId, tenantId))
        .orderBy(desc(bankAccounts.createdAt));

      if (accounts.length === 0) {
        return {
          currency: 'EUR' as const,
          accountsCount: 0,
          accounts: [],
          totalBalance: 0,
          unreconciledCount: 0,
          inflowTotal: 0,
          outflowTotal: 0,
          count: 0,
          transactions: [],
          truncated: false,
        };
      }

      const accountIds = accounts.map((a) => a.id);
      const accountById = new Map(accounts.map((a) => [a.id, a]));
      const txRows = await db
        .select()
        .from(bankTransactions)
        .where(inArray(bankTransactions.accountId, accountIds))
        .orderBy(desc(bankTransactions.date), desc(bankTransactions.createdAt));

      const cutoffMs = days ? Date.now() - days * 86_400_000 : null;
      const term = search?.trim().toLowerCase();
      const dir = direction ?? 'all';

      const filtered = txRows.filter((tx) => {
        if (onlyUnreconciled && tx.isReconciled) return false;
        const amt = Number(tx.amount || 0);
        if (dir === 'in' && amt <= 0) return false;
        if (dir === 'out' && amt >= 0) return false;
        if (cutoffMs !== null) {
          const dt = tx.date ? new Date(tx.date).getTime() : NaN;
          if (!Number.isNaN(dt) && dt < cutoffMs) return false;
        }
        if (term) {
          const hay = `${tx.counterpartyName ?? ''} ${tx.description ?? ''} ${tx.counterpartyIban ?? ''}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      });

      const inflowTotal = round2(
        filtered.reduce((sum, tx) => {
          const amt = Number(tx.amount || 0);
          return amt > 0 ? sum + amt : sum;
        }, 0),
      );
      const outflowTotal = round2(
        filtered.reduce((sum, tx) => {
          const amt = Number(tx.amount || 0);
          return amt < 0 ? sum + Math.abs(amt) : sum;
        }, 0),
      );

      return {
        currency: 'EUR' as const,
        accountsCount: accounts.length,
        accounts: accounts.map((a) => ({
          bank: a.institutionName ?? 'Банкова сметка',
          iban: a.iban ?? null,
          balance: round2(Number(a.balance || 0)),
          currency: a.currency ?? 'EUR',
        })),
        totalBalance: round2(accounts.reduce((sum, a) => sum + (Number(a.balance || 0) || 0), 0)),
        unreconciledCount: filtered.filter((tx) => !tx.isReconciled).length,
        inflowTotal,
        outflowTotal,
        count: filtered.length,
        transactions: filtered.slice(0, MAX_ROWS).map((tx) => ({
          date: toIsoYmd(tx.date),
          amount: round2(Number(tx.amount || 0)),
          currency: tx.currency ?? accountById.get(tx.accountId)?.currency ?? 'EUR',
          bank: accountById.get(tx.accountId)?.institutionName ?? null,
          counterparty: tx.counterpartyName ?? null,
          description: tx.description ?? null,
          reconciled: Boolean(tx.isReconciled),
          matchStatus: tx.matchStatus ?? 'unmatched',
          reviewRequired: Boolean(tx.reviewRequired),
        })),
        truncated: filtered.length > MAX_ROWS,
      };
    },
  }),

  getCounterparties: tool({
    description: 'Списък и търсене на контрагенти (клиенти и доставчици) на фирмата с ЕИК, ДДС номер и контакти.',
    inputSchema: z.object({
      type: z.enum(['all', 'client', 'supplier', 'both']).optional().describe('Филтър по тип: client, supplier, both или all'),
      search: z.string().optional().describe('Търсене по име, ЕИК, ДДС номер, град или имейл'),
      includeInactive: z.boolean().optional().describe('Дали да включи и неактивните контрагенти (по подразбиране false)'),
    }),
    execute: async ({ type, search, includeInactive }) => {
      const rows = await db
        .select()
        .from(counterparties)
        .where(eq(counterparties.tenantId, tenantId))
        .orderBy(asc(counterparties.name));

      const term = search?.trim().toLowerCase();
      const targetType = type ?? 'all';

      const filtered = rows.filter((cp) => {
        if (!includeInactive && !cp.isActive) return false;
        if (targetType !== 'all' && cp.type !== targetType) return false;
        if (term) {
          const hay = `${cp.name} ${cp.eik ?? ''} ${cp.vatNumber ?? ''} ${cp.city ?? ''} ${cp.email ?? ''}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      });

      return {
        count: filtered.length,
        counterparties: filtered.slice(0, MAX_ROWS).map((cp) => ({
          name: cp.name,
          type: cp.type,
          eik: cp.eik ?? null,
          vatNumber: cp.vatNumber ?? null,
          city: cp.city ?? null,
          email: cp.email ?? null,
          phone: cp.phone ?? null,
          contactPerson: cp.contactPerson ?? null,
          isActive: cp.isActive,
        })),
        truncated: filtered.length > MAX_ROWS,
      };
    },
  }),

  getContracts: tool({
    description: 'Договори на фирмата със статус, страни/контрагент, дати и изтичащи скоро договори.',
    inputSchema: z.object({
      status: z.enum(['all', 'draft', 'active', 'expired', 'terminated']).optional().describe('Филтър по статус'),
      expiringWithinDays: z.number().int().min(1).max(365).optional().describe('Само активни договори, които изтичат в близките N дни'),
      search: z.string().optional().describe('Търсене по заглавие, описание или име на контрагент/страна'),
    }),
    execute: async ({ status, expiringWithinDays, search }) => {
      const [contractRows, partyRows, cpRows] = await Promise.all([
        db
          .select()
          .from(contracts)
          .where(eq(contracts.tenantId, tenantId))
          .orderBy(desc(contracts.updatedAt)),
        db
          .select()
          .from(contractParties)
          .where(eq(contractParties.tenantId, tenantId)),
        db
          .select({ id: counterparties.id, name: counterparties.name })
          .from(counterparties)
          .where(eq(counterparties.tenantId, tenantId)),
      ]);

      const cpNameById = new Map(cpRows.map((c) => [c.id, c.name]));
      const partiesByContract = new Map<string, string[]>();
      for (const p of partyRows) {
        const list = partiesByContract.get(p.contractId) ?? [];
        list.push(p.partyName);
        partiesByContract.set(p.contractId, list);
      }

      const today = todaySofiaYmd();
      const targetStatus = status ?? 'all';
      const term = search?.trim().toLowerCase();

      const enriched = contractRows.map((c) => {
        const startDate = toIsoYmd(c.startDate);
        const endDate = toIsoYmd(c.endDate);
        const daysUntilExpiry = endDate ? daysBetweenYmd(today, endDate) : null;
        const counterparty = c.counterpartyId ? cpNameById.get(c.counterpartyId) ?? null : null;
        const parties = partiesByContract.get(c.id) ?? [];
        return {
          title: c.title,
          status: c.status,
          counterparty,
          parties,
          startDate,
          endDate,
          daysUntilExpiry,
          description: c.description ? c.description.slice(0, 200) : null,
        };
      });

      const filtered = enriched.filter((c) => {
        if (targetStatus !== 'all' && c.status !== targetStatus) return false;
        if (expiringWithinDays !== undefined) {
          if (c.status !== 'active') return false;
          if (c.daysUntilExpiry === null || c.daysUntilExpiry < 0 || c.daysUntilExpiry > expiringWithinDays) {
            return false;
          }
        }
        if (term) {
          const hay = `${c.title} ${c.description ?? ''} ${c.counterparty ?? ''} ${c.parties.join(' ')}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      });

      const expiringSoonCount = enriched.filter(
        (c) => c.status === 'active' && c.daysUntilExpiry !== null && c.daysUntilExpiry >= 0 && c.daysUntilExpiry <= 30,
      ).length;

      return {
        count: filtered.length,
        activeCount: enriched.filter((c) => c.status === 'active').length,
        draftCount: enriched.filter((c) => c.status === 'draft').length,
        expiringWithin30DaysCount: expiringSoonCount,
        contracts: filtered.slice(0, MAX_ROWS),
        truncated: filtered.length > MAX_ROWS,
      };
    },
  }),
});
