'use server';

import { getServiceDb } from '@/lib/db/db';
import { tenants } from '@/lib/db/schema/tenants';
import { documents } from '@/lib/db/schema/documents';
import { aiInboxItems } from '@/lib/db/schema/ai_inbox';
import { parseUuidParam } from '@/lib/utils/ids';
import { eq } from 'drizzle-orm';

/**
 * Взима базово инфо за фирмата (за публичния портал)
 */
export async function getPublicTenantInfo(tenantIdParam: string) {
  try {
    const tenantId = parseUuidParam(tenantIdParam);
    if (!tenantId) return { success: false, error: 'Фирмата не е намерена.' };

    const serviceDb = getServiceDb();
    const records = await serviceDb
      .select({ name: tenants.name, bulstat: tenants.bulstat })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!records || records.length === 0) return { success: false, error: 'Фирмата не е намерена.' };

    return { success: true, data: records[0] };
  } catch (error: unknown) {
    console.error('[Vendor Public Info Error]', error);
    return { success: false, error: 'Грешка при зареждане на данните.' };
  }
}

/**
 * Обработва качения файл от външен доставчик
 * и създава запис в documents и ai_inbox_items за преглед от счетоводителя.
 */
export async function submitVendorDocument(tenantIdParam: string, fileName: string, _fileType: string, _base64Data?: string) {
  try {
    const tenantId = parseUuidParam(tenantIdParam);
    if (!tenantId) {
      return { success: false, error: 'Невалиден идентификатор на фирма.' };
    }

    const cleanFileName = String(fileName ?? '').trim().slice(0, 255);
    if (!cleanFileName) {
      return { success: false, error: 'Липсва име на файл.' };
    }

    const serviceDb = getServiceDb();
    const [tenant] = await serviceDb
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) {
      return { success: false, error: 'Фирмата не е намерена.' };
    }

    // 1. Създаваме запис в таблицата Documents
    const [newDoc] = await serviceDb.insert(documents).values({
      tenantId,
      title: cleanFileName,
      type: 'invoice', // приемаме, че доставчикът качва фактура
      status: 'pending_analysis',
      aiStatus: 'needs_review',
    }).returning();

    // 2. Създаваме Alert / Ticket в AI Inbox-а, за да види счетоводителят, че има нов документ
    await serviceDb.insert(aiInboxItems).values({
      tenantId,
      type: 'vendor_upload',
      sourceType: 'document',
      sourceId: newDoc.id,
      title: 'Нова фактура от доставчик',
      description: `Получен е нов документ: ${cleanFileName}. Изчаква AI сканиране (OCR).`,
      priority: 'normal',
      status: 'open',
    });

    return { success: true, documentId: newDoc.id };
  } catch (error: unknown) {
    console.error('[Vendor Upload Error]', error);
    return { success: false, error: 'Документът не беше изпратен. Опитайте отново.' };
  }
}
