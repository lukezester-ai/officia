import { NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/api-guard';
import { moduleDeniedResponse } from '@/lib/billing/entitlements';

export async function GET() {
  const { ctx, response } = await requireApiSession();
  if (response || !ctx) return response!;
  const denied = await moduleDeniedResponse('ai');
  if (denied) return denied;

  const deepgramApiKey = process.env.DEEPGRAM_API_KEY?.trim();
  if (!deepgramApiKey) {
    return NextResponse.json({ error: 'Deepgram не е конфигуриран' }, { status: 503 });
  }

  return NextResponse.json(
    { error: 'WebSocket upgrade is not supported on this HTTP route. Use /api/ai/transcribe.' },
    { status: 426, headers: { Upgrade: 'websocket' } },
  );
}
