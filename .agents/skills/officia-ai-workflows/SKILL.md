---
name: officia-ai-workflows
description: >-
  Архитектура и защити за AI асистента, Vercel AI SDK v6, инструментите в регистъра,
  OCR разпознаването, AI Inbox и банковото съвпадение в Officia. Използвай при добавяне
  на AI инструменти, промяна в /api/ai/* маршрути, OCR екстракции или RAG подсказки.
---

# AI потоци, OCR и AI Inbox в Officia

Проектът използва Vercel AI SDK (`ai` v6, `@ai-sdk/anthropic`, `@ai-sdk/openai`) и Google Cloud Vision за OCR.

## Карта на AI модулите

- **API маршрути:** `src/app/api/ai/` (`chat`, `ocr`, `document-chat`, `match`, `approvals`, `accounting`, `clean`, `deepgram`, `transcribe`, `tools`, `webhook`)
- **Регистър на инструменти:** `src/lib/ai/tools/registry.ts` (динамично зареждане на 16 инструмента — `createInvoice`, `bankMatch`, `generateVat`, `processInbox`, `checkNraStatus` и др.)
- **RAG за данъчни закони:** `src/lib/ai/rag/tax-rag.ts` (`findRelevantTaxLaws`, `buildRagSystemPrompt`)
- **OCR и извличане на данни:** `src/lib/ai/agents/ocr.ts`, `src/lib/db/schema/document_extractions.ts`, `src/lib/db/schema/ai_inbox.ts`
- **Съвпадения:** `src/lib/matching/bank-match.ts`, `src/lib/matching/auto-close.ts`

## Задължителни защити за всеки `/api/ai/*` маршрут

Спазвай модела от `src/app/api/ai/chat/route.ts` и `SECURITY.md`:

1. Генерирай `const requestId = crypto.randomUUID();` в началото на заявката.
2. Провери размера на тялото с `rejectOversizedRequest(req, MAX_BODY_BYTES)` (`src/lib/api/security.ts`).
3. Изисквай сесия чрез `requireApiSession()` (`src/lib/auth/api-guard.ts`) — с изключение на `/api/ai/webhook`, който проверява `AI_WEBHOOK_SECRET`.
4. Провери достъпа до модула с `await moduleDeniedResponse('ai')` (`src/lib/billing/entitlements.ts`).
5. Приложи rate limit чрез `consumeRateLimit(\`ai-<route>:${ctx.tenantId}\`, limit)` (`src/lib/api/rate-limit.ts`).
6. Ограничавай броя и дължината на съобщенията и подавай `abortSignal: AbortSignal.timeout(...)` към AI заявките.
7. При Anthropic модели гарантирай, че първото съобщение в масива е с `role: 'user'` (премахвай начални UI поздрави).
8. Връщай грешки към клиента **само** чрез `publicClientError(status, message, requestId)` — никога сурови stack traces или отговори от провайдъра.

## Добавяне на нов AI инструмент

1. Създай нов файл в `src/lib/ai/tools/<име>.ts` с фабрична функция `build<Име>Tool(...)`.
2. Регистрирай го с lazy `import(...)` в `src/lib/ai/tools/registry.ts`, за да не се товарят всички инструменти при стартиране.
3. Всеки инструмент трябва да работи в контекста на текущия `tenantId` и да спазва `OFFICIA_1_5_SCOPE.md` (1–2 основни оркестратора, без раздуване на множество отделни агенти).

## Проверка след промени

```bash
npm run typecheck
npm run lint
```
