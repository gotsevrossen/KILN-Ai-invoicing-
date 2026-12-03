import { LEGAL } from '../legal/details.ts';

/** Saved with a new account (Supabase user metadata): when they agreed to the Terms of Use and Privacy Policy, and which ones. */
export type Agreement = { terms_accepted_at: string; terms_version: string };

/** The policies' own "last updated" date names the version agreed to. */
export const TERMS_VERSION = LEGAL.updated.en;

/** Which policies were opened on the "Before you start" page. */
export type Opened = { terms: boolean; privacy: boolean };

/** The "I agree" box can only be ticked once both policies were opened. */
export function canAgree(opened: Opened): boolean {
  return opened.terms && opened.privacy;
}

/** The agreement as of the moment they tapped "Agree and continue". */
export function agreement(at: Date): Agreement {
  return { terms_accepted_at: at.toISOString(), terms_version: TERMS_VERSION };
}
