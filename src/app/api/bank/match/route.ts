import { db } from '@/lib/db/db';
import { bankTransactions } from '@/lib/db/schema/bank_transactions';
import { bankAccounts } from '@/lib/db/schema/bank_accounts';
import { invoices } from '@/lib/db/schema/invoices';
import { autoCloseMatchedDocument } from '@/lib/matching/auto-close';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { requireTenant } from '@/lib/auth/get-tenant';
import { withRateLimit } from '@/lib/api/rate-limit';
import { isUuid } from '@/lib/utils/ids';

export async function POST(req: NextRequest) {
  return withRateLimit(req, () => matchBank(req));
}

async function matchBank(req: NextRequest) {
  try {
    const { tenantId } = await requireTenant();
    const body = await req.json().catch(() => null);
    const { bankTxId, journalLineId, invoiceId } = body ?? {};

    if (!bankTxId || !isUuid(bankTxId)) {
      return Response.json({ success: false, error: 'Невалиден или липсващ bankTxId' }, { status: 400 });
    }

    const matchId = invoiceId || journalLineId;
    if (matchId && !isUuid(matchId)) {
      return Response.json({ success: false, error: 'Невалиден идентификатор на документ' }, { status: 400 });
    }

    const [ownedTransaction] = await db.select({ id: bankTransactions.id })
      .from(bankTransactions)
      .innerJoin(bankAccounts, eq(bankTransactions.accountId, bankAccounts.id))
      .where(and(
        eq(bankTransactions.id, bankTxId),
        eq(bankAccounts.tenantId, tenantId),
      ))
      .limit(1);

    if (!ownedTransaction) {
      return Response.json({ success: false, error: 'Транзакцията не е намерена' }, { status: 404 });
    }

    if (matchId) {
      const [ownedInvoice] = await db
        .select({ id: invoices.id })
        .from(invoices)
        .where(and(eq(invoices.id, matchId), eq(invoices.tenantId, tenantId)))
        .limit(1);
      if (!ownedInvoice) {
        return Response.json({ success: false, error: 'Фактурата не е намерена' }, { status: 404 });
      }
    }

    await db.update(bankTransactions)
      .set({
        matchedInvoiceId: matchId || null,
      } as any)
      .where(eq(bankTransactions.id, bankTxId));

    const closed = await autoCloseMatchedDocument(bankTxId);
    if (!closed.success) {
      return Response.json({ success: false, error: closed.error || 'Равнението не успя' }, { status: 400 });
    }

    return Response.json({ success: true, message: 'Транзакцията е успешно съпоставена и фактурата е затворена!' });
  } catch (error: unknown) {
    console.error('[api/bank/match]', error);
    return Response.json({ success: false, error: 'Грешка при съпоставяне на транзакцията' }, { status: 500 });
  }
}
