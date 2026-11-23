// Downloads, checks and keeps language files on the phone. Everything it needs is passed in,
// so tests run without Expo; packs.ts binds the real fetch, hashing and storage.
import { englishCatalog, type AppLang } from './catalog.ts';
import { checkPack, PACK_MAX_BYTES } from './pack-check.ts';
import { afterCheck, dueForCheck, LANG_CODE, parseManifest, type Manifest, type ManifestLanguage } from './pack-logic.ts';
import { translate, type Lang } from './translate.ts';

export type SavedPack = { code: string; file: string; name: string; speech: string[]; strings: Record<string, string> };
export type PackStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type PackDeps = {
  fetcher: typeof fetch;
  sha256: (text: string) => Promise<string>;
  storage: PackStore | null;
  /** The public language folder; null in example mode (no server). */
  baseUrl: string | null;
};

const APP_LANG = 'kiln.appLang';
const DOC_LANG = 'kiln.docLang';
const MANIFEST = 'kiln.langManifest';
const CHECKED_AT = 'kiln.langCheckedAt';
const packKey = (code: string) => `kiln.langPack.${code}`;

/**
 * The phone's or browser's localStorage, or null. Even looking at it throws when a browser blocks site data,
 * and the language code runs before any error screen, so it must never throw.
 */
export function phoneStorage(): PackStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// Phone storage can be missing (web pages rendered on the computer) or full. A failed read is "nothing saved".
function read(storage: PackStore | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function readJson(storage: PackStore | null, key: string): unknown {
  const text = read(storage, key);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const isLang = (v: unknown): v is Lang => v === 'en' || v === 'es';

/** Nothing published yet: the list is known, and it is empty. */
const EMPTY_MANIFEST: Manifest = { version: 0, languages: [] };

/** Storage answers a missing public file with 404, or with 400 and a "not found" body. */
async function notPublished(res: Response): Promise<boolean> {
  if (res.status === 404) return true;
  if (res.status !== 400) return false;
  try {
    return /not.?found/i.test(await res.text());
  } catch {
    return false;
  }
}

/**
 * The list of languages from the server. An empty list when nothing is published yet;
 * null when it can't be read (offline, server trouble, bad file). A good list is kept for offline use.
 */
export async function fetchManifest({ fetcher, storage, baseUrl }: Pick<PackDeps, 'fetcher' | 'storage' | 'baseUrl'>): Promise<Manifest | null> {
  if (!baseUrl) return null;
  try {
    const res = await fetcher(`${baseUrl}/manifest.json`);
    const manifest = res.ok ? parseManifest(JSON.parse(await res.text())) : (await notPublished(res)) ? EMPTY_MANIFEST : null;
    if (manifest) {
      try {
        storage?.setItem(MANIFEST, JSON.stringify(manifest));
      } catch {
        // not kept; the fresh list still works now
      }
    }
    return manifest;
  } catch {
    return null;
  }
}

/** The last list read from the server. */
export function loadCachedManifest(storage: PackStore | null): Manifest | null {
  return parseManifest(readJson(storage, MANIFEST));
}

/** Downloads one language file and checks it. Rejects on any problem; never saves anything. */
export async function downloadPack(lang: ManifestLanguage, { fetcher, sha256, baseUrl }: Pick<PackDeps, 'fetcher' | 'sha256' | 'baseUrl'>): Promise<SavedPack> {
  if (!baseUrl) throw new Error('No language server');
  const res = await fetcher(`${baseUrl}/${lang.file}`);
  if (!res.ok) throw new Error(`Language file answered ${res.status}`);
  const text = await res.text();
  if (new TextEncoder().encode(text).length > PACK_MAX_BYTES) throw new Error('Language file too big');
  if ((await sha256(text)).toLowerCase() !== lang.sha256) throw new Error('Language file hash mismatch');
  const checked = checkPack(JSON.parse(text), englishCatalog());
  if (!checked) throw new Error('Language file is not a list of texts');
  return { code: lang.code, file: lang.file, name: lang.name, speech: lang.speech, strings: checked.strings };
}

/** Keeps a checked file on the phone. Throws when storage is missing or full. */
export function savePack(pack: SavedPack, storage: PackStore | null): void {
  if (!storage) throw new Error('No phone storage');
  storage.setItem(packKey(pack.code), JSON.stringify(pack));
}

/** A saved file, checked again against this version of the app (texts may have changed since it was saved). */
export function loadPack(code: string, storage: PackStore | null): SavedPack | null {
  if (!LANG_CODE.test(code)) return null;
  const raw = readJson(storage, packKey(code));
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (p.code !== code || typeof p.file !== 'string' || typeof p.name !== 'string') return null;
  if (!Array.isArray(p.speech) || !p.speech.every((s) => typeof s === 'string')) return null;
  const checked = checkPack(p.strings, englishCatalog());
  if (!checked) return null;
  return { code, file: p.file, name: p.name, speech: p.speech, strings: checked.strings };
}

export function deletePack(code: string, storage: PackStore | null): void {
  try {
    storage?.removeItem(packKey(code));
  } catch {
    // nothing else to do; it is read again only if this language is picked
  }
}

/**
 * The languages to start with. First launch follows the phone. English or Spanish documents
 * match the app language. A downloaded language without its saved file falls back to the document language.
 */
export function savedLanguages(storage: PackStore | null, phone: Lang): { appLang: AppLang; docLang: Lang; pack: SavedPack | null } {
  const app = read(storage, APP_LANG);
  const doc = read(storage, DOC_LANG);
  if (isLang(app)) return { appLang: app, docLang: app, pack: null };
  if (app === null) return { appLang: phone, docLang: phone, pack: null };
  const docLang = isLang(doc) ? doc : 'en';
  const pack = loadPack(app, storage);
  return pack ? { appLang: app, docLang, pack } : { appLang: docLang, docLang, pack: null };
}

/** Remembers the person's languages. Not saved means they last until the app closes. */
export function saveLanguages(storage: PackStore | null, appLang: AppLang, docLang: Lang): void {
  try {
    storage?.setItem(APP_LANG, appLang);
    storage?.setItem(DOC_LANG, docLang);
  } catch {
    // not saved; the choice still applies until the app closes
  }
}

/** When the list of languages was last read, or null. */
export function loadCheckedAt(storage: PackStore | null): number | null {
  const text = read(storage, CHECKED_AT);
  const ms = text === null ? NaN : Number(text);
  return Number.isFinite(ms) ? ms : null;
}

export function saveCheckedAt(storage: PackStore | null, ms: number): void {
  try {
    storage?.setItem(CHECKED_AT, String(ms));
  } catch {
    // checked again next time the app opens
  }
}

const isDownloaded = (lang: AppLang) => lang !== 'en' && lang !== 'es';

export type DailyCheckDeps = {
  now: () => number;
  storage: PackStore | null;
  fetchManifest: () => Promise<Manifest | null>;
  downloadPack: (lang: ManifestLanguage) => Promise<SavedPack>;
  /** The languages in use right now. Read again after each wait: the person can switch meanwhile. */
  current: () => { appLang: AppLang; docLang: Lang; pack: SavedPack | null };
};

/**
 * What the daily check found. "saved": a newer file is kept for the next launch (screens keep the one in use).
 * "removed": the language was taken off the list; its file is already deleted, so switch to docLang and show the notice.
 */
export type DailyCheck = { action: 'none' } | { action: 'saved'; file: string } | { action: 'removed'; docLang: Lang; notice: string };

const NOTHING: DailyCheck = { action: 'none' };

/**
 * At most once a day, and only while a downloaded language is in use (English, Spanish and customer
 * pages ask nothing): reads the list of languages and keeps the one in use up to date.
 */
export async function runDailyCheck(deps: DailyCheckDeps): Promise<DailyCheck> {
  const { storage } = deps;
  if (!isDownloaded(deps.current().appLang)) return NOTHING;
  if (!dueForCheck(loadCheckedAt(storage), deps.now())) return NOTHING;
  const manifest = await deps.fetchManifest();
  // offline or server trouble: never switch, and not marked as checked so it runs again next time
  if (!manifest) return NOTHING;
  saveCheckedAt(storage, deps.now());
  const now = deps.current();
  const savedFile = isDownloaded(now.appLang) ? loadPack(now.appLang, storage)?.file ?? null : null;
  const next = afterCheck(now.appLang, savedFile, manifest);
  if (next.action === 'removed') {
    deletePack(now.appLang, storage);
    const notice = translate(now.docLang, 'language.removed', { language: now.pack?.name ?? now.appLang });
    return { action: 'removed', docLang: now.docLang, notice };
  }
  if (next.action !== 'update') return NOTHING;
  let pack: SavedPack;
  try {
    pack = await deps.downloadPack(next.lang);
  } catch {
    return NOTHING; // keep the file in use; tried again on the next daily check
  }
  // switched to another language while it downloaded: that file was deleted on purpose, so don't bring it back
  if (deps.current().appLang !== pack.code) return NOTHING;
  try {
    savePack(pack, storage);
  } catch {
    return NOTHING; // storage full: keep the file in use
  }
  return { action: 'saved', file: pack.file };
}
