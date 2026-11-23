Add a language: `node scripts/translate-language.mjs <code> "<Native name>" "<English name>" <speechLocale>` (needs `ANTHROPIC_API_KEY` in `supabase/.env`; writes `languages/<code>.json` and a `publish: false` entry in `meta.json`).
Check it: read the file and fix anything odd, then set `publish` to `true` in `meta.json`; the publish script checks every line again.
Publish it: `node scripts/publish-languages.mjs --target local|hosted` shows what would upload; add `--yes` to upload (hosted needs `KILN_LANG_SERVICE_KEY` set).
