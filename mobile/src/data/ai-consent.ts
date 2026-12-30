import { useSyncExternalStore } from 'react';

// Permission to use KILN's AI helpers. They send what a helper needs to Anthropic (the maker of
// Claude), so each person is asked once on each phone, before anything is sent (Apple requires it),
// and can change the answer in Settings. Nothing leaves the phone for the AI without a "yes":
// data/ai.ts checks here before every request.

export type AiConsent = 'yes' | 'no';

const keyFor = (userId: string) => `kiln.aiConsent:${userId}`;

let user: string | null = null;
let consent: AiConsent | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/** Who's signed in. Their earlier answer is read from the phone; the next person never gets it. */
export function setAiConsentUser(userId: string | null): void {
  if (userId === user) return;
  user = userId;
  consent = null;
  if (userId) {
    try {
      const saved = localStorage.getItem(keyFor(userId));
      if (saved === 'yes' || saved === 'no') consent = saved;
    } catch { /* No storage (private browser window): they're asked again. */ }
  }
  tell();
}

/** The signed-in person's answer; null until they've been asked. */
export const aiConsent = (): AiConsent | null => consent;

export function saveAiConsent(answer: AiConsent): void {
  if (!user) return;
  consent = answer;
  try { localStorage.setItem(keyFor(user), answer); } catch { /* Lasts until the app closes. */ }
  tell();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useAiConsent = (): AiConsent | null => useSyncExternalStore(subscribe, aiConsent, () => null);
