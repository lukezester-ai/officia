import { db } from '../db/db';
import { invoices } from '../db/schema/invoices';
import { aiInboxItems } from '../db/schema/ai_inbox';
import { eq, and, ne } from 'drizzle-orm';
import { isUuid } from '../utils/ids';

export async function runReviewEngineForInvoice(invoiceId: string, expectedTenantId?: string) {
  try {
    if (!isUuid(invoiceId)) return;
    const whereClause = expectedTenantId && isUuid(expectedTenantId)
      ? and(eq(invoices.id, invoiceId), eq(invoices.tenantId, expectedTenantId))
      : eq(invoices.id, invoiceId);
    const [inv] = await db.select().from(invoices).where(whereClause).limit(1);
    if (!inv || !inv.tenantId || !isUuid(inv.tenantId)) return;

    const tenantId = inv.tenantId;
    let aiStatus: string | null = null;

    // 1. Check for duplicates strictly within the same tenant
    if (inv.counterpartyName && inv.totalAmount) {
      const duplicates = await db.select().from(invoices)
        .where(
          and(
            eq(invoices.tenantId, tenantId),
            eq(invoices.counterpartyName, inv.counterpartyName),
            eq(invoices.totalAmount, inv.totalAmount),
            ne(invoices.id, inv.id),
          ),
        );

      if (duplicates.length > 0) {
        aiStatus = 'duplicate_suspected';
        await db.insert(aiInboxItems).values({
          tenantId,
          type: 'duplicate_warning',
          title: `Възможен дубликат: Фактура ${inv.invoiceNumber}`,
          description: `Открито е съвпадение по сума и контрагент с друга фактура (${duplicates[0].invoiceNumber}).`,
          sourceId: String(inv.id),
          sourceType: 'invoice',
          status: 'open',
          priority: 'high',
        });
      }
    }

    // 2. Missing VAT/EIK
    if (!aiStatus && !inv.counterpartyEik) {
      aiStatus = 'needs_review';
      await db.insert(aiInboxItems).values({
        tenantId,
        type: 'missing_data',
        title: `Липсващ ЕИК за фактура ${inv.invoiceNumber}`,
        description: 'Задължително е въвеждането на ЕИК за коректно отчитане по ДДС.',
        sourceId: String(inv.id),
        sourceType: 'invoice',
        status: 'open',
        priority: 'medium',
      });
    }

    if (aiStatus) {
      await db
        .update(invoices)
        .set({ aiStatus })
        .where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, tenantId)));
    }
  } catch (e) {
    console.error('Review Engine Error:', e);
  }
}
