---
name: officia-security-rls
description: >-
  Правила за сигурност, мулти-тенант изолация (PostgreSQL RLS), роли в базата данни,
  Clerk автентикация, API граници и Stripe fail-closed защита в Officia.
  Използвай при всяка промяна на API маршрути, Server Actions, auth/RBAC логика,
  нови таблици в базата данни, Stripe checkout или RLS политики.
---

# Сигурност и RLS изолация в Officia

Officia е мулти-тенант ERP система. Всяка защитена заявка **задължително** следва веригата:

```text
Clerk сесия → requireTenant() / requireApiSession() → PostgreSQL RLS GUCs → SQL заявка
```

Източник на истината: `SECURITY.md`.

## Задължителни правила

1. **Автентикация и проверка на фирмата (tenant):**
   - В private API маршрути (`/api/*`) използвай `requireApiSession()` от `src/lib/auth/api-guard.ts`.
   - В Server Components и Server Actions използвай `requireTenant()` от `src/lib/auth/get-tenant.ts`.
   - Не приемай `tenantId` от тялото на заявката, query параметри или HTTP хедъри — винаги го взимай от контекста на `requireTenant()`.
   - Проверявай модулни права чрез `moduleDeniedResponse(...)` от `src/lib/billing/entitlements.ts`.

2. **Публични API маршрути (строг allow-list):**
   Единствените разрешени публични API пътища (виж `src/lib/auth/public-api.ts`) са:
   - `/api/webhooks/*` (задължителна проверка на подпис — Svix за Clerk, Stripe signature)
   - `/api/health`
   - `/api/cron/*` (задължителен Bearer `CRON_SECRET`)
   - `/api/ai/webhook` (задължителен Bearer `AI_WEBHOOK_SECRET`)
   Всеки друг маршрут е частен и изисква валидна сесия.

3. **PostgreSQL RLS и разделение на ролите:**
   - Приложението се свързва с `DATABASE_URL` (роля с `NOBYPASSRLS`, която НЕ е собственик на таблиците).
   - Миграциите се изпълняват отделно с `DATABASE_MIGRATE_URL` (никога като ролята на приложението в production).
   - `FORCE ROW LEVEL SECURITY` остава изключено според `SECURITY.md`.
   - Всяка нова фирмена таблица трябва да има колона `tenant_id` и съответна RLS политика в `src/lib/db/rls.sql`.
   - Не заобикаляй резервираната RLS сесия (`src/lib/db/rls-session.ts`) и проверката `assertApplicationDbRole()` (`src/lib/db/assert-app-role.ts`).

4. **Плащания (Stripe fail-closed):**
   - `POST /api/stripe/checkout` допуска само `POST`, автентичен tenant, разрешен план, сървърно дефиниран `STRIPE_PRICE_*` и `NEXT_PUBLIC_APP_URL` за success/cancel адреси.
   - Не използвай клиентски `Origin` и не приемай произволни цени от клиента.

5. **Безопасни грешки и тайни:**
   - Към клиента връщай общи съобщения за грешка чрез `publicClientError(status, message, requestId)` — детайлите остават само в сървърните логове.
   - Никога не комитвай `.env.local` или реални ключове.

## Проверка след промени

```bash
npm run test:rls
npm test -- --runInBand src/lib/auth/api-guard.test.ts src/lib/billing/entitlements.test.ts
```

В CI тестовете `tests/integration/rls-role-separation.test.mjs`, `tests/integration/rls-isolation.test.mjs` и `tests/integration/rls-ddl-contract.test.mjs` трябва да минават напълно зелено.
