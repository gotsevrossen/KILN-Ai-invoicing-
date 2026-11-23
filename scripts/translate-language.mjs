// Makes languages/<code>.json with Claude. Usage:
//   node scripts/translate-language.mjs <code> "<Native name>" "<English name>" <speechLocale> [--all]
// An existing file keeps its lines (hand fixes survive) and only missing lines are translated; --all redoes every line.
// The key ANTHROPIC_API_KEY is read from supabase/.env and never printed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { englishCatalog, flatten, SIDE_TEXTS } from '../mobile/src/i18n/catalog.ts';
import { checkPack } from '../mobile/src/i18n/pack-check.ts';
import { LANG_CODE } from '../mobile/src/i18n/pack-logic.ts';
import es from '../mobile/src/i18n/es.ts';
import { batches, mergeTranslations, packText, readEnvFile, translationPlan } from './languages-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODEL = 'claude-opus-5-5';
const BATCH = 200;

export function spanishCatalog() {
  const { legal: _legal, ...main } = es;
  const out = flatten(main);
  for (const ns of Object.keys(SIDE_TEXTS)) Object.assign(out, flatten(SIDE_TEXTS[ns].es, `side.${ns}`));
  return out;
}

export function buildPrompt(englishName, nativeName) {
  return [
    `You translate the text of KILN, an invoicing app for plumbers, electricians, handymen and lawn care owners, into ${englishName} (${nativeName}).`,
    'You get a JSON object of key -> { en: English text, es: Spanish text }. The Spanish is a second reference only. Answer with ONLY one JSON object: key -> translated text. No notes, no code fence.',
    'Rules:',
    '- Keep the product name "KILN" as it is.',
    '- Keep every %{name} placeholder exactly as written (same names, nothing translated inside the braces).',
    '- Use plain, everyday words a tradesperson would use, not formal or technical language.',
    '- Money is in US dollars; keep $ and amounts as written.',
    '- Keys ending in .one / .other are plural forms: translate them, and you may add the other forms the language needs (zero, two, few, many) as extra keys named <prefix>.<form>, using the same placeholders.',
    '- Keep punctuation, line breaks and emoji like the English.',
  ].join('\n');
}

async function ask(apiKey, system, english, spanish, keys) {
  const payload = Object.fromEntries(keys.map((k) => [k, { en: english[k], es: spanish[k] ?? null }]));
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 32000,
      system,
      messages: [{ role: 'user', content: JSON.stringify(payload) }],
    }),
  });
  if (!res.ok) throw new Error(`Claude answered ${res.status}`);
  const body = await res.json();
  const text = (body.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('Claude did not answer with JSON');
  return JSON.parse(text.slice(start, end + 1));
}

/** Only the lines asked for (and their extra plural forms), so an answer can't replace a kept line or add others. */
function onlyAsked(strings, keys) {
  const asked = new Set(keys);
  const prefixes = new Set(keys.filter((k) => /\.(one|other)$/.test(k)).map((k) => k.replace(/\.(one|other)$/, '')));
  const plural = /\.(zero|one|two|few|many|other)$/;
  return Object.fromEntries(Object.entries(strings).filter(([k]) => asked.has(k) || (plural.test(k) && prefixes.has(k.replace(plural, '')))));
}

async function main() {
  const args = process.argv.slice(2);
  const redoAll = args.includes('--all');
  const [code, nativeName, englishName, speech] = args.filter((a) => a !== '--all');
  if (!code || !nativeName || !englishName || !speech) {
    console.error('Usage: node scripts/translate-language.mjs <code> "<Native name>" "<English name>" <speechLocale> [--all]');
    process.exit(1);
  }
  if (!LANG_CODE.test(code) || code === 'en' || code === 'es') {
    console.error('The language code must look like "pt" or "pt-BR", and not be en or es.');
    process.exit(1);
  }
  const english = englishCatalog();
  const packPath = join(ROOT, 'languages', `${code}.json`);
  // by default the file's good lines stay (hand fixes survive) and only missing lines are translated
  const { kept, todo } = translationPlan(existsSync(packPath) ? readFileSync(packPath, 'utf8') : null, english, { all: redoAll });
  if (Object.keys(kept).length) console.log(`Keeping ${Object.keys(kept).length} lines from languages/${code}.json (add --all to translate everything again).`);
  const fresh = {};
  if (todo.length) {
    const apiKey = readEnvFile(join(ROOT, 'supabase/.env')).ANTHROPIC_API_KEY;
    if (!apiKey) {
      console.error('ANTHROPIC_API_KEY is missing in supabase/.env.');
      process.exit(1);
    }
    const spanish = spanishCatalog();
    const system = buildPrompt(englishName, nativeName);
    for (const [i, keys] of batches(todo, BATCH).entries()) {
      const got = await ask(apiKey, system, english, spanish, keys);
      Object.assign(fresh, onlyAsked(checkPack(got, english)?.strings ?? {}, keys));
      console.log(`batch ${i + 1}: ${Object.keys(fresh).length} of ${todo.length} lines so far`);
    }
    const retry = todo.filter((k) => !(k in fresh));
    if (retry.length) {
      console.log(`Asking again for ${retry.length} missing lines.`);
      for (const keys of batches(retry, BATCH)) {
        const got = await ask(apiKey, system, english, spanish, keys);
        Object.assign(fresh, onlyAsked(checkPack(got, english)?.strings ?? {}, keys));
      }
    }
  } else {
    console.log('Nothing new to translate.');
  }
  const all = mergeTranslations(kept, fresh);
  const missing = Object.keys(english).filter((k) => !(k in all));
  writeFileSync(packPath, packText(all), 'utf8');
  const metaPath = join(ROOT, 'languages/meta.json');
  const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : [];
  const entry = { code, name: nativeName, english: englishName, speech, publish: false };
  const at = meta.findIndex((m) => m.code === code);
  if (at >= 0) meta[at] = { ...entry, publish: meta[at].publish === true && missing.length === 0 };
  else meta.push(entry);
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  console.log(`Wrote languages/${code}.json with ${Object.keys(all).length} of ${Object.keys(english).length} lines.`);
  if (missing.length) console.log(`Still missing ${missing.length} lines (the app shows English for them): ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', ...' : ''}`);
  console.log('Read it over, then set "publish": true in languages/meta.json.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`Translation stopped: ${e.message}`);
    process.exit(1);
  });
}
