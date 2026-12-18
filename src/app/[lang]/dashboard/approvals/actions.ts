'use server';

import { db } from '@/lib/db/db';
import { approvals } from '@/lib/db/schema/approvals';
import { invoices } from '@/lib/db/schema/invoices';
import { and, desc, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { decideApproval, requestApproval, tenantActor } from '@/lib/work-queue';

export async function getPendingApprovals() {
  const { tenantId } = await tenantActor();
  const rows = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.tenantId, tenantId), eq(approvals.status, 'pending')))
    .orderBy(desc(approvals.createdAt));
  return rows;
}

export async function decidePendingApproval(id: string, status: 'approved' | 'rejected', note?: string) {
  const { tenantId, userId } = await tenantActor();
  const result = await decideApproval({ tenantId, userId, approvalId: id, status, note });
  if (!result.success) return result;

  if (result.entityType === 'invoice') {
    await db.update(invoices).set({
      reviewStatus: status === 'approved' ? 'reviewed' : 'rejected',
      updatedAt: new Date(),
    }).where(and(eq(invoices.id, result.entityId), eq(invoices.tenantId, tenantId)));
  }

  revalidatePath('/', 'layout');
  return { success: true as const };
}

export async function requestInvoiceApproval(invoiceId: string) {
  const { tenantId, userId } = await tenantActor();
  const result = await requestApproval({
    tenantId,
    userId,
    entityType: 'invoice',
    entityId: invoiceId,
    note: 'Преглед на фактура преди осчетоводяване.',
  });
  if (result.success) revalidatePath('/', 'layout');
  return result;
}
