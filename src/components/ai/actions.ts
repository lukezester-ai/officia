'use server';

import { requireTenant } from '@/lib/auth/get-tenant';
import { requireModule } from '@/lib/billing/entitlements';
import { runAIAssistant } from '@/lib/ai/assistant';

export async function askAssistant(query: string) {
  try {
    const trimmed = typeof query === 'string' ? query.trim() : '';
    if (!trimmed) {
      return 'Моля, въведете въпрос.';
    }

    await requireModule('ai');
    const { tenantId, userId } = await requireTenant();

    const res = await runAIAssistant(trimmed, tenantId, userId, []);
    return res.response;
  } catch (error: unknown) {
    console.error('AI Error:', error);
    const msg = error instanceof Error ? error.message : '';
    if (msg === 'Not authenticated') {
      return 'Моля, влезте в профила си, за да използвате Асистента.';
    }
    return 'Извинете, възникна грешка при връзката с AI Асистента.';
  }
}
