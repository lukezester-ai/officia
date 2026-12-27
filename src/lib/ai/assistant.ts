import { anthropic } from '@ai-sdk/anthropic';
import { generateText, stepCountIs } from 'ai';

import { buildCreateInvoiceTool } from './tools/create-invoice';
import { buildBankMatchTool } from './tools/bank-match';

export async function runAIAssistant(
  userMessage: string,
  tenantId: string,
  userId: string,
  conversationHistory: any[] = [],
) {
  const tools = {
    createInvoice: buildCreateInvoiceTool(tenantId, userId),
    bankMatch: buildBankMatchTool(tenantId),
  };

  const context = `Ти си Officia AI – интелигентен офис асистент за български фирми.
Бъди полезен, точен и професионален. Отговаряй винаги на български език.
Ако потребителят иска да създаде фактура, събери нужната информация (клиент, артикули, цени) и използвай инструмента createInvoice.
Текуща дата: ${new Date().toISOString()}`;

  const safeHistory = conversationHistory.filter(
    (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0,
  );
  while (safeHistory.length > 0 && safeHistory[0].role !== 'user') {
    safeHistory.shift();
  }

  try {
    const model = (process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5') as any;
    const result = await generateText({
      model: anthropic(model),
      system: context,
      messages: [
        ...safeHistory,
        { role: 'user', content: userMessage },
      ],
      tools,
      stopWhen: stepCountIs(5),
    });

    return {
      response: result.text,
      toolCalls: result.toolCalls,
    };
  } catch (error: any) {
    console.error('AI Assistant Error:', error);
    throw error;
  }
}
