---
name: officia-db-migrations
description: >-
  Процедура за промени в Drizzle схемите, генериране и прилагане на SQL миграции,
  индекси и RLS правила в Officia. Използвай при добавяне или редакция на таблици
  в src/lib/db/schema/, писане на SQL миграции в drizzle/migrations/ или промени в render.yaml.
---

# Drizzle схеми и SQL миграции в Officia

Проектът използва PostgreSQL с Drizzle ORM (`src/lib/db/schema/`) и собствен механизъм за автоматично прилагане на миграции при старт (`render.yaml` изпълнява `npm run db:migrate && npm start`).

## Критично правило за имената на миграциите

Скриптът `scripts/apply-sql-migrations.mjs` прилага **само** файлове в `drizzle/migrations/`, които отговарят на шаблона:

```text
00XX_kratko_opisanie.sql   (regex: /^00(?:1[4-9]|[2-9]\d)_.*\.sql$/)
```

- Файлове с дати или други имена (напр. `2024-02-01-...sql`) **няма да бъдат изпълнени** от `npm run db:migrate`.
- Преди да създадеш нова миграция, провери последния номер в `drizzle/migrations/` (напр. `0026_tenant_bootstrap.sql` → следващата е `0027_...sql`).
- Приложените миграции се записват в таблица `officia_sql_migrations`.

## Стъпки при промяна на базата данни

1. **Промени или добави Drizzle схема** в `src/lib/db/schema/<име>.ts` и я експортирай в `src/lib/db/schema/index.ts`.
   - За всички фирмени данни добави `tenantId` (`tenant_id`) с референция към `tenants.id`.
2. **Създай идемпотентна SQL миграция** в `drizzle/migrations/00XX_<описание>.sql`:
   - Използвай `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`.
   - Ако добавяш нова таблица, включи активиране на RLS (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`) и съответната политика по `current_setting('app.current_tenant_id', true)`.
   - Запази ролевите права (`GRANT SELECT, INSERT, UPDATE, DELETE ...`) съвместими с `src/lib/db/roles.sql`.
3. **Синхронизирай спомагателните SQL файлове**, ако е нужно:
   - `src/lib/db/rls.sql` — централен списък на RLS политиките.
   - `src/lib/db/indexes.sql` — индекси за производителност.
4. **Не смесвай ролите:**
   - `scripts/apply-sql-migrations.mjs` използва `DATABASE_MIGRATE_URL` (или `DATABASE_URL` локално).
   - В production `DATABASE_MIGRATE_URL` трябва да е различна от `DATABASE_URL` (виж `SECURITY.md`).

## Проверка след промени

```bash
npm run typecheck
npm run test:rls
```

Ако имаш локален PostgreSQL, тествай прилагането с:

```bash
npm run db:migrate
```

Увери се, че при повторно пускане `npm run db:migrate` завършва чисто без грешки (идемпотентност).
