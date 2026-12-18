'use server';

import { db } from '@/lib/db/db';
import { invoices, invoiceLines } from '@/lib/db/schema/invoices';
import { tasks } from '@/lib/db/schema/tasks';
import { vatJournals } from '@/lib/db/schema/vat_journals';
import { counterparties } from '@/lib/db/schema/counterparties';
import { eq, and, desc, ne, inArray, isNull, or } from 'drizzle-orm';
import { bankAccounts } from '@/lib/db/schema/bank_accounts';
import { bankTransactions } from '@/lib/db/schema/bank_transactions';
import { revalidatePath } from 'next/cache';

import { requireTenant } from '@/lib/auth/get-tenant';
import { parseUuidParam } from '@/lib/utils/ids';
import { recordWork, tenantActor } from '@/lib/work-queue';
import { aiInboxItems } from '@/lib/db/schema/ai_inbox';
import { ensureAutoJournalForInvoice } from '@/lib/accounting/auto-journal';
import { syncStockFromSalesInvoice } from '@/lib/inventory/auto-stock';

function dbErrorText(error: any, fallback: string) {
  const code = error?.code || error?.cause?.code;
  if (code === 'ECONNREFUSED') return 'Базата данни не отговаря. Стартирай Postgres и опитай отново.';
  return error?.cause?.message || error?.message || fallback;
}

function money(value: number) {
  if (!Number.isFinite(value)) return '0.00';
  return (Math.round(value * 100) / 100).toFixed(2);
}

async function getTenant() {
  const { tenant, tenantId } = await requireTenant();
  return { ...tenant, id: tenant?.id || tenantId };
}

export async function getInvoices() {
  try {
    const { tenantId } = await requireTenant();
    if (!tenantId) return { success: false, error: 'Липсва Tenant', data: [] as never[] };
    const data = await db.select().from(invoices)
      .where(eq(invoices.tenantId, tenantId))
      .orderBy(desc(invoices.createdAt));
    return { success: true, data };
  } catch (error: any) {
    const detail = dbErrorText(error, 'Фактурите не се заредиха');
    console.error('[getInvoices]', detail);
    return { success: false, error: detail, data: [] as never[] };
  }
}

export async function getInvoiceWithLines(id: string) {
  try {
    const tenant = await getTenant();
    if (!tenant) return { success: false, error: 'Липсва Tenant', data: null };
    const [invoice] = await db.select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenant.id)));
    if (!invoice) return { success: false, error: 'Не е намерена', data: null };
    const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id));
    return { success: true, data: { ...invoice, lines } };
  } catch (error: any) {
    return { success: false, error: error.message, data: null };
  }
}

export async function getCounterpartiesForSelect() {
  try {
    const tenant = await getTenant();
    if (!tenant) return { success: false, data: [] };
    const data = await db.select().from(counterparties)
      .where(eq(counterparties.tenantId, tenant.id));
    return { success: true, data: data.filter(c => c.isActive) };
  } catch (error: any) {
    return { success: false, data: [] };
  }
}

export async function createInvoice(input: {
  invoiceNumber: string;
  issueDate: string;
  dueDate?: string;
  counterpartyName: string;
  counterpartyEik?: string;
  counterpartyVat?: string;
  counterpartyAddress?: string;
  notes?: string;
  lines: { description: string; quantity: number; unitPrice: number; vatRate: number }[];
}) {
  try {
    const { tenantId } = await requireTenant();
    if (!tenantId) return { success: false, error: 'Липсва Tenant' };
    const { assertCanCreateInvoice } = await import('@/lib/billing/entitlements');
    await assertCanCreateInvoice();

    const computedLines = input.lines.map((line) => {
      const quantity = Number(line.quantity) || 0;
      const unitPrice = Number(line.unitPrice) || 0;
      const vatRate = Number(line.vatRate) || 0;
      const lineNet = Math.round(quantity * unitPrice * 100) / 100;
      const lineVat = Math.round((lineNet * vatRate) / 100 * 100) / 100;
      return {
        description: String(line.description || '').trim(),
        quantity,
        unitPrice,
        vatRate,
        lineNet,
        lineVat,
        lineTotal: lineNet + lineVat,
        skladItemId: (line as { skladItemId?: string | null }).skladItemId || null,
      };
    }).filter((line) => line.description);

    if (computedLines.length === 0) return { success: false, error: 'Добави поне един ред' };

    const netAmount = computedLines.reduce((sum, line) => sum + line.lineNet, 0);
    const vatAmount = computedLines.reduce((sum, line) => sum + line.lineVat, 0);
    const totalAmount = netAmount + vatAmount;
    const name = input.counterpartyName.trim();
    const total = money(totalAmount);

    const invoiceId = await db.transaction(async (tx) => {
      const [invoice] = await tx.insert(invoices).values({
        tenantId,
        invoiceNumber: input.invoiceNumber.trim(),
        type: 'invoice',
        status: 'draft',
        issueDate: input.issueDate,
        dueDate: input.dueDate?.trim() || null,
        clientName: name,
        counterpartyName: name,
        clientAddress: input.counterpartyAddress?.trim() || null,
        counterpartyAddress: input.counterpartyAddress?.trim() || null,
        clientVatNumber: input.counterpartyVat?.trim() || input.counterpartyEik?.trim() || null,
        counterpartyEik: input.counterpartyEik?.trim() || null,
        counterpartyVat: input.counterpartyVat?.trim() || null,
        subtotal: money(netAmount),
        netAmount: money(netAmount),
        amount: money(netAmount),
        vatAmount: money(vatAmount),
        totalAmount: total,
        total,
        notes: input.notes?.trim() || null,
        vatPosted: false,
        items: computedLines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          vatRate: line.vatRate,
          total: line.lineNet,
        })),
      }).returning({ id: invoices.id });

      if (!invoice?.id) throw new Error('Фактурата не беше записана');

      await tx.insert(invoiceLines).values(
        computedLines.map((line) => ({
          invoiceId: invoice.id,
          description: line.description,
          quantity: String(line.quantity),
          unitPrice: money(line.unitPrice),
          vatRate: String(line.vatRate),
          lineNet: money(line.lineNet),
          lineVat: money(line.lineVat),
          lineTotal: money(line.lineTotal),
          skladItemId: line.skladItemId,
        })),
      );

      return invoice.id;
    });

    const [saved] = await db.select({ id: invoices.id }).from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, tenantId)));
    if (!saved) return { success: false, error: 'Фактурата не остана в базата' };

    revalidatePath('/', 'layout');
    return {
      success: true,
      id: invoiceId,
      invoice: {
        id: invoiceId,
        invoiceNumber: input.invoiceNumber.trim(),
        counterpartyName: name,
        clientName: name,
        dueDate: input.dueDate?.trim() || null,
        issueDate: input.issueDate,
        status: 'draft',
        totalAmount: total,
        total,
        netAmount: money(netAmount),
        vatAmount: money(vatAmount),
      },
    };
  } catch (error: any) {
    const detail = dbErrorText(error, 'Фактурата не беше записана');
    console.error('[createInvoice]', detail);
    return { success: false, error: detail };
  }
}

export async function issueInvoice(id: string) {
  try {
    const tenant = await getTenant();
    if (!tenant) return { success: false, error: 'Липсва Tenant' };

    const [invoice] = await db.select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenant.id)));
    if (!invoice) return { success: false, error: 'Не е намерена' };

    const { userId } = await tenantActor();
    await db.update(invoices).set({ status: 'issued' }).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenant.id)));
    await recordWork({ tenantId: tenant.id, userId, action: 'invoice_issued', entityType: 'invoice', entityId: id });
    await ensureAutoJournalForInvoice(id, tenant.id);
    await syncStockFromSalesInvoice(id, tenant.id);

    if (!invoice.vatPosted) {
      const issueDate = invoice.issueDate ? new Date(invoice.issueDate) : new Date();
      const issueDateStr = invoice.issueDate || issueDate.toISOString().split('T')[0];
      await db.insert(vatJournals).values({
        tenantId: tenant.id,
        type: 'sales',
        periodYear: issueDate.getFullYear(),
        periodMonth: issueDate.getMonth() + 1,
        entryDate: issueDateStr,
        invoiceDate: issueDateStr,
        documentNumber: invoice.invoiceNumber,
        invoiceNumber: invoice.invoiceNumber,
        counterpartyName: invoice.counterpartyName,
        counterpartyVat: invoice.counterpartyVat || '',
        netAmount: invoice.netAmount || '0',
        vatRate: 20,
        vatAmount: invoice.vatAmount || '0',
        totalAmount: invoice.totalAmount || invoice.total || '0',
      });
      await db.update(invoices).set({ vatPosted: true }).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenant.id)));
    }

    revalidatePath('/', 'layout');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function markInvoicePaid(id: string) {
  try {
    const tenant = await getTenant();
    if (!tenant) return { success: false, error: 'Липсва Tenant' };
    const { userId } = await tenantActor();
    await db.update(invoices).set({ status: 'paid' }).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenant.id)));
    await recordWork({ tenantId: tenant.id, userId, action: 'invoice_paid', entityType: 'invoice', entityId: id });
    revalidatePath('/', 'layout');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function cancelInvoice(id: string) {
  try {
    const tenant = await getTenant();
    if (!tenant) return { success: false, error: 'Липсва Tenant' };
    await db.update(invoices).set({ status: 'cancelled' }).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenant.id)));
    revalidatePath('/', 'layout');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function listInvoiceBankMoves() {
  try {
    const { tenantId } = await requireTenant();
    const accounts = await db.select({ id: bankAccounts.id }).from(bankAccounts).where(eq(bankAccounts.tenantId, tenantId));
    const ids = accounts.map((row) => row.id);
    if (ids.length === 0) return { success: true as const, data: [] as { id: string; label: string }[] };

    const rows = await db.select({
      id: bankTransactions.id,
      amount: bankTransactions.amount,
      date: bankTransactions.date,
      description: bankTransactions.description,
      counterpartyName: bankTransactions.counterpartyName,
    }).from(bankTransactions)
      .where(and(
        inArray(bankTransactions.accountId, ids),
        isNull(bankTransactions.matchedInvoiceId),
        or(eq(bankTransactions.isReconciled, false), isNull(bankTransactions.isReconciled)),
      ))
      .orderBy(desc(bankTransactions.date))
      .limit(20);

    return {
      success: true as const,
      data: rows.map((row) => {
        const amount = Number(row.amount || 0);
        const money = Number.isFinite(amount)
          ? amount.toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : row.amount;
        const when = row.date ? new Date(row.date).toLocaleDateString('bg-BG') : 'без дата';
        const who = (row.counterpartyName || row.description || 'Движение').slice(0, 40);
        return { id: row.id, label: `${when} · ${who} · ${money} €` };
      }),
    };
  } catch (error) {
    console.error('[list-invoice-bank-moves]', error);
    return { success: false as const, error: 'Движенията не се заредиха.', data: [] as { id: string; label: string }[] };
  }
}

export async function linkInvoiceToBankMove(invoiceId: string, transactionId: string) {
  try {
    const { tenantId } = await requireTenant();
    const id = parseUuidParam(invoiceId);
    const txId = parseUuidParam(transactionId);
    if (!id || !txId) return { success: false as const, error: 'Избери движение.' };

    const [invoice] = await db.select({
      id: invoices.id,
      matchedTransactionId: invoices.matchedTransactionId,
    }).from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId)))
      .limit(1);
    if (!invoice) return { success: false as const, error: 'Фактурата не е от този акаунт.' };
    if (invoice.matchedTransactionId) {
      return { success: true as const, already: true, transactionId: invoice.matchedTransactionId };
    }

    const [move] = await db.select({
      id: bankTransactions.id,
      matchedInvoiceId: bankTransactions.matchedInvoiceId,
    }).from(bankTransactions)
      .innerJoin(bankAccounts, eq(bankTransactions.accountId, bankAccounts.id))
      .where(and(
        eq(bankTransactions.id, txId),
        eq(bankAccounts.tenantId, tenantId),
        isNull(bankTransactions.matchedInvoiceId),
      ))
      .limit(1);
    if (!move) return { success: false as const, error: 'Движението не е от този акаунт.' };

    await db.transaction(async (tx) => {
      await tx.update(invoices)
        .set({ matchedTransactionId: move.id })
        .where(and(eq(invoices.id, invoice.id), eq(invoices.tenantId, tenantId)));
      await tx.update(bankTransactions)
        .set({
          matchedInvoiceId: invoice.id,
          matchStatus: 'confirmed',
          isReconciled: true,
          reviewRequired: false,
        })
        .where(eq(bankTransactions.id, move.id));
    });

    revalidatePath('/', 'layout');
    return { success: true as const, already: false, transactionId: move.id };
  } catch (error) {
    console.error('[link-invoice-bank]', error);
    return { success: false as const, error: 'Фактурата не беше свързана.' };
  }
}

export async function createInvoiceTask(invoiceId: string) {
  try {
    const { tenantId } = await requireTenant();
    const id = parseUuidParam(invoiceId);
    if (!id) return { success: false as const, error: 'Фактурата не е от този акаунт.' };

    const [invoice] = await db.select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      counterpartyName: invoices.counterpartyName,
      dueDate: invoices.dueDate,
    }).from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId)))
      .limit(1);
    if (!invoice) return { success: false as const, error: 'Фактурата не е от този акаунт.' };

    const [existing] = await db.select({ id: tasks.id }).from(tasks).where(and(
      eq(tasks.tenantId, tenantId),
      eq(tasks.invoiceId, invoice.id),
      eq(tasks.status, 'suggested'),
    )).limit(1);
    if (existing) return { success: true as const, id: existing.id, already: true };

    const number = (invoice.invoiceNumber || '').trim() || 'без номер';
    const due = /^\d{4}-\d{2}-\d{2}$/.test(invoice.dueDate || '') ? invoice.dueDate : null;
    const [created] = await db.insert(tasks).values({
      tenantId,
      invoiceId: invoice.id,
      title: `Прегледай фактура ${number}`.slice(0, 200),
      description: invoice.counterpartyName ? `Фактура към ${invoice.counterpartyName}.` : 'Фактура от списъка.',
      dueDate: due,
      status: 'suggested',
      priority: 'medium',
    }).returning({ id: tasks.id });

    revalidatePath('/', 'layout');
    return { success: true as const, id: created.id, already: false };
  } catch (error) {
    console.error('[create-invoice-task]', error);
    return { success: false as const, error: 'Задачата не беше записана.' };
  }
}

function sameMoney(left: string | null | undefined, right: string | null | undefined) {
  const a = Number(left || 0);
  const b = Number(right || 0);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.round(a * 100) === Math.round(b * 100);
}

export async function checkInvoiceDuplicate(invoiceId: string) {
  try {
    const { tenantId } = await requireTenant();
    const id = parseUuidParam(invoiceId);
    if (!id) return { success: false as const, error: 'Фактурата не е от този акаунт.' };

    const [invoice] = await db.select().from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId)))
      .limit(1);
    if (!invoice) return { success: false as const, error: 'Фактурата не е от този акаунт.' };

    const others = await db.select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      counterpartyName: invoices.counterpartyName,
      totalAmount: invoices.totalAmount,
      total: invoices.total,
      issueDate: invoices.issueDate,
      status: invoices.status,
    }).from(invoices).where(and(
      eq(invoices.tenantId, tenantId),
      ne(invoices.id, invoice.id),
    ));

    const number = (invoice.invoiceNumber || '').trim();
    const name = (invoice.counterpartyName || '').trim().toLowerCase();
    const total = invoice.totalAmount || invoice.total || '0';
    const hasAmount = Math.round(Number(total) * 100) !== 0;
    const date = invoice.issueDate || '';

    const matches = others.filter((row) => {
      if (row.status === 'cancelled') return false;
      if (number && (row.invoiceNumber || '').trim() === number) return true;
      if (!hasAmount || !name || !date) return false;
      const otherName = (row.counterpartyName || '').trim().toLowerCase();
      const otherTotal = row.totalAmount || row.total || '0';
      return otherName === name && (row.issueDate || '') === date && sameMoney(total, otherTotal);
    }).slice(0, 5);

    const aiStatus = matches.length > 0
      ? 'duplicate_suspected'
      : (invoice.aiStatus === 'duplicate_suspected' ? null : invoice.aiStatus);

    if (aiStatus !== invoice.aiStatus) {
      await db.update(invoices)
        .set({ aiStatus })
        .where(and(eq(invoices.id, invoice.id), eq(invoices.tenantId, tenantId)));
    }

    return {
      success: true as const,
      aiStatus,
      matches: matches.map((row) => ({ id: row.id, invoiceNumber: row.invoiceNumber })),
    };
  } catch (error) {
    console.error('[check-invoice-duplicate]', error);
    return { success: false as const, error: 'Проверката не мина.' };
  }
}

export async function markInvoiceReviewed(invoiceId: string) {
  try {
    const { tenantId, userId } = await tenantActor();
    const id = parseUuidParam(invoiceId);
    if (!id) return { success: false as const, error: 'Фактурата не е от този акаунт.' };

    const [invoice] = await db.update(invoices)
      .set({ aiStatus: 'reviewed', reviewStatus: 'reviewed', updatedAt: new Date() })
      .where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId)))
      .returning({ id: invoices.id });
    if (!invoice) return { success: false as const, error: 'Фактурата не е от този акаунт.' };

    await db.update(aiInboxItems).set({ status: 'resolved', updatedAt: new Date() }).where(and(
      eq(aiInboxItems.tenantId, tenantId),
      eq(aiInboxItems.sourceType, 'invoice'),
      eq(aiInboxItems.sourceId, invoice.id),
      eq(aiInboxItems.status, 'open'),
    ));
    await recordWork({ tenantId, userId, action: 'invoice_reviewed', entityType: 'invoice', entityId: invoice.id });
    revalidatePath('/', 'layout');
    return { success: true as const, aiStatus: 'reviewed' as const };
  } catch (error) {
    console.error('[mark-invoice-reviewed]', error);
    return { success: false as const, error: 'Прегледът не беше записан.' };
  }
}
