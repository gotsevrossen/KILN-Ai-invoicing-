import type { AppLang } from '../i18n/catalog.ts';
import type { Lang } from '../i18n/index.tsx';
import { canHear } from '../i18n/pack-logic.ts';

// Voice note text helpers, kept apart from the phone's speech module so they can be tested.

export type VoiceLang = 'app' | Lang;

/**
 * The language a voice note is heard in, and the locale the phone listens for. "app" follows the app:
 * US English or US Spanish, or the downloaded language's own speech locale. A downloaded language
 * with no speech locale, or one this phone can't listen in (Bulgarian on an iPhone), is heard in
 * US English. `phoneLocales` is what the phone said it can hear, or null when it couldn't tell.
 */
export function voiceLocale(
  setting: VoiceLang,
  appLang: AppLang,
  appSpeech: string | null,
  phoneLocales: string[] | null = null,
): { lang: AppLang; locale: string } {
  if (setting === 'app') {
    const stock: Record<string, string> = { en: 'en-US', es: 'es-US' };
    if (stock[appLang]) return { lang: appLang, locale: stock[appLang] };
    if (!appSpeech) return { lang: appLang, locale: 'en-US' };
    if (!canHear([appSpeech], phoneLocales)) return { lang: 'en', locale: 'en-US' };
    return { lang: appLang, locale: appSpeech };
  }
  return { lang: setting, locale: setting === 'es' ? 'es-US' : 'en-US' };
}

/** The name, in its own language, of the locale the phone listens for. */
export function voiceLabel(locale: string, appSpeech: string | null, appLangName: string | null): string {
  if (locale === 'en-US') return 'English';
  if (locale === 'es-US') return 'Español';
  if (locale === appSpeech && appLangName) return appLangName;
  return locale;
}

/**
 * Joins what the phone heard. Android sends each pause as its own final piece; iOS sends one
 * growing text. `finals` are the pieces already done, `partial` the one still being heard.
 */
export function joinHeard(finals: string[], partial: string): string {
  return [...finals, partial].map((s) => s.trim()).filter(Boolean).join(' ');
}
