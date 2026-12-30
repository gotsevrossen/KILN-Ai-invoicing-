// The facts the Privacy Policy and Terms of Use show: the two people behind KILN (Rossen's call,
// Dec 3: no company yet; if one is formed, put its name here and change "two individuals" in the
// policies) and the contact email people use for privacy requests, account deletion help and legal notices.
// The text is a starting draft written to match how KILN works on Dec 30, 2026 (subscription, AI permission, email delivery), not legal advice:
// have a lawyer review it, and update it whenever KILN starts collecting or sharing something new.

export const LEGAL = {
  owners: ['Rossen Gotsev', 'Rohan Saxena'],
  email: 'kiln.app.support@gmail.com',
  /** Whose laws apply to the Terms of Use (Rossen's call, Nov 22). */
  state: 'Illinois',
  /** KILN's web address: customer links, these pages, and the account deletion page. */
  web: 'https://kiln.expo.app',
  updated: { en: 'December 30, 2026', es: '30 de diciembre de 2026' },
};

/** The people above, as the text reads them: "A and B" / "A y B". */
export const ownerNames = (lang: 'en' | 'es') => LEGAL.owners.join(lang === 'es' ? ' y ' : ' and ');

export interface LegalSection { heading: string; body: string[] }
export interface LegalDoc { title: string; intro: string[]; sections: LegalSection[] }

/** Puts the facts above into the text: {owner}, {email}, {state}, {web}. */
export function fillLegal(text: string, lang: 'en' | 'es' = 'en'): string {
  return text.replace(/\{(owner|email|state|web)\}/g, (_, key: 'owner' | 'email' | 'state' | 'web') =>
    key === 'owner' ? ownerNames(lang) : LEGAL[key]);
}
