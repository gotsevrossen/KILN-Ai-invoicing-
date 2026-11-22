// Text kept outside en.ts/es.ts (team, account, cleanup…), in any app language.
// A downloaded file carries these lines under "side.<name>.<path>"; a missing line stays English.
import { SIDE_TEXTS, type AppLang, type SideNs } from './catalog.ts';
import { registeredPack } from './translate.ts';

const made = new Map<string, object>();

/** A copy of the English object with each text swapped for the file's line, when it has one. */
function swap(node: object, prefix: string, strings: Record<string, string>): object {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    const path = `${prefix}.${key}`;
    if (typeof value === 'string') out[key] = Object.hasOwn(strings, path) ? strings[path] : value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) out[key] = swap(value, path, strings);
    else out[key] = value;
  }
  return out;
}

/** The side text object for a language: Spanish and English as they are, a downloaded language over English. */
export function localized<T extends object>(ns: SideNs, lang: AppLang): T {
  const side = SIDE_TEXTS[ns];
  if (lang === 'es') return side.es as T;
  const pack = lang === 'en' ? undefined : registeredPack(lang);
  if (!pack) return side.en as T;
  const id = `${ns}|${lang}|${pack.file}`;
  let text = made.get(id);
  if (!text) {
    text = swap(side.en, `side.${ns}`, pack.strings);
    made.set(id, text);
  }
  return text as T;
}
