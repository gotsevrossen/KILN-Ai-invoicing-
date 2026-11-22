// The one translator for the whole app: English, Spanish, and a downloaded language once it is registered.
// No React or Expo here, so tests can load it.
import { I18n } from 'i18n-js';

import { englishCatalog, unflatten, type AppLang } from './catalog.ts';
import en, { type TKey } from './en.ts';
import es from './es.ts';
import { PLURAL_FORMS } from './pack-check.ts';
import type { SavedPack } from './pack-store.ts';

export type Lang = 'en' | 'es';
export type TOptions = Record<string, string | number>;

const i18n = new I18n({ en, es });
i18n.defaultLocale = 'en';
i18n.enableFallback = true;

const registered = new Map<string, SavedPack>();

/** Text in a given language. A key the language lacks shows in English. */
export function translate(lang: AppLang, key: TKey, options?: TOptions): string {
  return i18n.t(key, { ...options, locale: lang });
}

/** The downloaded file in use for a language, if any. */
export function registeredPack(code: string): SavedPack | undefined {
  return registered.get(code);
}

/** A plural group the file only partly covers still needs "other", or a count would show nothing. Takes it from English. */
function withOther(strings: Record<string, string>): Record<string, string> {
  const english = englishCatalog();
  const out = { ...strings };
  for (const key of Object.keys(strings)) {
    const dot = key.lastIndexOf('.');
    if (dot < 0 || !(PLURAL_FORMS as readonly string[]).includes(key.slice(dot + 1))) continue;
    const other = `${key.slice(0, dot)}.other`;
    if (!Object.hasOwn(out, other) && Object.hasOwn(english, other)) out[other] = english[other];
  }
  return out;
}

/** The language's own plural rule (Polish: 1 / 2–4 / 5+), or one/other when the phone can't tell. "other" is always tried last. */
function pluralizer(code: string): (i18n: I18n, count: number) => string[] {
  let rules: Intl.PluralRules | null = null;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function') rules = new Intl.PluralRules(code);
  } catch {
    rules = null;
  }
  return (_i18n, count) => {
    const form = rules ? rules.select(count) : count === 1 ? 'one' : 'other';
    return form === 'other' ? ['other'] : [form, 'other'];
  };
}

/** Makes a downloaded language usable by `translate`. Replaces any earlier file of the same language. */
export function registerPack(pack: SavedPack): void {
  delete (i18n.translations as Record<string, unknown>)[pack.code];
  i18n.store({ [pack.code]: unflatten(withOther(pack.strings)) });
  i18n.pluralization.register(pack.code, pluralizer(pack.code));
  registered.set(pack.code, pack);
}
