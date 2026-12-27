import { NextResponse } from 'next/server';
import { AccountingAnalyzer } from '@/ai/accounting-analyzer';
import { requireApiSession, publicClientError } from '@/lib/auth/api-guard';
import { rejectOversizedRequest } from '@/lib/api/security';
import { consumeRateLimit } from '@/lib/api/rate-limit';
import { moduleDeniedResponse } from '@/lib/billing/entitlements';

const MAX_BODY_BYTES = 64_000;
const MAX_REQUESTS_PER_WINDOW = 20;

export async function POST(req: Request) {
  const requestId = crypto.randomUUID();
  try {
    const oversized = rejectOversizedRequest(req, MAX_BODY_BYTES);
    if (oversized) return oversized;

    const { ctx, response } = await requireApiSession();
    if (response || !ctx) return response!;

    const denied = await moduleDeniedResponse('ai');
    if (denied) return denied;

    const hit = consumeRateLimit(`ai-accounting:${ctx.tenantId}`, MAX_REQUESTS_PER_WINDOW);
    if (!hit.ok) {
      return publicClientError(429, 'Твърде много заявки. Опитайте след малко.', requestId);
    }

    const body = await req.json().catch(() => null);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';

    if (!text) {
      return publicClientError(400, 'Missing or invalid text', requestId);
    }

    const analysis = await AccountingAnalyzer.analyzeText(text);

    return NextResponse.json(analysis);
  } catch (error) {
    console.error('[api/ai/accounting]', requestId, error);
    return publicClientError(500, 'AI анализът не успя', requestId);
  }
}
