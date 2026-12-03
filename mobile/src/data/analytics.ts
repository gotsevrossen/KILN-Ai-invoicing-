import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { addToQueue, BATCH, type AppEvent } from '@/lib/analytics';
import { supabase } from '@/lib/supabase';

// Usage analytics on KILN's own server (track_app_events(), migration 20261203120000).
// Kept in memory and sent in batches: every 30 seconds, when 20 are waiting, and when the app goes
// to the background. Off in example mode and when the person turns off Settings → "Share how I use KILN".

const OFF_KEY = 'kiln.usageOff';
const SEND_AT = 20;

let queue: AppEvent[] = [];
let sending = false;
let screen = '';

/** Whether this phone shares usage (on unless the person turned it off). */
export function usageSharing(): boolean {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(OFF_KEY) !== '1';
  } catch {
    return true;
  }
}

export function setUsageSharing(on: boolean): void {
  try {
    if (on) localStorage.removeItem(OFF_KEY);
    else localStorage.setItem(OFF_KEY, '1');
  } catch {
    // no storage (private browser window): the choice lasts until the app closes
  }
  if (!on) queue = [];
}

/** Adds an event to send (nothing in example mode or with sharing off). */
export function track(event: AppEvent): void {
  if (!supabase || !usageSharing()) return;
  queue = addToQueue(queue, event);
  if (queue.length >= SEND_AT) void flush();
}

/** Events waiting for a previous account are never sent as the next one. */
export function clearQueue(): void {
  queue = [];
}

/** The page open now, for an error event (the error page doesn't know where it is). */
export const currentScreen = () => screen;
export function setCurrentScreen(name: string): void {
  screen = name;
}

/** Sends what's waiting. Without signal it keeps them for next time; a server refusal drops them. */
export async function flush(): Promise<void> {
  if (sending || !supabase || !queue.length) return;
  sending = true;
  const batch = queue.slice(0, BATCH);
  try {
    const { error } = await supabase.rpc('track_app_events', {
      p_events: batch,
      p_platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web',
      p_version: Constants.expoConfig?.version ?? '',
    });
    // a code means the server answered and said no (signed out, older server): retrying won't help
    if (!error || error.code) queue = queue.filter((e) => !batch.includes(e));
  } catch {
    // no signal: try again later
  } finally {
    sending = false;
  }
}
