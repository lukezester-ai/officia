import { db } from '../lib/db';
import { aiInboxItems } from '../lib/db/schema/ai_inbox';
import { journalEntries } from '../lib/db/schema/journal_entries';
import { invoices } from '../lib/db/schema/invoices';
import { and, desc, eq } from 'drizzle-orm';
import { isUuid } from '../lib/utils/ids';
import { getInvoiceEffectiveAmount } from '../lib/utils/invoice-amount';

export async function generateJournalEntryFromOCR(ocrData: string, tenantId: string) {
  if (!isUuid(tenantId)) {
    throw new Error('OCR журнал изисква валиден tenantId.');
  }
  const parsed = JSON.parse(ocrData);
  const entryDate = new Date(parsed.entryDate ?? Date.now());
  if (Number.isNaN(entryDate.getTime())) {
    throw new Error('Невалидна дата в OCR данните.');
  }
  const [created] = await db.insert(journalEntries).values({
    tenantId,
    journalNumber: `JRN-${Date.now()}`,
    entryDate,
    description: typeof parsed.description === 'string' ? parsed.description : 'OCR-generated entry',
    status: 'draft',
  }).returning();
  await db.insert(aiInboxItems).values({
    tenantId,
    type: 'journal_entry',
    sourceType: 'journal',
    sourceId: String(created.id),
    title: created.journalNumber,
    metaJson: parsed,
  });
  return created;
}

export async function forecastCashFlow(tenantId: string, periods: number = 12): Promise<number[]> {
  if (!isUuid(tenantId)) throw new Error('Прогнозата изисква tenant.');
  const recent = await db
    .select()
    .from(invoices)
    .where(eq(invoices.tenantId, tenantId))
    .orderBy(desc(invoices.issueDate))
    .limit(12);
  const amounts = recent.map((inv) => getInvoiceEffectiveAmount(inv));
  const avg = amounts.reduce((a, b) => a + b, 0) / (amounts.length || 1);
  return Array.from({ length: periods }, () => avg);
}

export async function autoApprove(invoiceId: string, tenantId: string): Promise<boolean> {
  if (!isUuid(invoiceId) || !isUuid(tenantId)) return false;
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, tenantId)))
    .limit(1);
  if (!invoice) return false;

  // Queue for human approval rather than mutating invoice status without authorization
  const effectiveAmount = getInvoiceEffectiveAmount(invoice);
  await db.insert(aiInboxItems).values({
    tenantId,
    type: 'approval',
    sourceType: 'invoice',
    sourceId: String(invoice.id),
    title: `Одобрение за фактура ${invoice.invoiceNumber || invoice.id.slice(0, 8)}`,
    description: `Фактура на стойност ${effectiveAmount.toFixed(2)} € очаква потвърждение.`,
    status: 'open',
    priority: effectiveAmount >= 5000 ? 'high' : 'normal',
    metaJson: { invoiceId, effectiveAmount, requiresHumanReview: true },
  });
  return true;
}
