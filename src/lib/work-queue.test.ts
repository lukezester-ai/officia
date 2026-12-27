import { activityLabel, workItemHref } from './work-queue-links';

describe('work-queue links', () => {
  it('opens the invoice review tab for an invoice inbox item', () => {
    expect(workItemHref('bg', 'invoice', '11111111-1111-4111-8111-111111111111'))
      .toBe('/bg/dashboard/invoices?tab=needs_review&open=11111111-1111-4111-8111-111111111111');
  });

  it('opens bank reconciliation for a transaction', () => {
    expect(workItemHref('bg', 'transaction', 'not-a-uuid')).toBe('/bg/dashboard/banking/reconciliation');
  });

  it('names recorded actions in Bulgarian', () => {
    expect(activityLabel('invoice_reviewed')).toBe('Фактура е прегледана');
  });
});
