// Which heading font the screens use. Archivo (KILN's look) has Latin letters only, so a downloaded
// language written in Cyrillic (Bulgarian, Ukrainian, Russian, Serbian…) switches headings and money
// to Inter Tight, which has the same weights and both alphabets. Kept apart from React so it can be tested.

export type FontScript = 'latin' | 'cyrillic';

export type FontSet = { black: string; bold: string; semi: string; medium: string };

export const LATIN_FONTS: FontSet = {
  black: 'Archivo_800ExtraBold',
  bold: 'Archivo_700Bold',
  semi: 'Archivo_600SemiBold',
  medium: 'Archivo_500Medium',
};

export const CYRILLIC_FONTS: FontSet = {
  black: 'InterTight_800ExtraBold',
  bold: 'InterTight_700Bold',
  semi: 'InterTight_600SemiBold',
  medium: 'InterTight_500Medium',
};

const CYRILLIC = /[Ѐ-ӿ]/;

/**
 * The alphabet a language file is written in. Cyrillic when most lines that have letters use Cyrillic
 * letters (product names like KILN, Stripe or Apple Pay stay in Latin letters in every language).
 */
export function scriptOf(strings: Record<string, string> | null | undefined): FontScript {
  if (!strings) return 'latin';
  let letters = 0;
  let cyrillic = 0;
  for (const raw of Object.values(strings)) {
    // %{name} placeholders are code, not words
    const text = raw.replace(/%\{[^}]*\}/g, '');
    if (!/\p{L}/u.test(text)) continue;
    letters += 1;
    if (CYRILLIC.test(text)) cyrillic += 1;
  }
  return letters > 0 && cyrillic * 2 > letters ? 'cyrillic' : 'latin';
}

export function fontsFor(script: FontScript): FontSet {
  return script === 'cyrillic' ? CYRILLIC_FONTS : LATIN_FONTS;
}

const ROLE: Record<string, keyof FontSet> = Object.fromEntries(
  (Object.keys(LATIN_FONTS) as (keyof FontSet)[]).map((role) => [LATIN_FONTS[role], role]),
);

/** The same weight in the given set for one of KILN's Latin font names; anything else is kept. */
export function swapFamily(family: string | undefined, set: FontSet): string | undefined {
  if (!family) return family;
  const role = ROLE[family];
  return role ? set[role] : family;
}
