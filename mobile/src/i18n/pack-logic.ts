// Rules for the list of downloadable languages (the manifest) and when to check it.
import type { AppLang } from './catalog.ts';

export type ManifestLanguage = { code: string; name: string; english: string; speech: string[]; file: string; sha256: string; keys: string };
export type Manifest = { version: number; languages: ManifestLanguage[] };

export const LANG_CODE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const FILE = /^[A-Za-z-]+\.v\d+\.json$/;
const SHA = /^[0-9a-f]{64}$/;
const DAY_MS = 24 * 3600_000;

const isText = (v: unknown): v is string => typeof v === 'string';

function parseLanguage(raw: unknown): ManifestLanguage | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  if (!isText(l.code) || !LANG_CODE.test(l.code) || l.code === 'en' || l.code === 'es') return null;
  if (!isText(l.file) || !FILE.test(l.file)) return null;
  if (!isText(l.sha256) || !SHA.test(l.sha256)) return null;
  if (!Array.isArray(l.speech) || l.speech.length === 0 || !l.speech.every(isText)) return null;
  if (!isText(l.name) || !isText(l.english) || !isText(l.keys)) return null;
  return { code: l.code, name: l.name, english: l.english, speech: l.speech, file: l.file, sha256: l.sha256, keys: l.keys };
}

/** Reads the manifest, dropping any language entry that is not safe to use. */
export function parseManifest(raw: unknown): Manifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.version !== 'number' || !Array.isArray(m.languages)) return null;
  const languages = m.languages.map(parseLanguage).filter((l): l is ManifestLanguage => l !== null);
  return { version: m.version, languages };
}

const norm = (code: string) => code.replace(/_/g, '-').toLowerCase();

/**
 * True when the phone can understand one of these speech locales. null means the phone can't tell,
 * so it is assumed to hear them. Every language is offered either way; a phone that can't hear one
 * takes voice notes in English instead.
 */
export function canHear(speech: string[], phoneLocales: string[] | null): boolean {
  if (phoneLocales === null) return true;
  const phone = new Set(phoneLocales.map(norm));
  return speech.some((s) => phone.has(norm(s)));
}

/**
 * True when the list was never checked, the last check was a day or more ago, or the last check
 * looks like it is in the future (the phone's clock moved back), which would otherwise wait for days.
 */
export function dueForCheck(lastCheckMs: number | null, nowMs: number): boolean {
  if (lastCheckMs === null) return true;
  const elapsed = nowMs - lastCheckMs;
  return elapsed < 0 || elapsed >= DAY_MS;
}

/** What to do with the language in use once a fresh manifest is read. */
export function afterCheck(
  current: AppLang,
  savedFile: string | null,
  manifest: Manifest | null,
): { action: 'keep' } | { action: 'update'; lang: ManifestLanguage } | { action: 'removed' } {
  if (current === 'en' || current === 'es' || !manifest) return { action: 'keep' };
  const lang = manifest.languages.find((l) => l.code === current);
  if (!lang) return { action: 'removed' };
  return lang.file === savedFile ? { action: 'keep' } : { action: 'update', lang };
}
