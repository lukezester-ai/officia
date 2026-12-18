import { and, desc, eq } from 'drizzle-orm';
import { logActivity } from '@/lib/activity-logger';
import { requireTenant } from '@/lib/auth/get-tenant';
import { db } from '@/lib/db/db';
import { activityLogs } from '@/lib/db/schema/activity_logs';
import { approvals } from '@/lib/db/schema/approvals';
import { isUuid } from '@/lib/utils/ids';

export async function tenantActor() {
  const session = await requireTenant();
  const raw = session.user?.id ?? session.user?.user_id;
  const userId = isUuid(String(raw || '')) ? String(raw) : null;
  return { tenantId: session.tenantId as string, userId };
}

export async function recordWork(input: {
  tenantId: string;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details?: string;
}) {
  if (!isUuid(input.entityId)) return;
  await logActivity(
    input.tenantId,
    input.userId ?? null,
    input.action,
    input.entityType,
    input.entityId,
    input.details,
  );
}

export function workItemHref(lang: string, sourceType?: string | null, sourceId?: string | null) {
  const id = sourceId && isUuid(sourceId) ? sourceId : '';
  switch (sourceType) {
    case 'invoice':
      return `/${lang}/dashboard/invoices?tab=needs_review${id ? `&open=${id}` : ''}`;
    case 'transaction':
    case 'bank_transaction':
      return `/${lang}/dashboard/banking/reconciliation`;
    case 'document':
      return `/${lang}/dashboard/documents?review=1${id ? `&open=${id}` : ''}`;
    case 'vat_entry':
    case 'vat':
      return `/${lang}/dashboard/vat`;
    case 'approval':
      return `/${lang}/dashboard/approvals`;
    default:
      return `/${lang}/dashboard/ai-inbox`;
  }
}

export function activityLabel(action: string) {
  const labels: Record<string, string> = {
    inbox_resolved: 'Входящ запис е проверен',
    inbox_snoozed: 'Входящ запис е отложен',
    inbox_accepted: 'Входящ запис е приет',
    inbox_rejected: 'Входящ запис е отхвърлен',
    bank_match_accepted: 'Банково съвпадение е прието',
    bank_match_rejected: 'Банково съвпадение е отхвърлено',
    bank_reconciled: 'Банков ред е съпоставен',
    invoice_reviewed: 'Фактура е прегледана',
    invoice_issued: 'Фактура е издадена',
    invoice_paid: 'Фактура е платена',
    invoice_approval_requested: 'Фактура е изпратена за одобрение',
    document_reviewed: 'Документ е прегледан',
    document_linked: 'Документ е свързан с клиент',
    vat_eik_corrected: 'ЕИК по ДДС е поправен',
    approval_requested: 'Поискано е одобрение',
    approval_approved: 'Одобрение е дадено',
    approval_rejected: 'Одобрение е отказано',
  };
  return labels[action] || action;
}

export async function requestApproval(input: {
  tenantId: string;
  userId?: string | null;
  entityType: string;
  entityId: string;
  note?: string;
}) {
  if (!isUuid(input.entityId)) return { success: false as const, error: 'Невалиден запис.' };

  const [existing] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(
      eq(approvals.tenantId, input.tenantId),
      eq(approvals.entityId, input.entityId),
      eq(approvals.status, 'pending'),
    ))
    .limit(1);
  if (existing) return { success: true as const, already: true, id: existing.id };

  const [row] = await db.insert(approvals).values({
    tenantId: input.tenantId,
    entityType: input.entityType,
    entityId: input.entityId,
    requestedBy: input.userId ?? null,
    status: 'pending',
    note: input.note ?? null,
  }).returning({ id: approvals.id });

  await recordWork({
    tenantId: input.tenantId,
    userId: input.userId,
    action: 'approval_requested',
    entityType: input.entityType,
    entityId: input.entityId,
    details: input.note,
  });

  return { success: true as const, already: false, id: row.id };
}

export async function decideApproval(input: {
  tenantId: string;
  userId?: string | null;
  approvalId: string;
  status: 'approved' | 'rejected';
  note?: string;
}) {
  if (!isUuid(input.approvalId)) return { success: false as const, error: 'Одобрението не е намерено.' };

  const [row] = await db
    .update(approvals)
    .set({
      status: input.status,
      note: input.note ?? undefined,
      updatedAt: new Date(),
    })
    .where(and(
      eq(approvals.id, input.approvalId),
      eq(approvals.tenantId, input.tenantId),
      eq(approvals.status, 'pending'),
    ))
    .returning({
      id: approvals.id,
      entityType: approvals.entityType,
      entityId: approvals.entityId,
    });
  if (!row) return { success: false as const, error: 'Одобрението не е намерено или вече е решено.' };

  await recordWork({
    tenantId: input.tenantId,
    userId: input.userId,
    action: input.status === 'approved' ? 'approval_approved' : 'approval_rejected',
    entityType: row.entityType,
    entityId: row.entityId,
    details: input.note,
  });

  return { success: true as const, entityType: row.entityType, entityId: row.entityId };
}

export async function listRecentActivity(tenantId: string, limit = 8) {
  return db
    .select({
      id: activityLogs.id,
      action: activityLogs.action,
      entityType: activityLogs.entityType,
      entityId: activityLogs.entityId,
      createdAt: activityLogs.createdAt,
    })
    .from(activityLogs)
    .where(eq(activityLogs.tenantId, tenantId))
    .orderBy(desc(activityLogs.createdAt))
    .limit(limit);
}
