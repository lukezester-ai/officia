import { NextResponse } from 'next/server';
import { requireTenant } from '@/lib/auth/get-tenant';
import { db } from '@/lib/db/db';
import { taxDeclarations } from '@/lib/db/schema/tax_declarations';
import { tenants } from '@/lib/db/schema/tenants';
import { users } from '@/lib/db/schema/users';
import { eq, and } from 'drizzle-orm';
import { cloudKepClient } from '@/lib/accounting/evrotrust-client';
import { napB2GClient } from '@/lib/accounting/nap-b2g-client';

export async function POST(req: Request) {
  try {
    const { tenantId, user } = await requireTenant();
    if (!tenantId) {
      return NextResponse.json({ success: false, error: 'Неоторизиран достъп' }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const period = body?.period;
    const type = body?.type; // e.g. period: "2026-07", type: "vat"

    if (type !== 'vat') {
      return NextResponse.json({ success: false, error: 'Поддържа се само VAT' }, { status: 400 });
    }

    if (typeof period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return NextResponse.json({ success: false, error: 'Невалиден период (очаква се ГГГГ-ММ).' }, { status: 400 });
    }

    const [yearStr, monthStr] = period.split('-');
    const periodYear = parseInt(yearStr, 10);
    const periodMonth = parseInt(monthStr, 10);

    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
    if (!tenant) throw new Error('Фирмата не е намерена');
    if (!tenant.bulstat) {
      return NextResponse.json({ success: false, error: 'Липсва ЕИК/БУЛСТАТ на фирмата.' }, { status: 400 });
    }

    const [signer] = user?.id
      ? await db.select().from(users).where(eq(users.id, user.id)).limit(1)
      : [];
    if (!signer?.phone) {
      return NextResponse.json({ success: false, error: 'Липсва телефон за КЕП подпис на управителя.' }, { status: 400 });
    }

    const xmlContentBase64 = Buffer.from(`<VatDeclaration><Period>${period}</Period></VatDeclaration>`).toString('base64');

    const kepResponse = await cloudKepClient.sendDocumentForSignature(
      xmlContentBase64,
      signer.phone,
      `ДДС Декларация ${period}`
    );

    if (!kepResponse.success) {
      throw new Error('Грешка при комуникация с Evrotrust');
    }

    const signedStatus = await cloudKepClient.checkSignatureStatus(kepResponse.transactionId);

    if (signedStatus.status !== 'signed' || !signedStatus.signedDocumentBase64) {
      throw new Error('Документът не беше подписан от управителя.');
    }

    const napResponse = await napB2GClient.submitVatDeclaration(
      tenantId,
      tenant.bulstat,
      signedStatus.signedDocumentBase64
    );

    if (!napResponse.success) {
      throw new Error('Отказ от НАП: ' + napResponse.error);
    }

    // 5. Записване на успеха в базата (tax_declarations)
    const lastDay = new Date(Date.UTC(periodYear, periodMonth, 0)).getUTCDate();
    const mm = String(periodMonth).padStart(2, '0');
    const startDate = `${periodYear}-${mm}-01`;
    const endDate = `${periodYear}-${mm}-${String(lastDay).padStart(2, '0')}`;

    // Проверяваме дали вече имаме чернова/запис
    const [existing] = await db.select().from(taxDeclarations).where(
      and(
        eq(taxDeclarations.tenantId, tenantId),
        eq(taxDeclarations.periodStart, startDate),
        eq(taxDeclarations.type, 'dds')
      )
    );

    if (existing) {
      await db.update(taxDeclarations).set({
        status: 'submitted',
        submittedAt: new Date(),
        receiptNumber: napResponse.napReceiptNumber,
      }).where(and(eq(taxDeclarations.id, existing.id), eq(taxDeclarations.tenantId, tenantId)));
    } else {
      await db.insert(taxDeclarations).values({
        tenantId,
        type: 'dds',
        periodStart: startDate,
        periodEnd: endDate,
        status: 'submitted',
        data: { generatedFrom: 'b2g_direct' },
        submittedAt: new Date(),
        receiptNumber: napResponse.napReceiptNumber,
      });
    }

    return NextResponse.json({
      success: true,
      receiptNumber: napResponse.napReceiptNumber,
      message: 'Декларацията е подписана и подадена успешно в НАП!'
    });

  } catch (error: unknown) {
    console.error('[Sign and Submit NAP Error]', error);
    return NextResponse.json({ success: false, error: 'Грешка при подписване и подаване към НАП.' }, { status: 500 });
  }
}
