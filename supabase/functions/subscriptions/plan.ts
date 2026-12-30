// What RevenueCat says about a business's KILN subscription, turned into the row KILN saves.
// Plain logic, no network, so it can be tested. The answer is always the subscriber's current
// state from RevenueCat's own API, never a single notice: notices can arrive twice or out of order.

/** The RevenueCat entitlement every KILN plan unlocks. */
export const ENTITLEMENT = 'kiln_pro';

export type Status = 'trial' | 'active' | 'grace' | 'expired';
export type Store = 'apple' | 'google' | 'web' | null;

export interface Plan {
  status: Status;
  store: Store;
  productId: string | null;
  expiresAt: string | null;
  /** false: the owner canceled in the store, and the plan ends on expiresAt. */
  renews: boolean | null;
  /** A store test purchase. Apple's reviewers buy with these; they run out by themselves in hours or days. */
  sandbox: boolean;
}

// The parts of RevenueCat's subscriber answer (GET /v1/subscribers/{id}) KILN reads.
interface Entitlement { product_identifier?: unknown; expires_date?: unknown; grace_period_expires_date?: unknown }
interface Subscription {
  store?: unknown; period_type?: unknown; is_sandbox?: unknown; refunded_at?: unknown; unsubscribe_detected_at?: unknown; grace_period_expires_date?: unknown;
}
export interface Subscriber {
  entitlements?: Record<string, Entitlement | undefined>;
  subscriptions?: Record<string, Subscription | undefined>;
}

const time = (v: unknown): number | null => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

const STORES: Record<string, Store> = { app_store: 'apple', mac_app_store: 'apple', play_store: 'google', stripe: 'web', rc_billing: 'web' };

/** The purchase behind an entitlement. Google Play ids can carry the base plan ("kiln_team_4_6:monthly") in one place only. */
function purchaseOf(subscriber: Subscriber, productId: string): Subscription | undefined {
  const all = subscriber.subscriptions ?? {};
  const base = (id: string) => id.split(':')[0];
  return all[productId] ?? Object.entries(all).find(([id]) => base(id) === base(productId))?.[1];
}

/**
 * The plan to save. Test purchases (sandbox) are saved as such, and count unless `allowSandbox` is off.
 * An entitlement whose purchase can't be found throws, so RevenueCat tries again: refunds, trials and
 * test purchases can't be told apart without it.
 */
export function planFrom(subscriber: Subscriber | null | undefined, now: number, allowSandbox: boolean): Plan {
  const none: Plan = { status: 'expired', store: null, productId: null, expiresAt: null, renews: null, sandbox: false };
  const ent = subscriber?.entitlements?.[ENTITLEMENT];
  if (!ent || typeof ent.product_identifier !== 'string' || ent.product_identifier.length > 120) return none;
  const productId = ent.product_identifier;
  const sub = purchaseOf(subscriber!, productId);
  if (!sub) throw new Error('purchase_missing');
  const sandbox = sub.is_sandbox === true;
  const renews = !sub.unsubscribe_detected_at;
  const store = STORES[String(sub.store)] ?? null;
  const expires = time(ent.expires_date);
  // KILN sells subscriptions only: an entitlement with no end date isn't one of them
  if (expires === null) return { ...none, productId, store, sandbox };
  if (sandbox && !allowSandbox) return { ...none, productId, store, sandbox };
  if (sub.refunded_at) return { status: 'expired', store, productId, expiresAt: new Date(Math.min(expires, now)).toISOString(), renews: false, sandbox };
  const grace = time(sub.grace_period_expires_date) ?? time(ent.grace_period_expires_date);
  const end = Math.max(expires, grace ?? 0);
  const expiresAt = new Date(end).toISOString();
  if (end <= now) return { status: 'expired', store, productId, expiresAt, renews, sandbox };
  if (expires <= now) return { status: 'grace', store, productId, expiresAt, renews, sandbox };
  return { status: sub.period_type === 'trial' ? 'trial' : 'active', store, productId, expiresAt, renews, sandbox };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The businesses a RevenueCat notice is about: the app signs in to RevenueCat with the business id.
 * Moving a purchase to another business (restoring it there) names both, and both must be checked.
 */
export function businessesOf(event: unknown): string[] {
  if (!event || typeof event !== 'object') return [];
  const e = event as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 20) : [v]);
  const ids = ['app_user_id', 'original_app_user_id', 'aliases', 'transferred_from', 'transferred_to'].flatMap((key) => list(e[key]));
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && UUID.test(id)).map((id) => id.toLowerCase()))];
}

/** Compares two secrets in time that doesn't depend on where they differ. */
export function sameSecret(supplied: string | null, expected: string): boolean {
  if (supplied === null) return false;
  const a = new TextEncoder().encode(supplied);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}
