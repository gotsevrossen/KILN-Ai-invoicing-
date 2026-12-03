# App languages

Nov 22, 2026. Branch `feature/app-languages`. Design: `docs/superpowers/specs/2026-11-22-downloaded-languages-design.md`.

English and Spanish are built into the app. Any other language is downloaded from KILN's server when the person picks it. Then it stays on the phone.

Only the person's own screens change. Customers still get English or Spanish documents.

## How it works

**Picking a language.** Settings, first-run setup, crew Settings, Create account and join all show Language: English / Español / Other. Other opens a list. The list comes from the server's `manifest.json` and shows every language on every phone. A language this phone can't understand by voice (Bulgarian on an iPhone) says "Voice notes in English on this phone" under its name. With nothing published yet it says "No other languages yet." Offline with no saved list, it asks the person to connect.

**Voice.** With "Voice notes are in: Same as app", a downloaded language is heard in its own speech locale when the phone can listen in it. If not, voice notes are heard in US English, and the voice sheet says "Listening in English". The phone's list of speech locales is asked once and kept while the app runs (`loadPhoneLocales` in `lib/voice.ts`; rule in `voiceLocale`, `lib/voice-text.ts`). The Claude API can't take audio, so it can't stand in for the phone.

**Cyrillic.** Archivo has Latin letters only. When a language file is mostly Cyrillic (`scriptOf` in `theme/font-script.ts`), headings and money switch to Inter Tight (`@expo-google-fonts/inter-tight`, loaded with Archivo in `app/_layout.tsx`). `T` swaps the font by itself; a plain `Text` that shows words uses `useScreenFonts()` from `@/i18n`. Number-only boxes stay on Archivo. Adding Inter Tight needs a new app build for phones with the standalone app; Expo Go picks it up at once.

**Saving.** Save downloads the file and checks it. The checks are:
- Every key exists in `en.ts`.
- Each `%{}` placeholder matches the English one.
- The file is 300 KB or less.
- Each line is 2,000 characters or less.
- The SHA-256 matches the manifest.

A bad line is dropped and shows in English. A bad file is refused and the app stays as it was. Then the file is kept on the phone and the app switches.

**Two languages in code.**
- `appLang` is the language of the screens.
- `docLang` is `en` or `es`. It sets the default language for new customers, starter price names, and money and date format.

With Other active, Settings shows "Customer documents in: English / Español".

**AI.**
- Text that lands on a document follows the job's customer language.
- Text only the owner reads (chat replies, "Did you forget?" reasons, hours notes) follows the owner's language (`ownerLang`). It is sent only for a downloaded language. The server accepts only codes like `pt-BR`.

**Daily check.** Once every 24 hours, and only while a downloaded language is in use, the app fetches the manifest. English and Spanish users and customer pages never ask. The rules are in `runDailyCheck` (`pack-store.ts`).
- A newer file is downloaded and used the next time the app opens.
- If the language is gone from the manifest, the phone deletes it. It goes back to English or Spanish and shows a banner. This is the off switch.
- If the server can't be reached, nothing changes, and it tries again the next time the app comes to the front.
- If the person picks another language while a newer file downloads, the old language's file is not saved again.

**Phone storage keys:** `kiln.appLang`, `kiln.docLang`, `kiln.langPack.<code>`, `kiln.langManifest`, `kiln.langCheckedAt`.

**Where the code is:**
- `mobile/src/i18n/`: `catalog.ts`, `pack-check.ts`, `pack-logic.ts`, `pack-store.ts`, `packs.ts`, `translate.ts`, `side-text.ts`, `index.tsx`.
- `mobile/src/components/language-choice.tsx`: the picker.
- `mobile/src/lib/voice-text.ts`: `voiceLocale`, `voiceLabel`.
- `mobile/src/i18n/screen-language.test.ts`: guard test. Screens never compare `appLang` to English or Spanish. Customer pages and documents never use `appLang` or the screen `t`.

**Server.**
- Bucket `app-languages`: public read, no write policies, JSON only, 300 KB.
- Migration `supabase/migrations/20261122160000_app_languages.sql`.
- Test `supabase/tests/database/app_languages.test.sql`.
- Only the service key can write.

## How to add a language

1. Translate it. **Rossen's rule (Nov 24): don't spend his Claude API key on translations.** Translate in a Claude Code chat instead: write `languages/<code>.json` (flat keys from `englishCatalog()`, same `%{}` placeholders), check it with `checkPack`, and add the `languages/meta.json` entry. French, Italian and Bulgarian were made this way. The script below still works but uses the key:
   `node scripts/translate-language.mjs <code> "<Native name>" "<English name>" <speechLocale>`
   Example: `node scripts/translate-language.mjs pt-BR "Português (Brasil)" "Portuguese (Brazil)" pt-BR`
   It uses Claude (`claude-opus-5-5`) and the key in `supabase/.env`. It writes `languages/<code>.json` and an entry in `languages/meta.json` with `publish` set to `false`.
   If `languages/<code>.json` already exists, its lines are kept (hand fixes survive) and only missing lines are translated. Add `--all` to translate every line again.
2. Have a native speaker skim the file if you can. It is a machine translation.
3. In `languages/meta.json`, set `publish` to `true` for that language.
4. Try it on the local server first:
   `node scripts/publish-languages.mjs --target local`
   This is a dry run. Add `--yes` to upload.
5. Check the dry run output. Stale files give a warning. Bad lines, files over 300 KB, bad codes and a language marked to publish twice stop it, and nothing is uploaded. If the live manifest can't be read (anything but a good file or "not found"), `--yes` refuses to upload, so file numbers never restart at v1. The manifest is uploaded with a 60-second cache.
6. Publish to the hosted server. Get the hosted project's secret (service) key from the Supabase dashboard. Set it only in your terminal:
   `KILN_LANG_SERVICE_KEY=<key>`
   Then run:
   `node scripts/publish-languages.mjs --target hosted --yes`
   Never save the key to a file.
7. Open the app, pick Other, and check the language shows up and works.

## How to fix or pull a language

**Fix a line.** Edit `languages/<code>.json`, then run the publish script again. It uploads a new file name and the manifest. Phones download it within a day and use it the next time the app is reopened.

**Update after the app gets new text.** The app shows new lines in English until the pack catches up. Run the translate script again, then publish. It translates only the new lines. If English text changed for lines the pack already has, run it with `--all` (this also replaces hand fixes). The publish script warns when a pack is behind `en.ts`.

**Pull a bad language.** Set `publish` to `false` in `languages/meta.json` and run the publish script. The language leaves the manifest. Within a day every phone deletes it and goes back to English or Spanish with a banner.

## Limits

- Latin and Cyrillic alphabets only. Other alphabets (Greek, Arabic, Hebrew, Asian scripts) need another heading font.
- No right-to-left languages (Arabic, Hebrew, Farsi, Urdu). Screens are not mirrored.
- Privacy Policy and Terms of Use stay English and Spanish. With another language picked, they show in English.
- Customers only see English or Spanish.
- What the owner types (notes, work descriptions, their own price names) is not translated.
- Translations are machine-made.
- Money and dates keep US formatting.

## Not deployed yet

- The `ai` function is deployed to the hosted server (Dec 3). Older app builds keep working with it: `ownerLang` and each job's `lang` are optional.
- French (`fr`), Italian (`it`) and Bulgarian (`bg`) are translated (by hand in chat, Nov 24) and marked `publish: true`. Not uploaded yet: the hosted dry run is clean (version 1, 3 languages); the upload needs `KILN_LANG_SERVICE_KEY`.
- The language and account-deletion migrations are on the hosted server (Nov 24).
- Tried in a browser (Dec 3, web version on this computer, phone-sized window): with a Bulgarian or French file loaded, sign-in, password reset and the account deletion page show in that language, and Bulgarian headings draw in Inter Tight. The policy line under sign-in and the policy links stay English, as planned (the policies are English and Spanish only). All three files match the current English list (1,556 lines, same placeholders). Signed-in screens and the download from the server are not tried yet; nothing is tried on a phone yet.
- Local database note: it has migration `20261122130000` from the subscription-paywall branch, so `npx supabase migration up` fails on this branch. The language migration was applied to the local database directly.
