import 'react-native-url-polyfill/auto';
import { authStorage } from './storage-install';

import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

// Values come from mobile/.env.local (never committed). See mobile/.env.example.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const passwordResetUrl = process.env.EXPO_PUBLIC_PASSWORD_RESET_URL ||
  (url === 'https://ssjshfjkkgcqjvvsjsnk.supabase.co' ? 'https://kiln.expo.app/reset-password' : undefined);

/** Recovery must not replace the user's ordinary app session or persist recovery tokens. */
export function recoveryClient(): SupabaseClient | null {
  return url && key ? createClient(url, key, {
    auth: { storageKey: 'kiln-password-recovery', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) : null;
}

/**
 * The Supabase client, or null when no server is set up. With no server the app
 * runs in example mode (example data in memory), like before.
 * The publishable key is safe in the app: Row Level Security decides what each
 * user can see. Secret keys (Claude, Stripe, Deepgram…) live only on the server.
 */
// The web build also renders pages once on the computer (no browser there, so no
// localStorage). Sessions are only kept where storage exists: phones and browsers.
const hasStorage = !!authStorage;

// the name supabase-js gives the saved sign-in by default, spelled out so it can be read back without signal
const sessionKey = url ? `sb-${new URL(url).hostname.split('.')[0]}-auth-token` : '';

export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: {
          storage: authStorage,
          storageKey: sessionKey,
          autoRefreshToken: hasStorage,
          persistSession: hasStorage,
          detectSessionInUrl: false,
        },
      })
    : null;

/**
 * The sign-in saved on this phone, even when it's past its hour and can't be renewed for lack of signal.
 * Only says whose saved work to show: the server still refuses it until it's renewed.
 */
export async function savedSession(): Promise<Session | null> {
  try {
    const value = JSON.parse(await authStorage?.getItem(sessionKey) ?? 'null') as Partial<Session> | null;
    return value && typeof value.refresh_token === 'string' && typeof value.user?.id === 'string' ? value as Session : null;
  } catch {
    return null;
  }
}

/** Removes the saved sign-in from this phone without asking the server (no signal, or the server is down). */
export async function dropSavedSession(): Promise<void> {
  await authStorage?.removeItem(sessionKey);
}

// keep the session fresh only while the app is open
if (supabase && hasStorage) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
