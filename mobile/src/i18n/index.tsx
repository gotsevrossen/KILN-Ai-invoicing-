import { getLocales } from 'expo-localization';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { AppLang } from './catalog';
import { type TKey } from './en';
import type { ManifestLanguage } from './pack-logic';
import { deletePack, downloadPack, runDailyCheck, savedLanguages, saveLanguages, savePack, type SavedPack } from './packs';
import { fontsFor, LATIN_FONTS, scriptOf, type FontSet } from '../theme/font-script';
import { registerPack, translate, type Lang, type TOptions } from './translate';

export type { AppLang, Lang, TOptions };
export { registerPack, translate };
export type TFn = (key: TKey, options?: TOptions) => string;

function deviceLang(): Lang {
  return getLocales()[0]?.languageCode === 'es' ? 'es' : 'en';
}

/** Locale for money and dates. US English or US Spanish. */
export function localeFor(lang: Lang): string {
  return lang === 'es' ? 'es-US' : 'en-US';
}

type Langs = { appLang: AppLang; docLang: Lang; pack: SavedPack | null };

// Read before the first screen draws, so a downloaded language never flashes English.
const initial: Langs = savedLanguages(deviceLang());
if (initial.pack) registerPack(initial.pack);

const isDownloaded = (lang: AppLang) => lang !== 'en' && lang !== 'es';

type LangContext = {
  /** What this person's screens are in: 'en', 'es' or a downloaded code. */
  appLang: AppLang;
  /** Language for documents when no customer is known yet. Always English or Spanish. */
  docLang: Lang;
  /**
   * The downloaded app language's code (e.g. 'pt-BR'), for KILN's AI to answer the owner in;
   * undefined for English and Spanish, where the AI answers in docLang as before. Never used for
   * text a customer reads.
   */
  ownerLang: AppLang | undefined;
  /** English or Spanish for both screens and documents. */
  setLang: (lang: Lang) => void;
  /** Downloads, checks and saves a language, then switches screens to it. Throws on failure and changes nothing. */
  chooseLanguage: (lang: ManifestLanguage) => Promise<void>;
  setDocLang: (lang: Lang) => void;
  /** The phone's speech locale for a downloaded language, else null. */
  appSpeech: string | null;
  /** The downloaded language's own name (e.g. "Português"), else null. */
  appLangName: string | null;
  /** Shown once when the downloaded language was taken off the list and KILN switched back. */
  removedNotice: string | null;
  clearRemovedNotice: () => void;
  t: TFn;
  /** Heading and money fonts for the screen language: Archivo, or Inter Tight for a Cyrillic language. */
  fonts: FontSet;
};

const Ctx = createContext<LangContext | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [langs, setLangs] = useState<Langs>(initial);
  const [removedNotice, setRemovedNotice] = useState<string | null>(null);
  // the languages right now, for callbacks that outlive a render (only apply changes them)
  const latest = useRef(langs);

  const apply = useCallback((next: Langs) => {
    const before = latest.current.appLang;
    if (isDownloaded(before) && before !== next.appLang) deletePack(before);
    latest.current = next;
    saveLanguages(next.appLang, next.docLang);
    setLangs(next);
  }, []);

  const setLang = useCallback((lang: Lang) => apply({ appLang: lang, docLang: lang, pack: null }), [apply]);

  const setDocLang = useCallback((docLang: Lang) => {
    const now = latest.current;
    // English or Spanish screens: documents follow them
    apply(isDownloaded(now.appLang) ? { ...now, docLang } : { appLang: docLang, docLang, pack: null });
  }, [apply]);

  const chooseLanguage = useCallback(async (lang: ManifestLanguage) => {
    const pack = await downloadPack(lang);
    savePack(pack);
    registerPack(pack);
    apply({ appLang: pack.code, docLang: latest.current.docLang, pack });
  }, [apply]);

  // At most once a day, only while a downloaded language is in use (rules in runDailyCheck): a newer file
  // is saved for next launch; a language taken off the list goes back to docLang.
  useEffect(() => {
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await runDailyCheck(() => latest.current);
        if (result.action === 'removed') {
          apply({ appLang: result.docLang, docLang: result.docLang, pack: null });
          setRemovedNotice(result.notice);
        }
      } catch {
        // never stops the app; checked again when it comes back to the front
      } finally {
        busy = false;
      }
    };
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => sub.remove();
  }, [apply]);

  const clearRemovedNotice = useCallback(() => setRemovedNotice(null), []);
  const { appLang, docLang, pack } = langs;
  const t = useCallback<TFn>((key, options) => translate(appLang, key, options), [appLang]);
  const fonts = useMemo(() => fontsFor(scriptOf(pack?.strings)), [pack]);
  const value = useMemo<LangContext>(() => ({
    appLang, docLang, ownerLang: isDownloaded(appLang) ? appLang : undefined, setLang, chooseLanguage, setDocLang,
    appSpeech: pack?.speech[0] ?? null, appLangName: pack?.name ?? null, removedNotice, clearRemovedNotice, t, fonts,
  }), [appLang, docLang, pack, setLang, chooseLanguage, setDocLang, removedNotice, clearRemovedNotice, t, fonts]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLang(): LangContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useLang must be used inside LanguageProvider');
  return ctx;
}

/**
 * Heading and money fonts for the screen language. For text not drawn with T (a plain Text or TextInput).
 * Archivo outside the language provider, so it is safe anywhere.
 */
export function useScreenFonts(): FontSet {
  return useContext(Ctx)?.fonts ?? LATIN_FONTS;
}

/** A translator for someone else's language (a customer's). */
export function useTFor(lang: Lang): TFn {
  return useCallback<TFn>((key, options) => translate(lang, key, options), [lang]);
}
