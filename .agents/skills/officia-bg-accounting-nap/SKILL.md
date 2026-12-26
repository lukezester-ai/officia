---
name: officia-bg-accounting-nap
description: >-
  Правила и архитектура за българското счетоводство, ДДС дневници, декларации по ЗДДС,
  НАП интеграция, UBL 2.1 е-фактури (EN 16931), ТРЗ/заплати и банково равняване в Officia.
  Използвай при работа по фактури, ДДС, НАП XML експорт, счетоводни статии, ТРЗ,
  банкови трансакции или финансови отчети.
---

# Българско счетоводство, ДДС, НАП и е-фактури в Officia

Този skill обединява доменните модули и ограничения за българското законодателство в проекта.

## Карта на модулите

- **ДДС и НАП:**
  - `src/lib/tax/vat_calculator.ts`, `src/lib/tax/vat-period.ts`, `src/lib/tax/vat_report.ts`
  - `src/lib/tax/nra_api.ts`, `src/lib/tax/digital_signature.ts`, `src/lib/nap/encryption.ts`
  - API: `src/app/api/taxes/dds/`, `src/app/api/taxes/dds/xml/`, `src/app/api/accounting/vat-export/`, `src/app/api/nap/`
- **Електронни фактури (UBL 2.1 / EN 16931):**
  - `src/lib/e-invoice/ubl-generator.ts`, `validator.ts`, `generator.ts`, `receive.ts`, `send-to-nap.ts`
  - API: `src/app/api/invoices/[id]/send-to-nap/`
- **Фактури, суми и счетоводни статии:**
  - `src/lib/utils/invoice-amount.ts` — единни помощни функции за суми
  - `src/lib/db/schema/invoices.ts`, `purchase-invoices.ts`, `journal_entries.ts`, `vat_journals.ts`, `fiscal_periods.ts`, `account_plan.ts`
  - `src/lib/reports/financial_statements.ts`, `invoice-snapshot.ts`, `exporter.ts`, `auditor_stamp.ts`
- **Банково равняване и платежни файлове:**
  - `src/lib/banking/iban.ts`, `payment-reconciliation.ts`, `payment-file.ts`, `payroll-batch-export.ts`, `gocardless.ts`
  - `src/lib/matching/bank-match.ts`, `auto-close.ts`
- **ТРЗ и заплати:**
  - `src/lib/payroll/calculator.ts`, `rates.ts`, `declarations.ts`

## Задължителни правила

1. **Заключени периоди и неизменяемост:**
   - Не позволявай промени по счетоводни записи или ДДС дневници в приключен фискален период (`fiscal_periods`) и спазвай правилата в `src/lib/db/immutable.ts`.
   - При промени по фактури или статии запазвай счетоводния баланс (Дебит = Кредит).
2. **Точност на суми и ДДС:**
   - Закръгляй суми до 2 знака след десетичната запетая при изход (XML, PDF, UBL) и проверявай `netAmount + vatAmount === payableAmount`.
   - Всички XML текстове в UBL/НАП генераторите трябва да се екранират (`<`, `>`, `&`, `'`, `"`).
   - Следи за кодировката на НАП файловете (използва се `iconv-lite`, където НАП изисква Windows-1251).
3. **Данни за фирми и документи:**
   - Задължително валидирай ЕИК/БУЛСТАТ, ДДС номер (`BG...`), IBAN (`src/lib/banking/iban.ts`) и дати на данъчно събитие.
   - Не излагай криптирани НАП сертификати/ключове в логове или клиентски отговори (`src/lib/nap/encryption.ts`).
4. **Обхват за Officia 1.5:**
   - Съобразявай се с `OFFICIA_1_5_SCOPE.md` — оставяй счетоводната логика практична и фокусирана за малкия бизнес (без да въвеждаш тежък enterprise workflow engine или пълен HR overhaul).

## Проверка след промени

```bash
npm test -- --runInBand src/lib/__tests__/accounting-guards.test.ts src/lib/__tests__/declarations.test.ts tests/accounting/balance.test.ts tests/integration/nap-einvoice.test.ts src/lib/reports/invoice-snapshot.test.ts
```
