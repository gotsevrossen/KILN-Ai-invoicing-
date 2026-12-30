// KILN's own subscription: plans by team size, and what the app shows from the server's answer
// (my_subscription(), migration 20261122130000). Plain logic, no phone parts, so it can be tested.
// The server enforces everything; this only decides what to show.

export type PlanId = 'team_1_3' | 'team_4_6' | 'team_7_plus';
export type Period = 'monthly' | 'yearly';

export interface PlanInfo {
  id: PlanId;
  /** People the plan covers; null: no limit. */
  limit: number | null;
}

/** Smallest first. Store product ids are `kiln_<id>` (monthly) and `kiln_<id>_yearly`. */
export const PLANS: PlanInfo[] = [
  { id: 'team_1_3', limit: 3 },
  { id: 'team_4_6', limit: 6 },
  { id: 'team_7_plus', limit: null },
];

export const productId = (plan: PlanId, period: Period) => `kiln_${plan}${period === 'yearly' ? '_yearly' : ''}`;

/** The plan and period of a store product. Google Play ids look like "kiln_team_4_6:monthly". */
export function productPlan(product: string | null | undefined): { plan: PlanId; period: Period } | null {
  const base = (product ?? '').split(':')[0];
  const match = /^kiln_(team_1_3|team_4_6|team_7_plus)(_yearly)?$/.exec(base);
  return match ? { plan: match[1] as PlanId, period: match[2] ? 'yearly' : 'monthly' } : null;
}

/** A smaller plan, or the other billing period of the same plan, starts at the next renewal; a bigger one starts right away. */
export function startsAtRenewal(current: { plan: PlanId; period: Period } | null, next: { plan: PlanId; period: Period }): boolean {
  if (!current) return false;
  const rank = (id: PlanId) => PLANS.findIndex((p) => p.id === id);
  return rank(next.plan) < rank(current.plan) || (next.plan === current.plan && next.period !== current.period);
}

export const fits = (plan: PlanInfo, teamSize: number) => plan.limit === null || teamSize <= plan.limit;

/** The cheapest plan that covers the team. */
export function planForTeam(teamSize: number): PlanInfo {
  return PLANS.find((p) => fits(p, teamSize)) ?? PLANS[PLANS.length - 1];
}

export type Status = 'comped' | 'trial' | 'active' | 'grace' | 'expired';

export interface Subscription {
  /** The paywall is switched on at the server. While it's off, nothing is shown or blocked. */
  enforced: boolean;
  hasAccess: boolean;
  /** This person may add new work (false when beyond the plan's team size for 7 days). */
  canWrite: boolean;
  /** null: the business never subscribed. */
  status: Status | null;
  store: 'apple' | 'google' | 'web' | 'kiln' | null;
  productId: string | null;
  expiresAt: string | null;
  teamLimit: number | null;
  teamSize: number;
  overLimitSince: string | null;
  /** false: canceled in the store, so it ends on expiresAt instead of renewing. */
  renews: boolean;
  role: 'owner' | 'manager' | 'crew' | null;
}

const STATUSES: Status[] = ['comped', 'trial', 'active', 'grace', 'expired'];
const str = (v: unknown) => (typeof v === 'string' ? v : null);

/** The server's answer, checked field by field. Anything unreadable means "not switched on". */
export function readSubscription(raw: unknown): Subscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.enforced !== 'boolean') return null;
  const status = STATUSES.includes(r.status as Status) ? r.status as Status : null;
  const store = ['apple', 'google', 'web', 'kiln'].includes(r.store as string) ? r.store as Subscription['store'] : null;
  const role = ['owner', 'manager', 'crew'].includes(r.role as string) ? r.role as Subscription['role'] : null;
  return {
    enforced: r.enforced,
    hasAccess: r.hasAccess === true,
    canWrite: r.canWrite === true,
    status, store, role,
    productId: str(r.productId),
    expiresAt: str(r.expiresAt),
    teamLimit: typeof r.teamLimit === 'number' && r.teamLimit > 0 ? r.teamLimit : null,
    teamSize: typeof r.teamSize === 'number' && r.teamSize >= 0 ? r.teamSize : 0,
    overLimitSince: str(r.overLimitSince),
    // an older server doesn't say: assume it renews
    renews: r.renews !== false,
  };
}

/** Paying (or on a free trial) through a store. Free time KILN gave isn't a store subscription. */
export const paidThroughStore = (s: Subscription | null): boolean =>
  !!s && s.store !== 'kiln' && (s.status === 'trial' || s.status === 'active' || s.status === 'grace');

/** The free trial in days, from the store's own offer (e.g. 2 weeks = 14). 0: no free trial. */
export function trialDays(offer: { price: number; unit: string; count: number } | null | undefined): number {
  if (!offer || offer.price !== 0 || !(offer.count > 0)) return 0;
  const each = { DAY: 1, WEEK: 7, MONTH: 30, YEAR: 365 }[offer.unit.toUpperCase()];
  return each ? each * offer.count : 0;
}

/** New work is blocked for this person (the paywall should open, or the owner be asked). */
export const blocked = (s: Subscription | null) => !!s && s.enforced && !s.canWrite;

/** A business that never subscribed: the owner goes straight to the subscribe screen after setup. */
export const neverSubscribed = (s: Subscription | null) => !!s && s.enforced && s.status === null;

const DAY = 24 * 60 * 60 * 1000;

/** When people beyond the plan become read only (7 days after the team grew past it). */
export function readOnlyFrom(s: Subscription): Date | null {
  if (!s.overLimitSince) return null;
  const t = Date.parse(s.overLimitSince);
  return Number.isNaN(t) ? null : new Date(t + 7 * DAY);
}

export type Banner =
  | { kind: 'lapsed'; owner: boolean }
  | { kind: 'readOnly' }
  | { kind: 'overLimit'; count: number; limit: number; by: Date }
  | { kind: 'trialEnds'; on: Date }
  /** Free time from KILN, with nothing bought yet. */
  | { kind: 'freeEnds'; on: Date }
  | { kind: 'ends'; on: Date };

/** The one notice Home shows, most important first. Nothing while the paywall is off. */
export function banner(s: Subscription | null, now: number): Banner | null {
  if (!s || !s.enforced) return null;
  if (!s.hasAccess) return { kind: 'lapsed', owner: s.role === 'owner' };
  if (!s.canWrite) return { kind: 'readOnly' };
  const by = readOnlyFrom(s);
  if (by && s.teamLimit !== null && s.teamSize > s.teamLimit) return { kind: 'overLimit', count: s.teamSize, limit: s.teamLimit, by };
  const end = s.expiresAt ? Date.parse(s.expiresAt) : NaN;
  if (Number.isNaN(end) || end <= now) return null;
  const on = new Date(end);
  if (s.store === 'kiln') return s.status === 'trial' && end - now <= 14 * DAY ? { kind: 'freeEnds', on } : null;
  if (!s.renews) return end - now <= 7 * DAY ? { kind: 'ends', on } : null;
  if (s.status === 'trial' && end - now <= 3 * DAY) return { kind: 'trialEnds', on };
  return null;
}
