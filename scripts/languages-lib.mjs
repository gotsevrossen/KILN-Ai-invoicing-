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

/** Error text when the app would silently drop any entry of the manifest, else null. */
export function manifestProblem(manifest) {
  const parsed = parseManifest(manifest);
  if (!parsed || parsed.languages.length !== manifest.languages.length) return 'The manifest has an entry the app would ignore (check code, file name, speech and sha256 in languages/meta.json).';
  return null;
}
