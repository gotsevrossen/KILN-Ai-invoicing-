# Downloaded app languages — design

Date: 2026-11-22. Status: draft for Rossen's approval.

## Why

KILN's owners and crew aren't all English or Spanish speakers. Rossen wants them to use the app in their own language without every language being packed into the app. English and Spanish stay built in. Any other language is downloaded from KILN's server when the person picks it, then kept on the phone.

Only the person's own screens change. Everything a customer sees (estimates, invoices, change orders, pay and quote pages, texts and emails, PDFs) stays English or Spanish.

## Goals

- Settings → Language becomes **English / Español / Other**. Other opens a list. Picking one and saving downloads it, keeps it on the phone, and switches the app.
- The list only shows languages that both iPhone and Android can turn speech into text for, and on a phone, only the ones **that phone** can actually hear. Voice notes keep working in the new language.
- New languages and translation fixes go live by uploading a file. No app release.
- Works for owners, managers and crew, including the sign-in and first-run setup screens.

## Non-goals

- Customer-facing text in any language other than English or Spanish. Customer language in the database stays `'en' | 'es'`.
- Languages written right to left (Arabic, Hebrew, Farsi, Urdu): the screens would need mirroring.
- Languages that need letters the Archivo font doesn't have (Cyrillic, Greek, Chinese, Japanese, Korean, Hindi, Thai…). Later, with a font plan.
- Translating the Privacy Policy and Terms of Use. They stay English/Spanish (lawyer-reviewed text); with another language picked, they show in English.
- Translating what owners type (notes, work descriptions, prices list names they wrote).
- Server-sent emails (Supabase auth emails) in other languages.

## Anti-goals (failure even if it "works")

- The app download grows with each language.
- A customer ever sees a document in a third language, or in a mix.
- A bad or half-downloaded language file breaks a screen. Missing or bad text must fall back to English, never show a key or crash.
- English and Spanish users get any extra taps or waits.

## Constraints found in the code

- Screen text lives in `mobile/src/i18n/en.ts` and `es.ts` (about 1,000 lines each), read through `i18n-js`, which can add a language at runtime (`i18n.store`). `TKey` is typed from `en.ts`.
- Text also lives outside those files: `features/team/text.ts`, `features/account/text.ts`, `features/cleanup/text.ts`, `i18n/job-payment-copy.ts`, `i18n/assistant.ts`, `i18n/trade-tools.ts`, `legal/*`, and about 25 screens with `lang === 'es' ? '…' : '…'` written in place (for example `components/new-job.tsx:152`).
- `useLang().lang` is used both for screen text and for customer-facing language (new customers, AI drafts, send messages). It is typed `'en' | 'es'` throughout, including the `ai` function's inputs (`z.enum(['en', 'es'])`).
- The app language is not saved: it starts from the phone's language every launch (`i18n/index.tsx:36`).
- Starter price list names come from the translation files in the app's language (`starterItemsToAdd(…, itemName)`), so they would land on customer invoices.
- `expo-speech-recognition` 58.0.1 has `getSupportedLocales()` returning `{ locales, installedLocales }` on iOS, Android and web. Neither Apple nor Google publishes a fixed list; each phone reports its own.
- Phone storage: `localStorage` from `expo-sqlite/localStorage/install` (native) and the browser's own (web).

## Approaches considered

1. **Public folder in Supabase Storage (picked).** A public, read-only bucket holds `manifest.json` and one JSON file per language. Uploading a file publishes it. Uses the hosted project KILN already runs, served from Supabase's CDN.
2. **Static files on the pay-page site (`kiln.expo.app`).** No server pieces either, but every translation fix would ride with a pay-page deploy, tying two unrelated releases together.
3. **Edge Function reading from a database table.** More code and a table for what are static files; no gain.
4. Rejected outright: Expo over-the-air updates. They bundle every language into the app.

Rossen left the pick to Claude; option 1 chosen for zero-release updates on infrastructure KILN already has.

## Design

### Two languages, not one

Split the current `lang` into:

- **App language** (`appLang`): what the person's screens are in. `'en'`, `'es'`, or a downloaded code such as `'pt-BR'`.
- **Document language** (`docLang`): `'en' | 'es'`, a per-phone setting. Used only where no customer is known yet: new customers' default language and starter price list names.

When the app language is English or Spanish, `docLang` equals it. When it's Other, Settings shows one more choice, **Customer documents in: English / Español**, defaulting to English.

**AI text that lands on a document follows the job's customer language** (`customers.lang`), not anyone's phone: "Tell KILN" and chat work descriptions, change order drafts, scope text. This keeps one document in one language even when an owner in Spanish and a crew member in Vietnamese both add lines to the same job. It also fixes today's mix, where those lines follow the writer's app language. (Claude's call, Nov 22.) With no job picked yet, `docLang` is used.

Rule for the builder: every existing place typed `'en' | 'es'` keeps that type and receives the customer's language where a job is known, else `docLang`. Screen text goes through `t()` with `appLang`. `Lang` stays `'en' | 'es'`.

### Cleanup before anything downloads

Move all screen text into `en.ts`/`es.ts` so one file covers every screen: the side text files above (except `legal/*`) and the in-place `lang === 'es'` strings. `user-errors.ts` messages must also be keys, so errors show in the downloaded language. This step ships on its own and changes nothing visible.

### The server folder

- Bucket `app-languages`, public read, no write policies (only the service role writes). Created by a migration.
- `manifest.json`:
  ```json
  {
    "version": 7,
    "languages": [
      {
        "code": "pt-BR",
        "name": "Português (Brasil)",
        "english": "Portuguese (Brazil)",
        "speech": ["pt-BR"],
        "file": "pt-BR.v3.json",
        "sha256": "…",
        "keys": "<hash of the en.ts key list it was built from>"
      }
    ]
  }
  ```
- Language files are flat `{ "key.path": "text" }` JSON, versioned by file name so phones never get a half-replaced file.
- Source copies are committed in the repo at `languages/` (repo root, outside `mobile/` so they are never bundled).

### Making a language

- A script (`scripts/translate-language.mjs`) sends `en.ts` (plus `es.ts` as a second reference) to Claude with a short glossary: keep `KILN`, keep every `%{…}` exactly, plain wording for trades owners, money is US dollars. Writes `languages/<code>.json`.
- The same checker the app uses (below) must pass before the file can be published.
- A second script publishes: uploads the file with a new versioned name, then the manifest. The builder picks the tool (Supabase CLI storage commands or a small Node script using the service key from `supabase/.env`, never shipped in the app).
- Translations are machine-made. Before a language is listed for testers, a native speaker should skim it if one is available; the manifest only lists languages Rossen chooses to publish.

### Checking a file (app and script share one function)

`mobile/src/i18n/pack-check.ts`, with Node tests:

- JSON object of strings only; total size under 300 KB.
- Keys must exist in `en.ts`; unknown keys are dropped.
- Each string's `%{…}` placeholders must match the English string's set exactly, or that string is dropped.
- Plural keys may carry extra forms the language needs (`zero`, `two`, `few`, `many`) besides `one`/`other`.
- No length or markup tricks matter for safety (React Native renders text, never HTML), but strings over 2,000 characters are dropped.
- `sha256` of the downloaded bytes must match the manifest, to catch broken downloads.

Anything dropped falls back to English for that key.

### Picking a language (the person's flow)

Settings → Language (and the first-run setup language question, and the sign-in screen's language switch if any):

```
Language
[ English ][ Español ][ Other ]

Other  →  sheet:
  Português (Brasil)     Portuguese (Brazil)
  Polski                 Polish
  Tiếng Việt             Vietnamese
  …
  [ Save ]
```

- The list comes from the manifest. On iPhone/Android it is filtered to languages whose `speech` locale appears in `getSupportedLocales().locales`. On web, and when the phone can't report, the whole list shows.
- Save downloads the file (spinner on the button), checks it, stores it, then switches. On failure: stay in the current language and show a plain English/Spanish message with a next step ("Couldn't download Polish. Check your connection and try again.").
- Offline with no cached manifest: the sheet says to connect to the internet to see more languages.

### Saving on the phone

- `kiln.appLang` (the code), `kiln.docLang`, `kiln.langPack.<code>` (the checked file), `kiln.langManifest` (last manifest). Plain `localStorage`; nothing secret.
- The app language is now remembered across launches (today it isn't). First launch still starts from the phone's language when it's English or Spanish, else English.
- On start, a saved pack is loaded before the first screen draws so there's no flash of English.
- At most once a day, with a connection, the app fetches the manifest. If the current language has a newer file, it downloads and swaps it quietly next launch.
- **Off switch:** if the daily check finds the current language no longer in the manifest, the phone deletes its copy and switches to `docLang` (English or Spanish) with a short message ("Polish isn't available right now. KILN is in English."). Removing a language from the manifest is how Rossen pulls a bad translation. (Claude's call, Nov 22.)
- If the app has keys the pack lacks (app updated, pack not yet), those keys show in English until a newer pack is published. The manifest `keys` hash lets the publish script warn when the published pack is behind `en.ts`.

### Voice

- "Voice notes are in" keeps **Same as app / English / Español**. Same as app now means the downloaded language's `speech` locale.
- `voiceLocale` returns that locale; the voice wrapper's types widen from `'en-US' | 'es-US'` to a string.
- What's heard still goes to "Tell KILN". The `ai` function accepts an extra optional `ownerLang`: a language code checked only against the pattern `^[a-z]{2,3}(-[A-Z]{2})?$`, so adding a language never needs a function deploy (Claude's call, Nov 22). Claude reads the code directly ("pt-BR"); the strict pattern leaves no room for injected instructions. Commands in any language are understood; work descriptions are written in the customer's language (see "Two languages").

### KILN chat and other owner-facing AI text

- The chat replies in the app language (`ownerLang`) and still writes anything that becomes a document in `docLang`.
- "Did you forget?" reasons (shown to the owner) use the app language.
- The server's fixed off-topic answer needs a version per allowed language, or falls back to English. Builder's call.

### Formatting

Money and dates on the owner's screens keep `en-US`/`es-US` formatting from `docLang`, because KILN only handles US dollars and price fields expect a `.` decimal. (Claude's call; avoids `1.234,56` next to typed prices.)

### Security

- Language files are public, contain no customer or business data, and are rendered as plain text only.
- The bucket has no write policies; uploads need the service role key, which stays on Rossen's computer.
- Every file is checked before use (placeholder match, size, known keys, hash). A tampered or broken file can at worst show wrong words on the owner's own screen, never run code or reach a customer.

## First languages

Latin-alphabet languages likely common among US trades owners, confirmed against real iPhone and Android `getSupportedLocales()` output before publishing: Portuguese (Brazil), Polish, Vietnamese, French, Italian, German. The exact first set is Rossen's to pick when publishing.

## Left to the builder

- Naming and where `appLang`/`docLang` live in the language context.
- How plurals are chosen for downloaded languages (`Intl.PluralRules` if Hermes supports it on SDK 58, else small per-language rules shipped with the pack check).
- Publish tooling (CLI vs. Node script).
- Whether the off-topic chat answer is translated per language or English-only.
- Exact Claude model for the translation script (a one-off cost per language).
- Tests: pack-check rules, fallback to English, `docLang` reaching every customer-facing path, voice locale mapping.
