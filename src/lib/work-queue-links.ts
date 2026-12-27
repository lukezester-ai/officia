import { isUuid } from '@/lib/utils/ids';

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
