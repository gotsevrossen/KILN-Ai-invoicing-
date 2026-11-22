// Downloads, checks and keeps language files on the phone. Everything it needs is passed in,
// so tests run without Expo; packs.ts binds the real fetch, hashing and storage.
import { englishCatalog, type AppLang } from './catalog.ts';
import { checkPack, PACK_MAX_BYTES } from './pack-check.ts';
import { LANG_CODE, parseManifest, type Manifest, type ManifestLanguage } from './pack-logic.ts';
import type { Lang } from './translate.ts';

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

/** The list of languages from the server, or null on any failure. A good list is kept for offline use. */
export async function fetchManifest({ fetcher, storage, baseUrl }: Pick<PackDeps, 'fetcher' | 'storage' | 'baseUrl'>): Promise<Manifest | null> {
  if (!baseUrl) return null;
  try {
    const res = await fetcher(`${baseUrl}/manifest.json`);
    if (!res.ok) return null;
    const manifest = parseManifest(JSON.parse(await res.text()));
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
