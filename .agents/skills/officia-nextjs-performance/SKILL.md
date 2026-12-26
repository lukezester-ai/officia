---
name: officia-nextjs-performance
description: >-
  Правила за производителност, Core Web Vitals, размер на JS bundle-а, Next.js 16 / React 19
  оптимизация, Clerk изолация и GPU анимации в Officia. Използвай при оптимизация на PageSpeed,
  работа по публичния landing (/bg), layout файлове, анимации или next.config.ts.
---

# Производителност на Next.js 16 и оптимизация в Officia

Проектът използва Next.js 16.3, React 19, Tailwind CSS v4, `next-intl` и Framer Motion.

## Задължителни правила за Next.js 16

- Преди да ползваш нови или променени Next.js API-та, сверявай документацията в `node_modules/next/dist/docs/` (виж `AGENTS.md`).
- Запази настройките в `next.config.ts`:
  - `experimental.staticGenerationMaxConcurrency: 1` (предпазва от претоварване на PostgreSQL пула при build в Render).
  - `config.cache = false` за webpack (OneDrive дискови ограничения).

## Минимален JavaScript на публичните страници (`/bg`, `/privacy`, `/terms`)

1. **Изолиране на Clerk SDK:**
   - Не обвивай публичния landing (`/bg`) в `<ClerkProvider>` в `src/app/layout.tsx`.
   - Дръж `<ClerkProvider>` само около защитените маршрути (dashboard route-group / auth страниците `/sign-in`, `/sign-up`).
   - Ако на публична страница има login/auth бутон, зареждай го чрез `next/dynamic` с `{ ssr: false }` или използвай обикновен линк към `/sign-in`.
2. **Динамично зареждане на тежки компоненти:**
   - Компоненти под гънката (below-the-fold), мокъпи, графики (`recharts`), PDF/Excel библиотеки (`jspdf`, `exceljs`, `pdf-lib`) и AI асистентът се зареждат динамично (`next/dynamic` или lazy `import()` при действие).
   - Използвай `src/components/LazyMockup.tsx` за тежки интерактивни демо блокове.
3. **Икони:**
   - Импортирай само конкретни икони (или през `src/lib/lucide-react-shim.tsx`) — никога `import * as Icons from 'lucide-react'`.

## Анимации без натоварване на главната нишка

- Запазвай визуалните анимации, но анимирай **само GPU-ускорени свойства**: `transform` (`translate`, `scale`, `rotate`) и `opacity`.
- Избягвай анимиране на `width`, `height`, `top`, `left`, `margin`, `padding` или `box-shadow` на всеки кадър (това причинява non-composited animations и layout thrashing).
- Използвай `next/font/google` (вече настроени `Fira_Sans` и `Fira_Code` в `src/app/layout.tsx`) — не добавяй блокиращи външни `<link>` за шрифтове или синхронни `<script>` тагове в `<head>`.

## Проверка след промени

```bash
npm run build
```

Провери изхода от `next build` за размера на First Load JS на публичните маршрути и тествай `/bg` в Lighthouse / PageSpeed Insights.
