import { NextRequest } from 'next/server';

export const runtime = 'nodejs';

import { rejectOversizedRequest } from '@/lib/api/security';
import { consumeRateLimit } from '@/lib/api/rate-limit';
import { requireApiSession, publicClientError } from '@/lib/auth/api-guard';
import { moduleDeniedResponse } from '@/lib/billing/entitlements';

const TRANSCRIBE_LIMIT_PER_MINUTE = 15;

export async function POST(req: NextRequest) {
  const requestId = crypto.randomUUID();
  try {
    const tooLarge = rejectOversizedRequest(req, 25 * 1024 * 1024);
    if (tooLarge) return tooLarge;

    const { ctx, response: authResponse } = await requireApiSession();
    if (authResponse || !ctx) return authResponse!;

    const denied = await moduleDeniedResponse('ai');
    if (denied) return denied;

    const hit = consumeRateLimit(`ai-transcribe:${ctx.tenantId}`, TRANSCRIBE_LIMIT_PER_MINUTE);
    if (!hit.ok) {
      return publicClientError(429, 'Твърде много заявки. Опитайте след малко.', requestId);
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return publicClientError(503, 'Услугата за транскрибиране не е конфигурирана', requestId);
    }

    const incomingForm = await req.formData();
    const file = incomingForm.get('file');

    if (!(file instanceof File)) {
      return publicClientError(400, 'No file provided', requestId);
    }

    const openAiForm = new FormData();
    openAiForm.append('file', file, file.name || 'audio.webm');
    openAiForm.append('model', 'whisper-1');
    openAiForm.append('language', 'bg');
    openAiForm.append('response_format', 'json');

    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: openAiForm,
      signal: AbortSignal.timeout(45_000),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error('[api/ai/transcribe] upstream error', requestId, response.status, payload?.error?.message);
      return publicClientError(502, 'Транскрибирането не успя', requestId);
    }

    return Response.json({ text: payload.text || '' });
  } catch (error) {
    console.error('[api/ai/transcribe]', requestId, error);
    return publicClientError(500, 'Транскрибирането не успя', requestId);
  }
}
