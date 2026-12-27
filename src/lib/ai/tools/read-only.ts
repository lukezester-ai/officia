import { tool } from 'ai';
import { z } from 'zod';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db/db';
import { invoices } from '@/lib/db/schema/invoices';
import { inventoryItems, inventoryMovements } from '@/lib/db/schema/inventory';
import { vatJournals } from '@/lib/db/schema/vat_journals';
import { taxDeclarations } from '@/lib/db/schema/tax_declarations';
import { getInvoiceEffectiveAmount } from '@/lib/utils/invoice-amount';
import { fetchVatPeriodDocuments, vatLineAmounts } from '@/lib/tax/vat-period';
import {
  currentSofiaYearMonth,
  round2,
  splitVatBalance,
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
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' }).format(new Date());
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
          submittedAt: r.submittedAt ? new Date(r.submittedAt).toISOString().slice(0, 10) : null,
        }));

      return {
        currency: 'EUR' as const,
        count: filtered.length,
        declarations: filtered.slice(0, MAX_DECLARATIONS),
        truncated: filtered.length > MAX_DECLARATIONS,
      };
    },
  }),
});
