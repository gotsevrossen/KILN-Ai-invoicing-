# Sign-in and create account: design (Dec 3, 2026)

## Why

The sign-in page shows too much at once: language picker, two outline buttons, policy text and links, two footer buttons. Owners are not techy and want fewer taps and less to read. New accounts also need to accept the Terms of Use and Privacy Policy before the account exists, like most apps.

## Goals

- Sign-in is calm: a welcome page with two choices, then a short form.
- The language picker appears only when making an account, never when signing in.
- Creating an account requires ticking "I agree" to the Terms of Use and Privacy Policy first. KILN saves when and which version.
- The loading screen is the plain orange spinning wheel everywhere.

## Non-goals

- Apple and Google sign-in (they come with the developer accounts; they will sit on the welcome page).
- Asking existing accounts to accept the policies again.
- Fancy loading animations (Rossen chose the plain wheel).

## Approaches considered

- **A. Plain and short:** one page, form plus small links. Simple, but the page still mixes signing in and joining.
- **B. Orange welcome:** A with an orange band on top. Same content, more brand.
- **C. Two doors (chosen by Rossen):** a welcome page with only Sign in and Create account, then a separate form for each. Fewest things per page; one extra tap to sign in.

## Design

**Welcome page** (`/sign-in`, first view): big KILN logo mark, "KILN", one line under it ("Invoices from the job site"). At the bottom: **Sign in** (orange, big), **Create account** (outline), and a small link "Joining a team? Enter your code".

**Sign in:** Back, title "Sign in", Email, Password, "Forgot password?" as a small left-aligned link, an "I was invited to a team" button (Rossen, Dec 3), big **Sign in** button at the bottom. No language picker, no policy text. "Forgot password?" opens the existing reset flow (unchanged).

**Create account, step 1 of 2 — "Before you start":** two rows, Terms of Use and Privacy Policy, each with a short summary line and "Read ›" (opens the existing `/terms` or `/privacy` page). A checkbox "I have read and agree to the Terms of Use and the Privacy Policy." The box stays locked until both policies were opened (each row shows a check once opened, with the hint "Open both documents above to tick the box."); **Agree and continue** is disabled until it's ticked (Rossen, Dec 3).

**Create account, step 2 of 2:** Back, title "Create account", Language (English / Español / Other, the existing `LanguageChoice`), Email, Password, Type it again, show/hide, big **Create account**. The email-code step after it is unchanged.

**Saving the agreement:** `signUp` passes user metadata `terms_accepted_at` (time of tapping Agree) and `terms_version` (the policies' date, `LEGAL.updated.en`). No database change.

**Joining a team:** the link keeps today's behavior (`?join=1`; after signing in or creating the account the person goes on to enter the code). With `join` set, the welcome page shows the existing "sign in first" notice above the two buttons.

**Loading:** one shared loader (orange `ActivityIndicator` plus a line of text) used by the root access check (today plain text) and the tabs layout.

**Text:** new lines go in `en.ts` and `es.ts`; French, Italian and Bulgarian get them too, translated by hand (no API key).

## Calls made by Claude (Rossen can change these)

- The welcome line reads "Invoices from the job site" / "Facturas desde la obra".
- The join page keeps its language picker (it's after sign-in, not part of it).
- Back on step 2 returns to step 1 with the box still ticked; Back on step 1 returns to the welcome page.
- Existing accounts are not asked to accept again.

## Left to the builder

Exact spacing and sizes (follow the mockup and `theme/tokens.ts`), keeping the existing reset-password and email-code steps working, and tests for the agreement gate.
