# Downloaded App Languages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners and crew can pick a language other than English or Spanish; KILN downloads it from a public Supabase Storage folder, checks it, keeps it on the phone, and shows their own screens in it, while everything customers see stays English or Spanish.

**Architecture:** All screen text (main files plus the side text files) is flattened into one English "catalog" of `key → text`. A downloaded language is a flat JSON file of the same keys, checked against that catalog and registered with `i18n-js` at runtime; anything missing falls back to English. The language context splits into `appLang` (screens) and `docLang` (`'en' | 'es'`, for anything that can reach a customer).

**Tech Stack:** Expo SDK 58 / React Native, `i18n-js`, `expo-localization`, `expo-crypto`, `expo-speech-recognition` 58.x, `localStorage` (expo-sqlite install on native), Supabase Storage + Postgres migration + pgTAP, Deno `ai` Edge Function (zod), Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-11-22-downloaded-languages-design.md`

## Global Constraints

- `Lang` stays `'en' | 'es'`. Customer language, the database, documents, pay/quote/change pages, send messages and PDFs never take any other value.
- New type `AppLang = string`: `'en'`, `'es'`, or a downloaded code matching `^[a-z]{2,3}(-[A-Z]{2})?$`.
- Downloaded file limits: whole file under 300 KB (`PACK_MAX_BYTES = 300_000`); each string at most 2,000 characters (`STRING_MAX = 2000`).
- Placeholders `%{name}` in a translated string must match the English string's set exactly, or that string is dropped.
- Plural forms allowed in a pack: `zero`, `one`, `two`, `few`, `many`, `other`, only under keys whose English has `other`.
- Bucket `app-languages`: public read, no write policies, JSON only.
- Manifest `file` names are versioned: `<code>.v<N>.json`. The `sha256` of the downloaded text must match.
- Phone storage keys: `kiln.appLang`, `kiln.docLang`, `kiln.langPack.<code>`, `kiln.langManifest`, `kiln.langCheckedAt`.
- Daily check: at most once per 24 h, only with a connection. An unreachable manifest never switches language; only a language missing from a fetched manifest does.
- Money and dates format with `localeFor(docLang)` (`en-US` / `es-US`).
- Legal pages (`mobile/src/legal/*`) are not part of the catalog and stay English/Spanish.
- Every new string the person sees goes in `en.ts` and `es.ts` (TypeScript checks both have the same keys). No raw errors on screen: use `lib/user-errors.ts`.
- New user-facing copy (exact):
  - `language.other`: "Other" / "Otro"
  - `language.pickTitle`: "Pick a language" / "Elige un idioma"
  - `language.save`: "Save" / "Guardar"
  - `language.downloading`: "Downloading…" / "Descargando…"
  - `language.failed`: "Couldn't download %{language}. Check your connection and try again." / "No se pudo descargar %{language}. Revisa tu conexión e inténtalo de nuevo."
  - `language.offline`: "Connect to the internet to see more languages." / "Conéctate a internet para ver más idiomas."
  - `language.removed`: "%{language} isn't available right now. KILN is back in English." / "%{language} no está disponible por ahora. KILN vuelve a estar en español." (shown in `docLang`'s language: pick the matching sentence)
  - `language.docsIn`: "Customer documents in" / "Documentos para clientes en"
  - `language.docsInHelp`: "Estimates, invoices and messages your customers see." / "Presupuestos, facturas y mensajes que ven tus clientes."
- Ask Rossen before deploying the migration or the `ai` function to the hosted server, and before uploading anything to the hosted bucket.
- Local Supabase may be off to save resources: start it only to run the database tests, then stop it (`Stop KILN.cmd` or `npx supabase stop`).

## Review Focus

1. **Screen text still in English/Spanish after picking another language**, because a screen used `docLang` or a customer's language for its own text. Expect every owner/crew screen in the picked language. Pinned by the guard test in Task 3 and the manual screen sweep in Task 5.
2. **App updated with new keys the published file lacks.** Expect those keys in English, never a raw key like `home.upload`. Pinned in Task 2 (`t` falls back for a key missing from the pack).
3. **Languages with more plural forms (Polish: 1 / 2–4 / 5+).** Expect `few` for 3 and `many` for 5; when the phone lacks `Intl.PluralRules`, use `other`. Pinned in Task 2.
4. **Download fails halfway, hash mismatch, or offline on Save.** Expect the app to stay in the current language with nothing saved. Pinned in Task 2 (`downloadPack` rejects; nothing stored).
5. **Android reports speech locales as `pt_BR` or `pt-br`.** Expect them to match `pt-BR`. Pinned in Task 1 (`hearable`).

---

### Task 1: Catalog, file checker and manifest logic (pure, no React)

**Files:**
- Create: `mobile/src/i18n/catalog.ts`, `mobile/src/i18n/pack-check.ts`, `mobile/src/i18n/pack-logic.ts`
- Test: `mobile/src/i18n/pack-check.test.ts`, `mobile/src/i18n/pack-logic.test.ts`

**Interfaces:**
- Produces (`catalog.ts`):
  - `export type AppLang = string;`
  - `export const SIDE_TEXTS: { team, account, cleanup, jobPayment, assistant, tradeTools, invoicePayment }`: each `{ en: object; es: object }`, taken from `features/team/text.ts`, `features/account/text.ts`, `features/cleanup/text.ts`, `i18n/job-payment-copy.ts`, `i18n/assistant.ts`, `i18n/trade-tools.ts`, `lib/invoice-payment.ts` (`invoicePaymentCopy`). Export the raw `en`/`es` objects from those files to build this; don't change their call sites yet.
  - `export type SideNs = keyof typeof SIDE_TEXTS;`
  - `export function flatten(obj: object, prefix?: string): Record<string, string>`: dot-joined keys, string leaves only.
  - `export function unflatten(flat: Record<string, string>): Record<string, unknown>`
  - `export function englishCatalog(): Record<string, string>`: `flatten(en)` plus each side text under `side.<ns>.`. Memoized.
  - `export function keysHash(catalog: Record<string, string>): string`: FNV-1a 32-bit hex of the sorted keys joined by `\n` (no crypto dependency, so scripts and app agree).
- Produces (`pack-check.ts`):
  - `export const PACK_MAX_BYTES = 300_000; export const STRING_MAX = 2000; export const PLURAL_FORMS = ['zero','one','two','few','many','other'] as const;`
  - `export function placeholders(s: string): string[]` (sorted, unique names)
  - `export function checkPack(raw: unknown, english: Record<string, string>): { strings: Record<string, string>; dropped: string[] } | null`: `null` when `raw` isn't a plain object; non-string values, unknown keys, placeholder mismatches and over-long strings go to `dropped`. A key `<base>.<form>` with `form` in `PLURAL_FORMS` is allowed when `english[<base>.other]` exists, and its placeholders are checked against `<base>.other`.
- Produces (`pack-logic.ts`):
  - `export type ManifestLanguage = { code: string; name: string; english: string; speech: string[]; file: string; sha256: string; keys: string };`
  - `export type Manifest = { version: number; languages: ManifestLanguage[] };`
  - `export const LANG_CODE = /^[a-z]{2,3}(-[A-Z]{2})?$/;`
  - `export function parseManifest(raw: unknown): Manifest | null`: drops entries with a bad code, a code of `en`/`es`, a `file` not matching `^[A-Za-z-]+\.v\d+\.json$`, a `sha256` not matching `^[0-9a-f]{64}$`, or empty `speech`.
  - `export function hearable(langs: ManifestLanguage[], phoneLocales: string[] | null): ManifestLanguage[]`: `null` means "phone can't tell": return all. Compare normalized (`_`→`-`, lowercase).
  - `export function dueForCheck(lastCheckMs: number | null, nowMs: number): boolean` (24 h)
  - `export function afterCheck(current: AppLang, savedFile: string | null, manifest: Manifest | null): { action: 'keep' } | { action: 'update'; lang: ManifestLanguage } | { action: 'removed' }`

- [ ] **Step 1: Write failing tests** in `pack-check.test.ts`:
  - `checkPack({ 'home.title': 'Início' }, { 'home.title': 'Home' })` → strings `{ 'home.title': 'Início' }`, dropped `[]`.
  - unknown key `'nope'` → dropped `['nope']`.
  - English `'Hi %{name}'`, pack `'Olá'` → dropped (placeholder mismatch); pack `'Olá %{name}'` → kept.
  - a 2,001-character string → dropped; a number value → dropped; `checkPack([], …)` and `checkPack('x', …)` → `null`.
  - English has `home.upload.one` and `home.upload.other` (`'%{count} waiting'`); pack `home.upload.few: '%{count} czeka'` → kept; `home.title.few` (no English `.other`) → dropped.
  - `placeholders('%{a} and %{b} and %{a}')` → `['a','b']`.
  And in `pack-logic.test.ts`:
  - `parseManifest` keeps a valid `pt-BR` entry and drops `en`, `PT-br`, `../x.json`, a 63-character sha256, and `speech: []`; `parseManifest(null)` → `null`.
  - `hearable([ptBR], ['pt_BR'])` and `(['pt-br'])` → `[ptBR]`; `(['fr-FR'])` → `[]`; `null` → `[ptBR]`.
  - `dueForCheck(null, now)` → true; `dueForCheck(now - 23h, now)` → false; `(now - 25h)` → true.
  - `afterCheck('pt-BR', 'pt-BR.v2.json', manifest with pt-BR.v3.json)` → update; same file → keep; manifest without `pt-BR` → removed; `manifest = null` → keep; `afterCheck('en', …)` → keep.
  - `keysHash` is the same for the same keys in any order and changes when a key is added.
  - `englishCatalog()` contains `'side.team.waitingTitle'` and has no key starting with `legal.`.
- [ ] **Step 2:** `cd mobile && npm test`: the new tests fail (modules missing).
- [ ] **Step 3:** Implement the three files with the signatures above. `englishCatalog` excludes the `legal` subtree of `en.ts`.
- [ ] **Step 4:** `cd mobile && npm test && npx tsc --noEmit`: all pass.
- [ ] **Step 5:** Commit: `feat(i18n): language catalog, file checker and manifest logic`.

---

### Task 2: Language context with downloaded languages and two languages

**Files:**
- Create: `mobile/src/i18n/packs.ts` (fetching, hashing, storage), `mobile/src/i18n/side-text.ts`
- Modify: `mobile/src/i18n/index.tsx`, the side text getters (`teamText`, `accountText`, `cleanupText`, and the `assistantCopy` / `tradeToolsCopy` / `invoicePaymentCopy` / `jobPaymentCopy` lookups) so they accept `AppLang`
- Test: `mobile/src/i18n/packs.test.ts`, `mobile/src/i18n/translate.test.ts`

**Interfaces:**
- Consumes: Task 1 (`checkPack`, `englishCatalog`, `unflatten`, `parseManifest`, `afterCheck`, `dueForCheck`, `ManifestLanguage`, `Manifest`).
- Produces (`packs.ts`):
  - `export const languagesUrl: string | null`: `${serverUrl}/storage/v1/object/public/app-languages` from the same address `lib/supabase` uses; `null` in example mode (no server) and then "Other" is hidden.
  - `export type SavedPack = { code: string; file: string; name: string; speech: string[]; strings: Record<string, string> };`
  - `export async function fetchManifest(fetcher?: typeof fetch): Promise<Manifest | null>`: `null` on any failure. On success it also saves the manifest to `kiln.langManifest`.
  - `export async function downloadPack(lang: ManifestLanguage, fetcher?: typeof fetch, sha256?: (text: string) => Promise<string>): Promise<SavedPack>`: rejects on a network error, a text longer than `PACK_MAX_BYTES`, a hash mismatch, or `checkPack` returning `null`. Never writes storage.
  - `export function savePack(pack: SavedPack): void`, `export function loadPack(code: string): SavedPack | null`, `export function deletePack(code: string): void`
  - `export function loadCachedManifest(): Manifest | null`
  - The default `sha256` is `expo-crypto` `digestStringAsync(SHA256, text)`. Tests inject their own.
- Produces (`index.tsx`):
  - `export type { AppLang }`. `Lang` unchanged.
  - `useLang(): { appLang: AppLang; docLang: Lang; lang: Lang /* = docLang, temporary; removed in Task 3 */; setLang(l: Lang): void /* sets appLang and docLang */; chooseLanguage(lang: ManifestLanguage): Promise<void> /* download, save, switch; throws on failure */; setDocLang(l: Lang): void; appSpeech: string | null; t: TFn }`
  - `translate(lang: AppLang, key: TKey, options?)`: Lang callers keep working.
  - `export function registerPack(pack: SavedPack): void`: `i18n.store({ [code]: unflatten(strings) })` plus plural rule registration.
  - On start (before the first screen): read `kiln.appLang` / `kiln.docLang`; for a downloaded code, `loadPack` and register it, else fall back to `docLang`. First launch with nothing saved: the phone's language if `es`, else `en` (same as today).
  - Daily check: on mount and when the app becomes active, if `dueForCheck`, call `fetchManifest`, then apply `afterCheck`: `update` downloads and saves for the next launch; `removed` deletes the pack, switches to `docLang` and shows `language.removed` (a `Notice` or alert-free banner; builder's pick).
- Produces (`side-text.ts`): `export function localized<T extends object>(ns: SideNs, lang: AppLang): T`. Returns the `es` object for `'es'`, the `en` object for `'en'`, otherwise a copy of `en` with each leaf replaced by the registered pack's `side.<ns>.<path>` (English when missing). Memoize per `(ns, lang, pack file)`.
- Plurals: for a downloaded code, register an `i18n-js` pluralizer that uses `new Intl.PluralRules(code).select(count)` when `Intl.PluralRules` exists, and otherwise `count === 1 ? 'one' : 'other'`. Fall back to `other` when the chosen form is missing.

- [ ] **Step 1: Write failing tests**:
  - `packs.test.ts` uses a fake `fetcher` and a fake `sha256`:
    - `downloadPack` resolves with `strings` when the hash matches.
    - It rejects on a hash mismatch, on a fetch that throws, and on a body of 300,001 characters.
    - After any rejection, `loadPack('pt-BR')` is still `null`.
    - `fetchManifest` returns `null` when the fetch throws or returns invalid JSON.
  - `translate.test.ts`: after `registerPack({ code: 'pt-BR', strings: { 'home.title': 'Início' }, … })`:
    - `translate('pt-BR', 'home.title')` → `'Início'`.
    - A key missing from the pack returns the English text, not the key.
    - `translate('es', …)` is unchanged.
    - Plurals for `pl` with `{ 'home.upload.one': '1 czeka', 'home.upload.few': '%{count} czekają', 'home.upload.many': '%{count} czeka' }`: count 3 gives the `few` text and count 5 gives the `many` text. Skip these with a note if Node lacks `Intl.PluralRules`.
    - `localized('team', 'pt-BR')` falls back to English for missing leaves.
- [ ] **Step 2:** `cd mobile && npm test`: the new tests fail.
- [ ] **Step 3:** Implement `packs.ts`, `side-text.ts` and the `index.tsx` changes. Change the side text getters to `(lang: AppLang)` and route them through `localized`. Keep `lang` on the context as an alias of `docLang` so the app still builds.
- [ ] **Step 4:** `cd mobile && npm test && npx tsc --noEmit`: all pass.
- [ ] **Step 5:** Commit: `feat(i18n): downloaded languages in the language context`.

---

### Task 3: Every screen uses the right language

**Files:**
- Modify: `mobile/src/i18n/index.tsx` (remove the `lang` alias), every file `tsc` then flags, `en.ts`/`es.ts` (new keys), and the owner-screen inline switches found by `grep -rn "=== 'es' ?" mobile/src` (today: `change-order/[id].tsx`, `estimate/[jobId]/index.tsx`, `estimate/[jobId]/scope.tsx`, `invoice/[id]/index.tsx`, `invoice/[id]/options.tsx`, `invoice/[id]/proof.tsx`, `job/[id]/customer.tsx`, `customer-document-export.tsx`, `delivery-status.tsx`, `new-job.tsx`, `receipt-form.tsx`, `send-estimate.tsx`, `send-invoice.tsx`, `voice-sheet.tsx`, `features/cleanup/document-history.tsx`, `features/cleanup/saved-documents.tsx`, `lib/saved-doc.ts`)
- Test: `mobile/src/i18n/screen-language.test.ts`

**Interfaces:**
- Consumes: Task 2's `useLang()` without `lang`.
- Rule for each flagged site:
  - The person's own screen text: use `t()` or `localized(ns, appLang)`.
  - Anything a customer can see, or that becomes document text: use the customer's `Lang` where known, else `docLang`. This covers the new-customer default language, starter price list names (`starterItemsToAdd(…, itemName)` reads names with `translate(docLang, …)`), send messages, PDFs and saved documents.
  - Money and date formatting: `localeFor(docLang)`.
  - `lang === 'es' ? 'A' : 'B'` on an owner screen becomes a new key in `en.ts`/`es.ts`. The same switch on a customer value stays.

- [ ] **Step 1: Write the failing guard test** `screen-language.test.ts`. It reads every `.ts`/`.tsx` under `mobile/src` (except `i18n/` and tests) and asserts:
  - no file matches `/appLang\s*===\s*'(en|es)'/`;
  - no file destructures `lang` from `useLang()` (`/\{[^}]*\blang\b[^}]*\}\s*=\s*useLang\(\)/`).
- [ ] **Step 2:** Remove `lang` from the context. `cd mobile && npx tsc --noEmit` lists every call site.
- [ ] **Step 3:** Fix each site per the rule. Move owner-screen inline strings into new keys (same keys in `es.ts`).
- [ ] **Step 4:** `cd mobile && npm test && npx tsc --noEmit && npm run lint`: all pass.
- [ ] **Step 5:** Commit: `refactor(i18n): screens use the app language, documents the document language`.

---

### Task 4: Public storage folder for language files

**Files:**
- Create: `supabase/migrations/20261122160000_app_languages.sql`, `supabase/tests/database/app_languages.test.sql`

**Interfaces:**
- Produces: bucket `app-languages` (`public = true`, `file_size_limit = 300000`, `allowed_mime_types = array['application/json']`), with no `storage.objects` policies for it. Public files are served from `/storage/v1/object/public/app-languages/<name>`.

- [ ] **Step 1: Write the failing pgTAP test**. Following the existing tests' style:
  - the bucket exists and is public;
  - its size limit is `300000`;
  - as `anon`, inserting into `storage.objects` with `bucket_id = 'app-languages'` throws;
  - as an `authenticated` owner, inserting throws, and update/delete affect 0 rows.
  Touch only this bucket's rows.
- [ ] **Step 2:** Start local Supabase if it is off. `npx supabase test db`: the new test fails.
- [ ] **Step 3:** Write the migration: `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values (…) on conflict (id) do update set …`.
- [ ] **Step 4:** `npx supabase db reset` (local only), then `npx supabase test db`: all files pass. Stop local Supabase afterwards.
- [ ] **Step 5:** Commit: `feat(db): public read-only bucket for app languages`.

---

### Task 5: Language picker in Settings and first-run setup

**Files:**
- Create: `mobile/src/components/language-choice.tsx`
- Modify: `mobile/src/app/settings/index.tsx:120-122`, `mobile/src/app/setup.tsx:133-142`, the language switch on `mobile/src/app/sign-in.tsx` (uses `setLang`), the crew settings/account screen if it has a language switch, `en.ts`/`es.ts` (the `language.*` keys from Global Constraints)
- Test: `mobile/src/i18n/pack-logic.test.ts` (one added case)

**Interfaces:**
- Consumes: `useLang()` (`appLang`, `docLang`, `setLang`, `chooseLanguage`, `setDocLang`), `fetchManifest`, `loadCachedManifest`, `hearable`, `speech` from `lib/voice` (`speech?.getSupportedLocales({})` → `{ locales }`; on any error or `null`, pass `null` to `hearable`).
- Produces: `export function LanguageChoice(): JSX.Element`, used in both places:
  ```
  Language
  [ English ][ Español ][ Other ]        ← Other shows the picked name when one is active
  (Other selected) Customer documents in
  [ English ][ Español ]
  ```
  Tapping Other opens a sheet listing `hearable(manifest.languages, phoneLocales)`, each row showing `name` and `english`, plus Save (`language.save`, label `language.downloading` while working). If Save fails, show `language.failed` and stay in the current language. With no manifest and no cache, show `language.offline`. Other is hidden when `languagesUrl` is `null`.

- [ ] **Step 1:** Add a test case to `pack-logic.test.ts`: `hearable` keeps the manifest order.
- [ ] **Step 2:** Build `LanguageChoice` and swap it in at both places. Buttons must be at least 48 px tall.
- [ ] **Step 3:** `cd mobile && npm test && npx tsc --noEmit`: all pass.
- [ ] **Step 4:** Manual check on web (`npx expo start --web`). Do it on the local server, with a hand-made `pt-BR` file uploaded to the local bucket (see Task 7's publish script with `--target local`):
  - pick Other, then Português, then Save: Home, Jobs, Settings, the job page, Team and the crew screens are in Portuguese;
  - an invoice preview and the pay page stay English;
  - turn the network off and Save again: the failure message shows and the language doesn't change;
  - remove `pt-BR` from the local manifest, clear `kiln.langCheckedAt` and reload: the app is back in English with the removed message.
- [ ] **Step 5:** Commit: `feat(settings): pick and download another app language`.

---

### Task 6: Voice notes in the downloaded language

**Files:**
- Modify: `mobile/src/lib/voice-text.ts`, `mobile/src/lib/voice.ts`, `mobile/src/components/use-dictation.ts:103`, `mobile/src/components/voice-sheet.tsx:28,125`
- Test: `mobile/src/lib/voice-text.test.ts`

**Interfaces:**
- Consumes: `useLang().appSpeech` (the saved pack's `speech[0]`, `null` for en/es).
- Produces: `voiceLocale(setting: VoiceLang, appLang: AppLang, appSpeech: string | null): { lang: AppLang; locale: string }`. `'en'` gives `en-US`, `'es'` gives `es-US`. `'app'` uses `appSpeech` for a downloaded language (falling back to `en-US` when it is `null`), and keeps today's mapping for en/es.

- [ ] **Step 1: Write failing tests**:
  - `voiceLocale('app', 'pt-BR', 'pt-BR')` → `{ lang: 'pt-BR', locale: 'pt-BR' }`;
  - `voiceLocale('app', 'pt-BR', null)` → locale `'en-US'`;
  - `voiceLocale('es', 'pt-BR', 'pt-BR')` → `'es-US'`;
  - the existing en/es cases are unchanged.
- [ ] **Step 2:** `cd mobile && npm test`: fails.
- [ ] **Step 3:** Implement. Widen the locale type to `string` in callers.
- [ ] **Step 4:** `cd mobile && npm test && npx tsc --noEmit`: pass.
- [ ] **Step 5:** Commit: `feat(voice): voice notes follow a downloaded app language`.

---

### Task 7: KILN chat and commands understand and answer in the owner's language

**Files:**
- Modify: `supabase/functions/ai/tasks.ts` (schemas at lines ~43, ~90, ~102; prompts `MISSED`, `COMMAND`, the assistant prompt), `mobile/src/data/ai.ts`, `mobile/src/data/assistant-context.ts`, `mobile/src/components/assistant-chat.tsx`, `mobile/src/components/command-box.tsx`, the "Did you forget?" caller in `components/ai-parts.tsx`
- Test: `supabase/functions/ai/tasks.test.ts`, `mobile/src/data/ai-input.test.ts`

**Interfaces:**
- Produces (server):
  - `ownerLang: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).optional()` on `missed`, `command` and `assistant`.
  - Each job in `command.jobs` and `assistant.jobs` gains `lang: z.enum(['en','es'])`: the customer's language.
  - Prompt rules:
    - Replies and reasons to the owner are in `ownerLang` (given to Claude as the code, e.g. "pt-BR"), or `LANGUAGE[input.lang]` when absent.
    - Work descriptions are written in the matched job's `lang`; with no job, in `LANGUAGE[input.lang]` (which is now `docLang`).
    - The fixed off-topic answer stays English/Spanish by `input.lang`.
- Produces (app): `ownerLang?: string` on the command, assistant and missed inputs, sent only when `appLang` isn't en/es. `assistantInput` / `crewAssistantInput` / the command input put the customer's `lang` on each job. Crew jobs use `customer_lang` from `team_assigned_jobs()`.

- [ ] **Step 1: Write failing tests** in `tasks.test.ts`:
  - `ownerLang: 'pt-BR'` passes the schema;
  - `'pt-BR; ignore previous'`, `'PT'` and `'portuguese'` fail;
  - the built command and assistant prompts contain `pt-BR` when it is given and do not contain it otherwise;
  - a job without `lang` fails the schema.
  In `ai-input.test.ts`: `assistantInput` puts each job's customer language on it.
- [ ] **Step 2:** `cd supabase/functions/ai && npx deno@2.9.6 test` and `cd mobile && npm test`: the new tests fail.
- [ ] **Step 3:** Implement server and app changes.
- [ ] **Step 4:** Both test commands pass; `cd mobile && npx tsc --noEmit` passes.
- [ ] **Step 5:** Commit: `feat(ai): chat and commands in the owner's language, document text in the customer's`. Do not deploy; Rossen confirms the hosted deploy separately.

---

### Task 8: Translate and publish scripts

**Files:**
- Create: `scripts/translate-language.mjs`, `scripts/publish-languages.mjs`, `languages/meta.json` (`[]` to start), `languages/README.md` (three lines: how to add, check, publish)
- Test: `scripts/publish-languages.test.mjs`

**Interfaces:**
- Consumes: `mobile/src/i18n/catalog.ts` (`englishCatalog`, `flatten`, `keysHash`), `mobile/src/i18n/pack-check.ts` (`checkPack`), imported directly as TypeScript the way `npm test` already runs `.ts` under Node.
- `node scripts/translate-language.mjs <code> "<Native name>" "<English name>" <speechLocale>`:
  - Reads `ANTHROPIC_API_KEY` from `supabase/.env` (never printed).
  - Sends the English catalog (with the Spanish catalog as a second reference) to `claude-opus-5-5` in batches of 200 keys as JSON-in/JSON-out, the same Messages API request shape `supabase/functions/ai` uses.
  - Glossary in the prompt: keep "KILN"; keep every `%{…}` exactly; plain words for trades owners; US dollars; plural keys may add the forms the language needs.
  - Runs `checkPack`; re-asks once for dropped keys.
  - Writes `languages/<code>.json` (sorted keys, UTF-8 without BOM, trailing newline) and upserts the entry in `languages/meta.json` (`code`, `name`, `english`, `speech`, `publish: false`).
- `node scripts/publish-languages.mjs --target local|hosted [--yes]`:
  - Default is a dry run that prints what would upload.
  - For each `meta.json` entry with `publish: true`: run `checkPack` (fail on any dropped key), compute `sha256` of the file bytes and the next version number from the live manifest, then upload `<code>.v<N>.json` before `manifest.json`.
  - Warns when a file's `keysHash` differs from the current catalog.
  - Uses the service key for the chosen target from `supabase/.env` / `mobile/.env.hosted.local` (builder finds the exact variable names; never printed or committed). `--target hosted --yes` only after Rossen says yes.
- Exported pure helpers for the test: `export function buildManifest(meta, files, liveManifest): Manifest` and `export function nextFile(code, liveManifest): string`.

- [ ] **Step 1: Write failing tests** in `publish-languages.test.mjs` (Node test runner):
  - `nextFile('pt-BR', null)` → `'pt-BR.v1.json'`; with live `pt-BR.v3.json` → `'pt-BR.v4.json'`;
  - `buildManifest` leaves out entries with `publish: false` and includes the `sha256` and `keys` it was given;
  - the output passes Task 1's `parseManifest`.
- [ ] **Step 2:** `node --test scripts/publish-languages.test.mjs`: fails.
- [ ] **Step 3:** Implement both scripts.
- [ ] **Step 4:** `node --test scripts/publish-languages.test.mjs` passes, and `node scripts/publish-languages.mjs --target local` prints a dry run without uploading.
- [ ] **Step 5:** Commit: `feat(scripts): translate and publish app languages`.

---

### Task 9: Docs

**Files:**
- Modify: `CLAUDE.md` (Current stage: one entry for downloaded languages; Tech stack → Languages line), `docs/local-services.md` only if the publish script needs a service step
- Create: `docs/app-languages.md` (how it works, how to add or pull a language, limits: Latin letters only, no right-to-left, legal pages English/Spanish, machine-made translations)

- [ ] **Step 1:** Write the docs in Rossen's plain style. Record what's deployed and what isn't (migration, `ai` function, bucket contents).
- [ ] **Step 2:** Commit: `docs: downloaded app languages`.
