<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Правила за проекта Officia

- **Обхват (Officia 1.5):** Преди нови функции проверявай `OFFICIA_1_5_SCOPE.md`. Не добавяй тежък enterprise workflow engine, пълен HR overhaul или множество излишни AI агенти.
- **Сигурност и RLS:** Спазвай `SECURITY.md`. Всяка защитена заявка минава през `Clerk → requireTenant() / requireApiSession() → PostgreSQL RLS → заявка`.
- **Език:** Потребителският интерфейс по подразбиране е на български (`/bg`), а отговорите и коментарите за бизнес логиката се пишат ясно на български.

## Локални умения (Skills) в `.agents/skills/`

- `officia-security-rls` — сигурност, мулти-тенант RLS, роли в PostgreSQL, Clerk и Stripe защити.
- `officia-db-migrations` — Drizzle схеми, номерирани SQL миграции (`00XX_*.sql`), индекси и RLS.
- `officia-bg-accounting-nap` — българско счетоводство, ДДС, НАП XML, UBL 2.1 е-фактури, ТРЗ и банково равняване.
- `officia-ai-workflows` — Vercel AI SDK v6, `/api/ai/*` защити, OCR, AI Inbox и регистър на инструментите.
- `officia-nextjs-performance` — Next.js 16 / React 19 производителност, изолация на Clerk и GPU анимации.
- `officia-qa-release` — чеклист за `lint`, `typecheck`, `test`, `test:rls`, `build` и безопасен Git поток.
- `ui-ux-pro-max` / `magicpath` — дизайн система (`design-system/officia/MASTER.md`) и UI компоненти.

