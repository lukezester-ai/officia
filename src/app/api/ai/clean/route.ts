import { NextResponse } from 'next/server';
import { runSystemCleanup } from '@/lib/ai/agents/cleaner';
import { requireBearerSecret } from '@/lib/api/security';

export async function POST(req: Request) {
  try {
    const unauthorized = requireBearerSecret(req, process.env.CRON_SECRET);
    if (unauthorized) return unauthorized;

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json({ error: 'AI услугата не е конфигурирана' }, { status: 503 });
    }

    const result = await runSystemCleanup();

    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error('[api/ai/clean]', error);
    return NextResponse.json({ error: 'Failed to run cleanup' }, { status: 500 });
  }
}
