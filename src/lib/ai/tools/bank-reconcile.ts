import { tool } from 'ai';
import { z } from 'zod';
import { db } from '@/lib/db/db';
import { bankAccounts } from '@/lib/db/schema/bank_accounts';
import { bankTransactions } from '@/lib/db/schema/bank_transactions';
import { and, eq, gte, lte } from 'drizzle-orm';
import { runMatchEngineForTransaction } from '@/lib/matching/bank-match';
import { requireTenant } from '@/lib/auth/get-tenant';
import { isUuid } from '@/lib/utils/ids';

export const bankReconcileTool = tool({
  description: 'Извършва автоматично равнение (reconciliation) на банкови транзакции със счетоводни записи',
  inputSchema: z.object({
    bankAccountId: z.string().describe('ID на банковата сметка'),
    dateRange: z.object({
      start: z.string(),
      end: z.string(),
    }).optional().describe('Период за равнение'),
  }),
  execute: async ({ bankAccountId, dateRange }) => {
    if (!isUuid(bankAccountId)) {
      return { success: false, message: 'Невалиден идентификатор на банкова сметка.' };
    }
    const { tenantId } = await requireTenant();

    const [account] = await db
      .select()
      .from(bankAccounts)
      .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.tenantId, tenantId)))
      .limit(1);

    if (!account) {
      return { success: false, message: 'Банковата сметка не е намерена.' };
    }

    const filters = [eq(bankTransactions.accountId, bankAccountId), eq(bankTransactions.isReconciled, false)];
    if (dateRange?.start) {
      const start = new Date(dateRange.start);
      if (Number.isNaN(start.getTime())) {
        return { success: false, message: 'Невалидна начална дата.' };
      }
      filters.push(gte(bankTransactions.date, start));
    }
    if (dateRange?.end) {
      const end = new Date(dateRange.end);
      if (Number.isNaN(end.getTime())) {
        return { success: false, message: 'Невалидна крайна дата.' };
      }
      filters.push(lte(bankTransactions.date, end));
    }

    const pending = await db.select().from(bankTransactions).where(and(...filters));
    let matched = 0;
    let suggested = 0;
    let unmatched = 0;

    for (const tx of pending) {
      const result = await runMatchEngineForTransaction(tx.id);
      if (result.success && result.autoClosed) matched += 1;
      else if (result.success && result.matchedInvoice) suggested += 1;
      else unmatched += 1;
    }

    return {
      success: true,
      matchedTransactions: matched,
      suggestedTransactions: suggested,
      unmatchedTransactions: unmatched,
      message: `Равнение за сметка ${account.iban || bankAccountId}: ${matched} автоматично свързани, ${suggested} за преглед, ${unmatched} без съвпадение.`,
    };
  },
});
