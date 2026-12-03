// Usage analytics: the plain rules (no phone parts, so they can be tested). What's sent and when
// lives in data/analytics.ts; the server checks everything again (track_app_events()).
// Only page names (the route pattern, never ids), times and app opens. Never what anyone types.

export type EventName = 'screen' | 'app_open' | 'screen_error';

export interface AppEvent {
  name: EventName;
  /** When it happened, ISO time. */
  at: string;
  /** Route pattern, e.g. "job/[id]/invoice". */
  screen?: string;
  /** Time on the page (screen events only). */
  ms?: number;
  props?: Record<string, string | number | boolean>;
}

/** Events waiting to be sent; the oldest go first past this. */
export const MAX_QUEUE = 200;
/** Sent at most this many at a time (the server's limit). */
export const BATCH = 50;
/** Shorter visits are redirects or taps through, not reading. */
export const MIN_MS = 500;
/** A page left open longer than this counts as this long (the phone was likely put down). */
export const MAX_MS = 30 * 60 * 1000;

/**
 * The page's name from the router's segments: groups like "(tabs)" left out, "home" for the start
 * page. Dynamic parts stay as their pattern ("[id]"), so no job or customer id is ever sent.
 */
export function screenName(segments: readonly string[]): string {
  const parts = segments.filter((s) => s && !(s.startsWith('(') && s.endsWith(')')));
  const name = parts.join('/').toLowerCase().replace(/[^a-z0-9_/[\]-]/g, '_').slice(0, 80);
  return name || 'home';
}

/** A finished visit to a page, or null when it was too short to count. */
export function screenEvent(screen: string, startedAt: number, endedAt: number): AppEvent | null {
  const ms = endedAt - startedAt;
  if (!screen || ms < MIN_MS) return null;
  return { name: 'screen', screen, ms: Math.min(ms, MAX_MS), at: new Date(startedAt).toISOString() };
}

/** The queue with one more event, keeping only the newest MAX_QUEUE. */
export function addToQueue(queue: readonly AppEvent[], event: AppEvent): AppEvent[] {
  const next = [...queue, event];
  return next.length > MAX_QUEUE ? next.slice(next.length - MAX_QUEUE) : next;
}

/** The kind of error only ("TypeError"), never its message, which could hold someone's data. */
export function errorKind(e: unknown): string {
  const name = e instanceof Error ? e.name : '';
  return /^[A-Za-z]{1,40}$/.test(name) ? name : 'Error';
}
