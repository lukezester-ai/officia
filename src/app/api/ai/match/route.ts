import { NextResponse } from 'next/server';
import { matchTransactionWithAI, Transaction, Candidate } from '@/lib/ai/agents/matcher';
import { requireApiSession, publicClientError } from '@/lib/auth/api-guard';
import { rejectOversizedRequest } from '@/lib/api/security';
import { consumeRateLimit } from '@/lib/api/rate-limit';
import { moduleDeniedResponse } from '@/lib/billing/entitlements';

const MAX_BODY_BYTES = 128_000;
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

    const hit = consumeRateLimit(`ai-match:${ctx.tenantId}`, MAX_REQUESTS_PER_WINDOW);
    if (!hit.ok) {
      return publicClientError(429, 'Твърде много заявки. Опитайте след малко.', requestId);
    }

    const body = await req.json().catch(() => null);
    const { transaction, candidates } = (body ?? {}) as { transaction?: Transaction; candidates?: Candidate[] };

    if (!transaction || !Array.isArray(candidates)) {
      return publicClientError(400, 'Missing transaction or candidates', requestId);
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return publicClientError(503, 'AI услугата не е конфигурирана', requestId);
    }

    const matchResult = await matchTransactionWithAI(transaction, candidates);

    return NextResponse.json(matchResult);
  } catch (error: unknown) {
    console.error('[api/ai/match]', requestId, error);
    return publicClientError(500, 'AI съпоставянето не успя', requestId);
  }
}
