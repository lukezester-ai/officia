import { NextResponse } from 'next/server';
import { requireApiSession } from '@/lib/auth/api-guard';
import { aiAutomationRegistry } from '@/lib/ai/automation/registry';

export async function GET() {
  try {
    const { ctx, response } = await requireApiSession();
    if (response || !ctx) return response!;

    return NextResponse.json(aiAutomationRegistry);
  } catch (error) {
    console.error('Error fetching AI automation registry:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
