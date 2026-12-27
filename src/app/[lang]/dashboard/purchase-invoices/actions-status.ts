'use server';
import { db } from '@/lib/db/db';
import { purchaseInvoices } from '@/lib/db/schema/purchase-invoices';
import { vatJournals } from '@/lib/db/schema/vat_journals';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { ensureAutoJournalForPurchaseInvoice } from '@/lib/accounting/auto-journal';
import { syncStockFromPurchaseInvoice } from '@/lib/inventory/auto-stock';
import { requireTenant } from '@/lib/auth/get-tenant';
import { isUuid } from '@/lib/utils/ids';

export async function approvePurchaseInvoice(id: string) {
  try {
    if (!isUuid(id)) return { success: false, error: 'Невалиден идентификатор' };
    const { tenantId } = await requireTenant();
    const [inv] = await db
      .select()
      .from(purchaseInvoices)
      .where(and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.tenantId, tenantId)));
    if (!inv) return { success: false, error: 'Not found' };
    if (inv.status !== 'draft') return { success: false, error: 'Not a draft' };

    await db
      .update(purchaseInvoices)
      .set({ status: 'approved' })
      .where(and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.tenantId, tenantId)));

    await ensureAutoJournalForPurchaseInvoice(id, tenantId);
    await syncStockFromPurchaseInvoice(id, tenantId);

    if (!inv.vatPosted) {
      const d = new Date(inv.issueDate || new Date());
      const dateStr = inv.issueDate || d.toISOString().split('T')[0];
      const net = Number(inv.netAmount || 0);
      const vat = Number(inv.vatAmount || 0);
      const inferredRate = net > 0 ? Math.round((vat / net) * 100) : 0;
      const vatRate = inferredRate === 9 ? 9 : vat === 0 ? 0 : 20;

      await db.insert(vatJournals).values({
        tenantId,
        type: 'purchases',
        periodYear: d.getFullYear(),
        periodMonth: d.getMonth() + 1,
        entryDate: dateStr,
        invoiceDate: dateStr,
        documentNumber: inv.invoiceNumber,
        invoiceNumber: inv.invoiceNumber,
        counterpartyName: inv.supplierName,
        counterpartyVat: inv.supplierVat || '',
        netAmount: inv.netAmount || '0',
        vatRate,
        vatAmount: inv.vatAmount || '0',
        totalAmount: inv.totalAmount || '0',
      });
      await db
        .update(purchaseInvoices)
        .set({ vatPosted: true })
        .where(and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.tenantId, tenantId)));
    }
    revalidatePath('/', 'layout');
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function markPurchaseInvoicePaid(id: string) {
  try {
    if (!isUuid(id)) return { success: false, error: 'Невалиден идентификатор' };
    const { tenantId } = await requireTenant();
    const updated = await db
      .update(purchaseInvoices)
      .set({ status: 'paid' })
      .where(and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.tenantId, tenantId)))
      .returning({ id: purchaseInvoices.id });
    if (updated.length === 0) return { success: false, error: 'Not found' };
    revalidatePath('/', 'layout');
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function cancelPurchaseInvoice(id: string) {
  try {
    if (!isUuid(id)) return { success: false, error: 'Невалиден идентификатор' };
    const { tenantId } = await requireTenant();
    const updated = await db
      .update(purchaseInvoices)
      .set({ status: 'cancelled' })
      .where(and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.tenantId, tenantId)))
      .returning({ id: purchaseInvoices.id });
    if (updated.length === 0) return { success: false, error: 'Not found' };
    revalidatePath('/', 'layout');
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}
