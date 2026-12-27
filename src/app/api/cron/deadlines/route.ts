import { NextResponse } from 'next/server';
import { runStatutoryDeadlineCronEngine } from '@/lib/calendar/deadline-rule-engine';
import { runMonthlyDepreciation } from '@/lib/accounting/depreciation-engine';
import { runCurrencyRevaluation } from '@/lib/accounting/revaluation-engine';
import { runAIWatchdog } from '@/lib/ai/watchdog-engine';
import { requireBearerSecret } from '@/lib/api/security';
import { getServiceDb } from '@/lib/db/db';
import { createRlsStore, rlsAls } from '@/lib/db/rls-session';
import { isUuid } from '@/lib/utils/ids';

/**
 * ТИКЕТ 6, ЕПИК 2, ЕПИК 3 и WATCHDOG: Cron API Endpoint за дедлайни, амортизации, преоценка и надзор.
 * Извиква се от Vercel Cron или външен таймер веднъж дневно / при влизане.
 */
export async function GET(req: Request) {
  try {
    const unauthorized = requireBearerSecret(req, process.env.CRON_SECRET);
    if (unauthorized) return unauthorized;
    const url = new URL(req.url);
    const tenantIdParam = url.searchParams.get('tenantId');
    if (tenantIdParam && !isUuid(tenantIdParam)) {
      return NextResponse.json({ success: false, error: 'Invalid tenantId' }, { status: 400 });
    }
    const tenantId = tenantIdParam || undefined;

    const serviceStore = createRlsStore();
    serviceStore.db = getServiceDb();

    const payload = await rlsAls.run(serviceStore, async () => {
      // 0. AI Watchdog (Надзорник) - сканира за аномалии
      let watchdogResult = null;
      if (tenantId) {
        watchdogResult = await runAIWatchdog(tenantId);
      }

      // 1. Проверка за нормативни срокове (ДДС, Осигуровки)
      const deadlineResult = await runStatutoryDeadlineCronEngine(tenantId);

      // 2. Проверка дали днес е последният ден от месеца за Амортизации и Преоценка
      const now = new Date();
      const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

      let depreciationResult = null;
      let revaluationResult = null;

      if (now.getDate() === lastDayOfMonth && tenantId) {
        const monthStr = String(now.getMonth() + 1).padStart(2, '0');
        const yearStr = String(now.getFullYear());
        depreciationResult = await runMonthlyDepreciation(tenantId, monthStr, yearStr);
        revaluationResult = await runCurrencyRevaluation(tenantId, monthStr, yearStr);
      }

      return {
        watchdog: watchdogResult,
        deadlines: deadlineResult,
        depreciations: depreciationResult,
        revaluations: revaluationResult,
      };
    });

    return NextResponse.json(payload);
  } catch (error: unknown) {
    console.error('[api/cron/deadlines]', error);
    return NextResponse.json({ success: false, error: 'Cron execution failed' }, { status: 500 });
  }
}
