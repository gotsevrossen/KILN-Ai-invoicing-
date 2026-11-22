import type { AppLang } from '../i18n/catalog.ts';
import type { Lang } from '../i18n/index.tsx';

// Voice note text helpers, kept apart from the phone's speech module so they can be tested.

export type VoiceLang = 'app' | Lang;

/**
 * The language a voice note is heard in, and the locale the phone listens for. "app" follows the app:
 * US English or US Spanish, or the downloaded language's own speech locale (US English if it has none).
 */
export function voiceLocale(setting: VoiceLang, appLang: AppLang, appSpeech: string | null): { lang: AppLang; locale: string } {
  if (setting === 'app') {
    const stock: Record<string, string> = { en: 'en-US', es: 'es-US' };
    return { lang: appLang, locale: stock[appLang] ?? appSpeech ?? 'en-US' };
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
