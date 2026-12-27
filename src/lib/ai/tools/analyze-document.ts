import { tool } from 'ai';
import { z } from 'zod';
import { db } from '@/lib/db/db';
import { documents } from '@/lib/db/schema/documents';
import { and, eq } from 'drizzle-orm';
import { requireTenant } from '@/lib/auth/get-tenant';
import { isUuid } from '@/lib/utils/ids';

export const analyzeDocumentTool = tool({
  description: 'Анализира качен документ (фактура, касова бележка) и извлича данни от него',
  inputSchema: z.object({
    documentId: z.string().describe('ID на документа, качен в системата'),
    documentType: z.enum(['invoice', 'receipt', 'contract', 'other']).describe('Предполагаем тип на документа'),
  }),
  execute: async ({ documentId, documentType }: { documentId: string; documentType: string }) => {
    if (!isUuid(documentId)) {
      return { success: false, message: 'Невалиден идентификатор на документ.' };
    }
    const { tenantId } = await requireTenant();
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.tenantId, tenantId)))
      .limit(1);
    if (!doc) {
      return {
        success: false,
        message: `Документ ${documentId} не е намерен.`,
      };
    }

    const metadata = doc.metadata && typeof doc.metadata === 'object' ? doc.metadata : null;
    if (!doc.contentExtracted && !metadata) {
      return {
        success: false,
        documentId,
        documentType,
        message: 'Документът няма извлечен текст. Стартирайте OCR върху файла, преди анализ.',
      };
    }

    return {
      success: true,
      documentId,
      documentType: documentType || doc.type,
      extractedData: metadata || { text: doc.contentExtracted },
      summary: doc.aiSummary || null,
      message: 'Извлечени са реалните данни от документа.',
    };
  },
});
