import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { forgetChats } from '@/lib/chat-memory';
import { clearPhoneData } from '@/lib/phone-data';
import { dropSavedSession, passwordResetUrl, savedSession, supabase } from '@/lib/supabase';
import { errorDetails, userErrorKey, type ErrorDetails } from '@/lib/user-errors';

import { loadAll } from './db';
import { loadTeamMembership, type TeamMembership, type TeamRole } from './team-access';
import { setAiConsentUser } from './ai-consent';
import { currentState, storeActions } from './store';
import type { Agreement } from '@/lib/sign-up';

/** Why a password-reset step failed, so the screen can explain it in the owner's language. */
export type ResetProblem = ErrorDetails & { kind: 'badCode' | 'tooMany' | 'samePassword' | 'weakPassword' | 'other' };

export function resetProblem(error: { code?: string; status?: number; message: string }): ResetProblem {
  const { code, status, message } = error;
  if (code === 'otp_expired' || (status === 403 && !code)) return { kind: 'badCode', message };
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || status === 429) return { kind: 'tooMany', message };
  if (code === 'same_password') return { kind: 'samePassword', message };
  if (code === 'weak_password') return { kind: 'weakPassword', message };
  return { kind: 'other', ...errorDetails(error) };
}

type Auth = {
  /** False when no server is set up (example mode). */
  configured: boolean;
  /** True once we know who's signed in and their data has loaded. */
  ready: boolean;
  session: Session | null;
  /** Role in the business. Null in example mode or before setup. */
  role: TeamRole | null;
  /** Joined with an invite code and waiting for an owner or manager to approve. */
  pending: boolean;
  businessId: string | null;
  businessName: string;
  /** This person's name on the team (from their invite). */
  memberName: string;
  /** Crew see prices on estimates, invoices and the price list (the owner's switch). */
  crewSeesPrices: boolean;
  /** Why the business data couldn't load, if it didn't. */
  loadError: ErrorDetails | null;
  retryLoad: () => void;
  /** Re-check role/access without tearing down an unchanged account view. */
  refreshMembership: () => Promise<boolean>;
  /** After first-run setup: takes on the new business without reloading everything setup just loaded. */
  adoptMembership: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<ErrorDetails | null>;
  /** New accounts must have agreed to the Terms of Use and Privacy Policy; saved with the account. */
  signUp: (email: string, password: string, agreed: Agreement) => Promise<{ error: ErrorDetails | null; confirmEmail: boolean }>;
  /** Emails the confirmation again. */
  resendConfirmation: (email: string) => Promise<ResetProblem | null>;
  confirmSignUp: (email: string, code: string) => Promise<ErrorDetails | null>;
  signOut: () => Promise<void>;
  /** Sends the project's recovery email and provides the callback for link-based templates. */
  sendPasswordReset: (email: string) => Promise<ResetProblem | null>;
  /** Checks the emailed code. On success the owner is signed in, ready to set a new password. */
  verifyResetCode: (email: string, code: string) => Promise<ResetProblem | null>;
  /** Saves a new password for the signed-in owner. */
  setNewPassword: (password: string) => Promise<ResetProblem | null>;
};

/** Signed out: nothing of theirs stays readable on this phone (unsent work waits for their next sign-in). */
export function forgetPerson(userId: string | null): void {
  forgetChats();
  if (!userId) return;
  // closes the open account first, so its last view isn't written back
  storeActions.signedOut();
  try { clearPhoneData(localStorage, userId); } catch { /* no storage on this device */ }
}

// renewing a sign-in with a weak signal is retried for half a minute; saved work opens sooner than that
const RENEW_WAIT_MS = 2500;
const SIGN_OUT_WAIT_MS = 6000;
/** Null when `work` hasn't answered in time. It keeps going on its own. */
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}
const offlineError = () => Object.assign(new Error('offline'), { code: 'offline' });
/** Someone who used KILN here before has a view to open without signal. */
function hasSavedView(userId: string): boolean {
  try { return !!localStorage.getItem(`kiln.membership:${userId}`); } catch { return false; }
}

/** Someone who lost office access (made crew, removed) doesn't keep the business's customers and prices on their phone. */
function dropOldView(userId: string, before: Partial<TeamMembership> | null, now: TeamMembership | null): void {
  const office = (m: Partial<TeamMembership> | null) => m?.status === 'active' && (m.role === 'owner' || m.role === 'manager');
  if (!before || (before.businessId === now?.businessId && (!office(before) || office(now)))) return;
  try { clearPhoneData(localStorage, userId); } catch { /* no storage on this device */ }
}

const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [membership, setMembership] = useState<(TeamMembership & { userId: string }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sessionError, setSessionError] = useState<ErrorDetails | null>(null);
  // false until we know whether someone is already signed in (avoids flashing the sign-in screen)
  const [sessionKnown, setSessionKnown] = useState(!supabase);
  // which user's data has finished loading, and any error doing it
  const [loaded, setLoaded] = useState<{ userId: string; error: ErrorDetails | null } | null>(null);

  // signed out without signal: a renewal still under way must not bring the sign-in back
  const left = useRef(false);

  useEffect(() => {
    if (!supabase) return;
    let live = true;
    let answered = false;
    const slow = setTimeout(() => void savedSession().then((kept) => {
      if (!live || answered || !kept || !hasSavedView(kept.user.id)) return;
      setSession(kept);
      setSessionKnown(true);
    }), RENEW_WAIT_MS);
    supabase.auth.getSession().then(async ({ data, error }) => {
      // no signal to renew the sign-in: it's still theirs, so their saved work opens offline
      const kept = error && isAuthRetryableFetchError(error) ? await savedSession() : null;
      answered = true;
      if (!live || left.current) return;
      setSession(data.session ?? kept);
      setSessionError(error && !kept ? errorDetails(error) : null);
      setSessionKnown(true);
    }).catch((e: unknown) => {
      answered = true;
      if (!live) return;
      setSessionError(errorDetails(e));
      setSessionKnown(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      // getSession above answers for the start, including when there's no signal
      if (event === 'INITIAL_SESSION') return;
      if (left.current && event === 'TOKEN_REFRESHED') { void dropSavedSession(); return; }
      if (event === 'SIGNED_IN') left.current = false;
      if (event === 'SIGNED_OUT') { setLoaded(null); setMembership(null); }
      setSession(s);
    });
    return () => { live = false; clearTimeout(slow); data.subscription.unsubscribe(); };
  }, [attempt]);

  // whenever the signed-in user changes, load their business (or clear everything)
  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!supabase || !sessionKnown) return;
    setAiConsentUser(userId);
    if (!userId) {
      storeActions.signedOut();
      return;
    }
    let cancelled = false;
    // Membership is resolved before any owner data is loaded. Helpers use isolated RPCs.
    storeActions.clearAccountView();
    void (async () => {
      try {
        let member: Awaited<ReturnType<typeof loadTeamMembership>>;
        let offline: unknown = null;
        try {
          const live = hasSavedView(userId) ? await within(supabase!.auth.getSession(), RENEW_WAIT_MS) : await supabase!.auth.getSession();
          if (!live) throw offlineError();
          // without a fresh sign-in the server answers as if there were no business at all
          if (!live.data.session) throw live.error && !isAuthRetryableFetchError(live.error) ? live.error : offlineError();
          member = await loadTeamMembership();
          if (cancelled) return;
          try { dropOldView(userId, JSON.parse(localStorage.getItem(`kiln.membership:${userId}`) ?? 'null') as Partial<TeamMembership> | null, member); } catch { /* unreadable: replaced below */ }
          try { localStorage.setItem(`kiln.membership:${userId}`, JSON.stringify(member)); } catch { /* Offline recovery remains optional if storage is unavailable. */ }
        } catch (error) {
          let cached: unknown = null;
          try { cached = JSON.parse(localStorage.getItem(`kiln.membership:${userId}`) ?? 'null'); } catch { /* No cached authority. */ }
          // A previously active member can use their own cached view during a connection failure.
          const value = cached as Partial<TeamMembership> | null;
          if (userErrorKey(error) !== 'errors.connection' || !value?.role || !['owner', 'manager', 'crew'].includes(value.role) || value.status !== 'active' || typeof value.businessId !== 'string') throw error;
          member = value as TeamMembership;
          offline = error;
        }
        if (cancelled) return;
        setMembership(member ? { ...member, userId } : null);
        // crew and people waiting for approval never load business tables
        if (member && (member.role === 'crew' || member.status === 'pending')) {
          storeActions.startHelper(member.businessId);
          setLoaded({ userId, error: null });
          return;
        }
        storeActions.startConnected(userId, member?.businessId ?? null);
        if (!member) {
          setLoaded({ userId, error: null });
          return;
        }
        // no signal: open what's saved right away; live updates send and refresh once it's back
        if (offline && storeActions.hasOfflineCache()) {
          storeActions.offlineLoadFailed(offline);
          setLoaded({ userId, error: null });
          return;
        }
        // edits that can't be sent right now stay waiting on this phone; they never keep anyone out
        await storeActions.retryOffline().catch(() => {});
        const before = currentState();
        const data = await loadAll();
        if (cancelled) return;
        if (data?.businessId !== member.businessId) throw Object.assign(new Error('Membership changed'), { code: 'owner_only' });
        // with nothing on the screen yet there's nothing to protect, whatever else changed meanwhile
        const fits = currentState() === before || !currentState().businessId;
        if (fits) storeActions.hydrate(data);
        setLoaded({ userId, error: null });
        if (!fits) void storeActions.refreshDocuments().catch(() => {});
      } catch (e) {
        if (!cancelled) {
          if (['errors.permission', 'errors.signIn'].includes(userErrorKey(e))) storeActions.clearAccountView();
          storeActions.offlineLoadFailed(e);
          setLoaded({ userId, error: storeActions.hasOfflineCache() ? null : errorDetails(e) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, sessionKnown, attempt]);

  const ready = !supabase || !!sessionError || (sessionKnown && (userId === null || loaded?.userId === userId));
  const loadError = sessionError ?? (loaded && loaded.userId === userId ? loaded.error : null);

  const value = useMemo<Auth>(
    () => ({
      configured: !!supabase,
      ready,
      session,
      role: membership?.userId === userId && membership.status === 'active' ? membership.role : null,
      pending: membership?.userId === userId && membership.status === 'pending',
      businessId: membership?.userId === userId ? membership.businessId : null,
      businessName: membership?.userId === userId ? membership.businessName : '',
      memberName: membership?.userId === userId ? membership.name : '',
      crewSeesPrices: membership?.userId === userId ? membership.crewSeesPrices : false,
      loadError,
      retryLoad: () => { setSessionError(null); setLoaded(null); setAttempt((n) => n + 1); },
      async refreshMembership() {
        // setup is saving the business right now; it takes over the new membership itself
        if (!supabase || !userId || currentState().settingUp) return false;
        const next = await loadTeamMembership();
        const current = await supabase.auth.getSession();
        if (current.data.session?.user.id !== userId) return false;
        const previous = membership?.userId === userId ? membership : null;
        const changedAccess = previous?.businessId !== next?.businessId || previous?.role !== next?.role || previous?.status !== next?.status;
        if (changedAccess) {
          storeActions.clearAccountView();
          dropOldView(userId, previous, next);
          setMembership(next ? { ...next, userId } : null);
          setLoaded(null);
          setAttempt((n) => n + 1);
          return false;
        }
        try { localStorage.setItem(`kiln.membership:${userId}`, JSON.stringify(next)); } catch { /* optional cache */ }
        if (next && (previous?.name !== next.name || previous?.businessName !== next.businessName || previous?.crewSeesPrices !== next.crewSeesPrices)) {
          setMembership({ ...next, userId });
        }
        return true;
      },
      async adoptMembership() {
        const next = await loadTeamMembership();
        if (!next || !userId) return;
        try { localStorage.setItem(`kiln.membership:${userId}`, JSON.stringify(next)); } catch { /* optional cache */ }
        setMembership({ ...next, userId });
      },
      async signIn(email, password) {
        if (!supabase) return { message: 'No server is set up' };
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        return error ? errorDetails(error) : null;
      },
      async signUp(email, password, agreed) {
        if (!supabase) return { error: { message: 'No server is set up' }, confirmEmail: false };
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: agreed } });
        return { error: error ? errorDetails(error) : null, confirmEmail: !error && !data.session };
      },
      async resendConfirmation(email) {
        if (!supabase) return { kind: 'other', message: 'No server is set up' };
        const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
        return error ? resetProblem(error) : null;
      },
      async confirmSignUp(email, code) {
        if (!supabase) return { message: 'No server is set up' };
        const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'signup' });
        return error ? errorDetails(error) : null;
      },
      async signOut() {
        // last chance to send what's waiting; without signal it stays on the phone for the next sign-in
        if (membership?.role !== 'crew') await Promise.race([storeActions.retryOffline().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
        // this phone only: other phones stay signed in
        const result = supabase ? await within(supabase.auth.signOut({ scope: 'local' }), SIGN_OUT_WAIT_MS).catch(() => null) : null;
        if (supabase && (!result || result.error)) {
          // the server didn't answer: they're still signed out of this phone, with nothing of theirs left to read
          left.current = true;
          await dropSavedSession();
          setSession(null); setMembership(null); setLoaded(null); setSessionError(null);
        }
        forgetPerson(userId);
      },
      async sendPasswordReset(email) {
        if (!supabase) return { kind: 'other', message: 'No server is set up' };
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: passwordResetUrl });
        return error ? resetProblem(error) : null;
      },
      async verifyResetCode(email, code) {
        if (!supabase) return { kind: 'other', message: 'No server is set up' };
        const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'recovery' });
        return error ? resetProblem(error) : null;
      },
      async setNewPassword(password) {
        if (!supabase) return { kind: 'other', message: 'No server is set up' };
        const { error } = await supabase.auth.updateUser({ password });
        return error ? resetProblem(error) : null;
      },
    }),
    [ready, session, loadError, membership, userId],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
