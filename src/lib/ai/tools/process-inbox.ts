import { tool } from 'ai';
import { z } from 'zod';
import { db } from '@/lib/db/db';
import { aiInboxItems } from '@/lib/db/schema/ai_inbox';
import { eq, and } from 'drizzle-orm';

export const buildProcessInboxTool = (tenantId: string) => tool({
  description: 'Преглежда отворените известия в AI Инбокса и изготвя обобщена справка за човешки преглед (без да затваря аларми автоматично).',
  inputSchema: z.object({
    run: z.boolean().optional().describe('Трябва да е true за стартиране'),
  }),
  execute: async () => {
    try {
      const inboxItems = await db
        .select()
        .from(aiInboxItems)
        .where(and(eq(aiInboxItems.tenantId, tenantId), eq(aiInboxItems.status, 'open')));

      if (inboxItems.length === 0) {
        return {
          success: true,
          openCount: 0,
          message: 'Инбоксът е празен. Няма нови известия за преглед.',
        };
      }

      const details = inboxItems.slice(0, 15).map(
        (item) => `- [${item.priority || 'normal'}] ${item.title}${item.description ? ` — ${item.description}` : ''}`,
      );

      return {
        success: true,
        openCount: inboxItems.length,
        message:
          `Открити са ${inboxItems.length} отворени известия, които очакват преглед и потвърждение в AI Инбокса:\n\n` +
          details.join('\n') +
          (inboxItems.length > 15 ? `\n...и още ${inboxItems.length - 15} записа.` : ''),
      };
    } catch (err: any) {
      console.error('AI Inbox Error:', err);
      return { success: false, message: 'Грешка при зареждане на инбокса.' };
    }
  },
});
