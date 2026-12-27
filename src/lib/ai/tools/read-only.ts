import { tool } from 'ai';
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db/db';
import { invoices } from '@/lib/db/schema/invoices';
import { inventoryItems, inventoryMovements } from '@/lib/db/schema/inventory';
import { getInvoiceEffectiveAmount } from '@/lib/utils/invoice-amount';

const MAX_ROWS = 50;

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
        count: list.length,
        total: Math.round(list.reduce((sum, row) => sum + row.amount, 0) * 100) / 100,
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
});
