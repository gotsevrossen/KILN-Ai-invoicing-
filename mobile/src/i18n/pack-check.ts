// Checks a downloaded language file before the app uses it. Bad lines are dropped; the English text shows instead.
export const PACK_MAX_BYTES = 300_000;
export const STRING_MAX = 2000;
export const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;

/** Names of the %{name} slots in a text, sorted, no repeats. */
export function placeholders(s: string): string[] {
  return [...new Set([...s.matchAll(/%\{(\w+)\}/g)].map((m) => m[1]))].sort();
}

/** The English text a translated key must match. Extra plural forms follow the English "other" form. */
function englishFor(key: string, english: Record<string, string>): string | null {
  if (Object.hasOwn(english, key)) return english[key];
  const dot = key.lastIndexOf('.');
  if (dot < 0) return null;
  const form = key.slice(dot + 1);
  const other = `${key.slice(0, dot)}.other`;
  return (PLURAL_FORMS as readonly string[]).includes(form) && Object.hasOwn(english, other) ? english[other] : null;
}

/** Keeps the good lines of a language file. Returns null when the file is not a plain object. */
export function checkPack(raw: unknown, english: Record<string, string>): { strings: Record<string, string>; dropped: string[] } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const strings: Record<string, string> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    const source = englishFor(key, english);
    if (
      source !== null &&
      typeof value === 'string' &&
      value.length <= STRING_MAX &&
      placeholders(value).join(',') === placeholders(source).join(',')
    ) {
      strings[key] = value;
    } else {
      dropped.push(key);
    }
  }
  return { strings, dropped };
}
