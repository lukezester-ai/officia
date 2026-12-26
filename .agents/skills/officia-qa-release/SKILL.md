---
name: officia-qa-release
description: >-
  Чеклист и команди за пълна проверка на качеството, тестове (Jest, RLS, Playwright),
  build и безопасен Git commit/push в Officia. Използвай преди commit, push, PR или деплой.
---

# Проверка на качеството, тестове и публикуване в Officia

## Задължителни проверки преди commit / push

1. **Провери състоянието на Git (особено за незавършен rebase или конфликти):**
   ```powershell
   git status --branch
   ```
   - Увери се, че си на конкретен клон (напр. `main`), а не в `detached HEAD`, и няма неразрешени конфликти (`UU`, `DU`) или активен `interactive rebase`.
   - Провери да не се комитват `.env.local`, временни логове или чувствителни файлове.

2. **Изпълни локалните проверки (същите като `.github/workflows/ci.yml`):**
   ```powershell
   npm run lint
   npm run typecheck
   npm test -- --runInBand
   npm run test:rls
   npm run build
   ```
   *(На Windows PowerShell 5.1 не използвай `&&`; изпълнявай командите поотделно или със `;` и проверка на `$LASTEXITCODE`.)*

3. **E2E тестове (при промени по счетоводен поток или UI):**
   - Прегледай `tests/e2e/accounting-workflow.spec.ts`.

4. **Проверка на миграциите при деплой:**
   - В `render.yaml` стартът е `npm run db:migrate && npm start`.
   - Ако има нови промени в схемата, потвърди че има съответна номерирана миграция `00XX_*.sql` в `drizzle/migrations/`.

## Избягване на блокиране при Git команди в автоматизирана среда

- При `git rebase --continue` задай `GIT_EDITOR=true` (в PowerShell: `$env:GIT_EDITOR='true'; git rebase --continue`), за да не отваря интерактивен Vim редактор.
- При `git commit` винаги подавай `-m "..."`, за да не чака редактор.
