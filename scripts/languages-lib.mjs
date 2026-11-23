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
