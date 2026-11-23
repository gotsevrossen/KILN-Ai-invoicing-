// Phones: localStorage must be installed before it's read
import '@/lib/storage-install';

import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

import type { AppLang } from './catalog';
import type { Manifest, ManifestLanguage } from './pack-logic';
import * as store from './pack-store';
import type { SavedPack } from './pack-store';
import type { Lang } from './translate';

export type { SavedPack };

// The same server address lib/supabase uses. No server (example mode): no downloaded languages.
const serverUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;

/** The public folder with the list of languages and their files, or null in example mode. */
export const languagesUrl: string | null = serverUrl ? `${serverUrl}/storage/v1/object/public/app-languages` : null;

const storage = store.phoneStorage;
const sha256 = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);

export function fetchManifest(fetcher: typeof fetch = fetch): Promise<Manifest | null> {
  return store.fetchManifest({ fetcher, storage: storage(), baseUrl: languagesUrl });
}

export function downloadPack(lang: ManifestLanguage, fetcher: typeof fetch = fetch, hash: (text: string) => Promise<string> = sha256): Promise<SavedPack> {
  return store.downloadPack(lang, { fetcher, sha256: hash, baseUrl: languagesUrl });
}

export const savePack = (pack: SavedPack): void => store.savePack(pack, storage());
export const loadPack = (code: string): SavedPack | null => store.loadPack(code, storage());
export const deletePack = (code: string): void => store.deletePack(code, storage());
export const loadCachedManifest = (): Manifest | null => store.loadCachedManifest(storage());
export const savedLanguages = (phone: Lang) => store.savedLanguages(storage(), phone);
export const saveLanguages = (appLang: AppLang, docLang: Lang): void => store.saveLanguages(storage(), appLang, docLang);
export const loadCheckedAt = (): number | null => store.loadCheckedAt(storage());
export const saveCheckedAt = (ms: number): void => store.saveCheckedAt(storage(), ms);

/** The daily check with the real clock, server and storage. */
export const runDailyCheck = (current: store.DailyCheckDeps['current']): Promise<store.DailyCheck> =>
  store.runDailyCheck({ now: Date.now, storage: storage(), fetchManifest: () => fetchManifest(), downloadPack: (lang) => downloadPack(lang), current });
