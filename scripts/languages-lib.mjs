// Shared helpers for translate-language.mjs and publish-languages.mjs. No network calls here.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** Reads KEY=value lines. Quotes are removed. Comments and blank lines are skipped. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

export function readEnvFile(path) {
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
}

export function batches(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Sorted keys, 2-space indent, trailing newline. The exact bytes that get hashed and uploaded. */
export function packText(strings) {
  const sorted = {};
  for (const k of Object.keys(strings).sort()) sorted[k] = strings[k];
  return JSON.stringify(sorted, null, 2) + '\n';
}

export const sha256Hex = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

/** The next versioned file name for a language, from the live manifest (null = nothing live yet). */
export function nextFile(code, liveManifest) {
  const live = liveManifest?.languages?.find((l) => l.code === code);
  const n = live ? Number(/\.v(\d+)\.json$/.exec(live.file)?.[1] ?? 0) : 0;
  return `${code}.v${n + 1}.json`;
}

/** The manifest to publish. `files` maps code -> { file, sha256, keys }. Entries with publish:false are left out. */
export function buildManifest(meta, files, liveManifest) {
  const languages = meta
    .filter((m) => m.publish === true && files[m.code])
    .map((m) => ({
      code: m.code,
      name: m.name,
      english: m.english,
      speech: Array.isArray(m.speech) ? m.speech : [m.speech],
      file: files[m.code].file,
      sha256: files[m.code].sha256,
      keys: files[m.code].keys,
    }));
  return { version: (liveManifest?.version ?? 0) + 1, languages };
}

// ---- Checks before publishing (pure) ----
import { checkPack, PACK_MAX_BYTES } from '../mobile/src/i18n/pack-check.ts';
import { LANG_CODE, parseManifest } from '../mobile/src/i18n/pack-logic.ts';

/** Problem text for a language code from meta.json, or null when fine. */
export function codeProblem(code) {
  if (typeof code !== 'string' || !LANG_CODE.test(code)) return `"${code}" is not a valid language code (like pt or pt-BR).`;
  if (code === 'en' || code === 'es') return `"${code}" is built into the app and cannot be downloaded.`;
  return null;
}

/** Errors stop the publish; warnings are only shown. Bad lines and a too-big file are errors; lines the app gained since are a warning. */
export function assessPack(code, text, english) {
  const errors = [];
  const warnings = [];
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > PACK_MAX_BYTES) errors.push(`${code}: file is ${bytes} bytes, over the ${PACK_MAX_BYTES} byte limit the app accepts.`);
  let raw;
  try { raw = JSON.parse(text); } catch { return { errors: [...errors, `${code}: file is not valid JSON.`], warnings, lines: 0 }; }
  const checked = checkPack(raw, english);
  if (!checked) return { errors: [...errors, `${code}: file is not a JSON object.`], warnings, lines: 0 };
  if (checked.dropped.length) errors.push(`${code}: ${checked.dropped.length} bad line(s), for example ${checked.dropped.slice(0, 5).join(', ')}.`);
  const missing = Object.keys(english).filter((k) => !(k in checked.strings));
  if (missing.length && !checked.dropped.length) warnings.push(`${code}: the app gained ${missing.length} line(s) since this file was made (the app shows English for them); run translate again.`);
  return { errors, warnings, lines: Object.keys(checked.strings).length };
}

/** Error text when the app would silently drop any entry of the manifest, or a language is in it twice, else null. */
export function manifestProblem(manifest) {
  const parsed = parseManifest(manifest);
  if (!parsed || parsed.languages.length !== manifest.languages.length) return 'The manifest has an entry the app would ignore (check code, file name, speech and sha256 in languages/meta.json).';
  const codes = manifest.languages.map((l) => l.code);
  const twice = [...new Set(codes.filter((c, i) => codes.indexOf(c) !== i))];
  if (twice.length) return `languages/meta.json marks ${twice.join(', ')} for publishing more than once. Keep one entry per language.`;
  return null;
}

// ---- Translating (pure) ----

/**
 * What the translate script keeps and what it asks Claude for. By default the existing file's good lines are kept
 * (hand fixes survive) and only lines it lacks are translated; `all` redoes everything. A damaged file stops it.
 */
export function translationPlan(existingText, english, { all }) {
  const every = Object.keys(english);
  if (all || existingText === null) return { kept: {}, todo: every };
  let raw;
  try { raw = JSON.parse(existingText); } catch { raw = null; }
  const checked = checkPack(raw, english);
  if (!checked) throw new Error('The existing language file is not a JSON object. Fix it, or run again with --all to translate everything.');
  const kept = checked.strings;
  return { kept, todo: every.filter((k) => !(k in kept)) };
}

/** New lines from Claude plus the kept ones. A kept line always wins. */
export function mergeTranslations(kept, fresh) {
  return { ...fresh, ...kept };
}

// ---- Publishing (network passed in) ----

/** Storage answers a missing public file with 404, or with 400 and a "not found" body. */
async function notPublished(res) {
  if (res.status === 404) return true;
  if (res.status !== 400) return false;
  try { return /not.?found/i.test(await res.text()); } catch { return false; }
}

/**
 * The live manifest. `known` is true when it was read, or when there is none yet; false when it could not be read,
 * in which case uploading would restart the file numbering at v1.
 */
export async function readLiveManifest(url, fetcher = fetch) {
  try {
    const res = await fetcher(`${url}/storage/v1/object/public/app-languages/manifest.json`);
    if (!res.ok) {
      if (await notPublished(res)) return { known: true, manifest: null, note: 'No manifest is live yet. Starting at version 1.' };
      return { known: false, manifest: null, note: `Could not read the live manifest (status ${res.status}).` };
    }
    let raw;
    try { raw = JSON.parse(await res.text()); } catch { raw = null; }
    const manifest = parseManifest(raw);
    if (!manifest) return { known: false, manifest: null, note: 'The live manifest is not readable.' };
    return { known: true, manifest, note: `Live manifest is version ${manifest.version} with ${manifest.languages.length} language(s).` };
  } catch {
    return { known: false, manifest: null, note: 'Could not reach the server to read the live manifest.' };
  }
}

/** Why an upload must not go ahead, or null. */
export function publishBlocked(live) {
  if (live.known) return null;
  return 'Not uploading: the live manifest could not be read, so file numbers would restart at v1 and phones could keep old files. Check the server and try again.';
}

/** Upload headers. The manifest changes in place, so it is cached for a minute only; language files get new names instead. */
export function uploadHeaders(key, name) {
  const headers = { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json', 'x-upsert': 'true' };
  if (name === 'manifest.json') headers['cache-control'] = 'max-age=60';
  return headers;
}
