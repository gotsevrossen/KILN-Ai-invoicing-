// What KILN keeps on the phone for one person so it works without signal, and clearing it when they
// sign out, so the next person holding the phone can't find their customers.

/** Views kept for offline use. Anything listed under WAITING may also hold work the server doesn't have yet. */
const CACHES = ['kiln.crew-cache:', 'kiln.membership:'];
const WAITING = ['kiln.offline.v1:', 'kiln.crew-outbox:'];

/** Unsent work in a saved record. One that can't be read is treated as waiting, never thrown away. */
export function hasUnsent(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const record = JSON.parse(raw) as { entries?: unknown[]; refused?: unknown[] } | null;
    return !!record && (!!record.entries?.length || !!record.refused?.length);
  } catch {
    return true;
  }
}

/**
 * Removes this person's saved views from the phone. Work that hasn't reached the server stays, and is
 * sent the next time they sign in here. Returns true when some of it had to stay.
 */
export function clearPhoneData(storage: Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>, userId: string): boolean {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => k !== null);
  const mine = (prefixes: string[]) => keys.filter((key) => prefixes.some((p) => key === p + userId || key.startsWith(`${p}${userId}:`)));
  let kept = false;
  for (const key of mine(CACHES)) storage.removeItem(key);
  for (const key of mine(WAITING)) {
    if (hasUnsent(storage.getItem(key))) kept = true;
    else storage.removeItem(key);
  }
  return kept;
}
