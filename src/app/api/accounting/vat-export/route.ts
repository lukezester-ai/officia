import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db/db';
import { vatJournals } from '@/lib/db/schema/vat_journals';
import { requireTenant } from '@/lib/auth/get-tenant';
import { moduleDeniedResponse } from '@/lib/billing/entitlements';
import { generateNapExportArchive, type VatRecord } from '@/lib/accounting/nap-export';
import { and, eq } from 'drizzle-orm';

export async function GET(req: NextRequest) {
  try {
    const { tenantId, tenant } = await requireTenant();
    const denied = await moduleDeniedResponse('vatZip');
    if (denied) return denied;

    const searchParams = req.nextUrl.searchParams;
    const yearStr = searchParams.get('year');
    const monthStr = searchParams.get('month');

    if (!yearStr || !monthStr) {
      return new NextResponse('Year and month are required', { status: 400 });
    }

    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);

    if (isNaN(year) || isNaN(month) || year < 2000 || year > 2100 || month < 1 || month > 12) {
      return new NextResponse('Invalid year or month', { status: 400 });
    }

    // Взимаме всички ДДС записи за съответния месец
    const rows = await db
      .select()
      .from(vatJournals)
      .where(
        and(
          eq(vatJournals.tenantId, tenantId),
          eq(vatJournals.periodYear, year),
          eq(vatJournals.periodMonth, month),
        ),
      );

    const records: VatRecord[] = rows.map((r) => ({
      id: r.id,
      type: r.type === 'purchases' ? 'purchases' : 'sales',
      periodYear: r.periodYear,
      periodMonth: r.periodMonth,
      entryDate: r.entryDate,
      documentNumber: r.documentNumber || '',
      counterpartyName: r.counterpartyName || '',
      counterpartyVat: r.counterpartyVat || '',
      invoiceNumber: r.invoiceNumber || '',
      invoiceDate: r.invoiceDate || '',
      netAmount: Number(r.netAmount ?? 0) || 0,
      vatAmount: Number(r.vatAmount ?? 0) || 0,
      totalAmount: Number(r.totalAmount ?? 0) || 0,
      vatRate: Number(r.vatRate ?? 20),
    }));

    const companyVat = tenant?.vatNumber || tenant?.vat_number || tenant?.bulstat || 'BG000000000';

    // Генерираме ZIP архива (Buffer)
    const zipBuffer = await generateNapExportArchive(records, companyVat, year, month);
    const filename = `NAP_VAT_${year}_${String(month).padStart(2, '0')}.zip`;

    return new NextResponse(zipBuffer as any, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error: unknown) {
    console.error('[VAT_EXPORT_ERROR]', error);
    const message = error instanceof Error ? error.message : '';
    if (message === 'Not authenticated' || message.includes('tenant')) {
      return new NextResponse('Unauthorized', { status: 401 });
    }
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}
