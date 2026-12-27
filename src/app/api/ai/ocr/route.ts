import { NextResponse } from 'next/server';
import { processDocumentImage } from '@/lib/ai/agents/ocr';
import { consumeRateLimit } from '@/lib/api/rate-limit';
import { rejectOversizedRequest } from '@/lib/api/security';
import { requireApiSession, publicClientError } from '@/lib/auth/api-guard';
import { moduleDeniedResponse } from '@/lib/billing/entitlements';

const OCR_LIMIT_PER_MINUTE = 10;

export async function POST(req: Request) {
  const requestId = crypto.randomUUID();
  try {
    const tooLarge = rejectOversizedRequest(req, 10 * 1024 * 1024);
    if (tooLarge) return tooLarge;

    const { ctx, response } = await requireApiSession();
    if (response || !ctx) return response!;

    const denied = await moduleDeniedResponse('ai');
    if (denied) return denied;

    const body = await req.json().catch(() => null);
    const { imageBase64, mimeType } = body ?? {};

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return publicClientError(400, 'No image provided', requestId);
    }

    const hit = consumeRateLimit(`ocr:${ctx.tenantId}`, OCR_LIMIT_PER_MINUTE);
    if (!hit.ok) {
      return publicClientError(429, 'Твърде много заявки за разпознаване. Опитайте след малко.', requestId);
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return publicClientError(503, 'OCR услугата не е конфигурирана', requestId);
    }

    const extractedData = await processDocumentImage(imageBase64, mimeType || 'image/jpeg');

    return NextResponse.json(extractedData);
  } catch (error: unknown) {
    console.error('[api/ai/ocr]', requestId, error);
    return publicClientError(500, 'Неуспешна обработка на документа', requestId);
  }
}
