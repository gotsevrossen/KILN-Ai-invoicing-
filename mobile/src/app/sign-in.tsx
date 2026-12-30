import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { LanguageChoice } from '@/components/language-choice';
import { LogoMark } from '@/components/logo';
import { Button, Card, Checkbox, Field, Icon, Notice, Row, Screen, T } from '@/components/ui';
import { useAuth, type ResetProblem } from '@/data/auth';
import { cleanCode } from '@/data/team-access';
import { teamText } from '@/features/team/text';
import { useLang } from '@/i18n';
import { agreement, canAgree, type Opened } from '@/lib/sign-up';
import { passwordResetUrl } from '@/lib/supabase';
import { userError } from '@/lib/user-errors';
import { font, tap } from '@/theme/tokens';
import { usePalette } from '@/theme/use-palette';

type Mode = 'welcome' | 'in' | 'agree' | 'up' | 'reset';

/** Seconds between reset-code emails (the server also limits how often it sends). */
const RESEND_WAIT = 60;

/** Email and password sign-in / create account / reset a forgotten password with an emailed code. */
export default function SignIn() {
  const p = usePalette();
  const { t, appLang } = useLang();
  const { join } = useLocalSearchParams<{ join?: string }>();
  // came from "I was invited to a team": go back to entering the code after signing in
  const joinCode = typeof join === 'string' ? cleanCode(join) : null;
  const destination: Href = joinCode ? `/join/${joinCode}` : join === '1' ? '/join' : '/';
  const auth = useAuth();
  // welcome: the two doors; in: sign in; agree then up: create an account (policies first); reset: forgotten password
  const [mode, setMode] = useState<Mode>('welcome');
  // ticked on the policies page, and when they tapped Agree and continue (saved with the new account)
  const [agreed, setAgreed] = useState(false);
  // the box unlocks only after both policies were opened (Read)
  const [opened, setOpened] = useState<Opened>({ terms: false, privacy: false });
  const [acceptedAt, setAcceptedAt] = useState<Date | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // making a password (new account or reset): typed twice, and can be shown
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // password reset: code sent, the code typed, and whether it already worked (it can only be used once)
  const [codeSent, setCodeSent] = useState(false);
  const [showCode, setShowCode] = useState(!passwordResetUrl);
  const [code, setCode] = useState('');
  const [confirmingEmail, setConfirmingEmail] = useState(false);
  const [verified, setVerified] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // tick the "send a new code" countdown only while it's waiting
  const waitLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));
  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [resendAt]);

  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  // same rule as the server: 8+ characters with letters and numbers
  const passwordOk = password.length >= 8 && /[a-zA-Z]/.test(password) && /\d/.test(password);
  const codeOk = /^\d{6}$/.test(code.trim());
  const matches = confirm === password;
  const ready =
    mode === 'reset'
      ? codeSent
        ? emailOk && (verified || codeOk) && passwordOk && matches
        : emailOk
      : emailOk && (mode === 'in' ? password.length > 0 : passwordOk && matches);

  /** The new password typed twice, with a show/hide button (new account and password reset). */
  const newPassword = (label: string) => <>
    <Field label={label} value={password} onChangeText={setPassword} secureTextEntry={!show}
      autoCapitalize="none" autoCorrect={false} autoComplete="new-password" textContentType="newPassword" />
    <T v="small" color={password && !passwordOk ? p.danger : p.muted}>{t('auth.passwordHelp')}</T>
    <Field label={t('auth.confirmPassword')} value={confirm} onChangeText={setConfirm} secureTextEntry={!show}
      autoCapitalize="none" autoCorrect={false} autoComplete="new-password" textContentType="newPassword" />
    {confirm && !matches ? <T v="small" color={p.danger}>{t('auth.passwordsDiffer')}</T> : null}
    <Button label={show ? t('auth.hidePassword') : t('auth.showPassword')} icon={show ? 'eye-off' : 'eye'} variant="ghost"
      style={{ alignSelf: 'flex-start' }} onPress={() => setShow((v) => !v)} />
  </>;

  const resetMessage = (problem: ResetProblem): string => {
    if (problem.kind === 'badCode') return t('auth.badCode');
    if (problem.kind === 'tooMany') return t('auth.tooMany');
    if (problem.kind === 'samePassword') return t('auth.samePassword');
    if (problem.kind === 'weakPassword') return t('auth.weakPassword');
    return userError(t, problem);
  };

  // The screen can be kept from before signing in (still on the email form, password typed).
  // Signing out starts it over at the two doors, with nothing typed. The one exception is
  // leaving a password reset after the code worked: that signs out on purpose (switchMode).
  const signedIn = Boolean(auth.session);
  const wasSignedIn = useRef(signedIn);
  const leavingReset = useRef(false);
  useEffect(() => {
    const before = wasSignedIn.current;
    wasSignedIn.current = signedIn;
    if (!before || signedIn) return;
    if (leavingReset.current) {
      leavingReset.current = false;
      return;
    }
    setMode('welcome');
    setAgreed(false);
    setOpened({ terms: false, privacy: false });
    setAcceptedAt(null);
    setEmail('');
    setPassword('');
    setConfirm('');
    setShow(false);
    setBusy(false);
    setError(null);
    setCodeSent(false);
    setShowCode(!passwordResetUrl);
    setCode('');
    setConfirmingEmail(false);
    setVerified(false);
  }, [signedIn]);

  const switchMode = (next: Mode) => {
    // a used reset code signs the owner in; leaving without a new password signs them back out
    if (verified) {
      leavingReset.current = true;
      void auth.signOut().catch((e: unknown) => {
        leavingReset.current = false;
        setError(userError(t, e));
      });
    }
    // the typed password isn't reused between signing in and choosing a new one
    if (next === 'reset' || mode === 'reset') setPassword('');
    setConfirm('');
    setShow(false);
    setMode(next);
    setError(null);
    setCodeSent(false);
    setShowCode(!passwordResetUrl);
    setCode('');
    setConfirmingEmail(false);
    setVerified(false);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      let err;
      if (mode === 'in') err = await auth.signIn(email, password);
      else if (confirmingEmail) err = await auth.confirmSignUp(email, code);
      else {
        // the account form only opens after Agree and continue, so this is always set there
        if (!acceptedAt) return;
        const result = await auth.signUp(email, password, agreement(acceptedAt));
        if (result.confirmEmail) {
          setConfirmingEmail(true);
          setResendAt(Date.now() + RESEND_WAIT * 1000);
          setNow(Date.now());
          setPassword('');
          setConfirm('');
          return;
        }
        err = result.error;
      }
      if (err?.code === 'email_not_confirmed') {
        // made the account earlier and closed the app before confirming: pick it up from there
        setMode('up');
        setConfirmingEmail(true);
        setCode('');
        return;
      }
      if (err) setError(userError(t, err));
      else router.replace(destination);
    } catch (e) {
      setError(userError(t, e));
    } finally {
      setBusy(false);
    }
  };

  // Same message whether or not the email has an account, so this can't be used to find out who does.
  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const problem = await auth.sendPasswordReset(email);
      if (problem) {
        setError(resetMessage(problem));
        return;
      }
      setCodeSent(true);
      setCode('');
      setResendAt(Date.now() + RESEND_WAIT * 1000);
      setNow(Date.now());
    } catch (e) {
      setError(userError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const resendConfirmation = async () => {
    setBusy(true);
    setError(null);
    try {
      const problem = await auth.resendConfirmation(email);
      if (problem) { setError(resetMessage(problem)); return; }
      setResendAt(Date.now() + RESEND_WAIT * 1000);
      setNow(Date.now());
    } catch (e) {
      setError(userError(t, e));
    } finally {
      setBusy(false);
    }
  };

  const saveNewPassword = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!verified) {
        const problem = await auth.verifyResetCode(email, code);
        if (problem) {
          setError(resetMessage(problem));
          return;
        }
        setVerified(true);
      }
      const problem = await auth.setNewPassword(password);
      if (problem) {
        setError(problem.kind === 'other' ? t('auth.passwordNotSaved', { reason: userError(t, problem) }) : resetMessage(problem));
        return;
      }
      router.replace(destination);
    } catch (e) {
      setError(userError(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'reset') {
    return (
      <Screen
        footer={
          <>
            {!codeSent || showCode ? <Button
              label={busy ? t('auth.working') : codeSent ? t('auth.savePassword') : passwordResetUrl ? t('auth.sendResetEmail') : t('auth.sendCode')}
              icon={codeSent ? 'lock' : 'mail'}
              big
              disabled={!ready || busy}
              onPress={codeSent ? saveNewPassword : sendCode}
            /> : null}
            {codeSent && !verified ? (
              <Button
                label={waitLeft > 0 ? t('auth.resendWait', { seconds: waitLeft }) : passwordResetUrl ? t('auth.resendResetEmail') : t('auth.resend')}
                icon="refresh-cw"
                variant="outline"
                disabled={waitLeft > 0 || busy || !emailOk}
                onPress={sendCode}
              />
            ) : null}
            <Button label={t('auth.backToSignIn')} variant={codeSent && !verified ? 'ghost' : 'outline'} onPress={() => switchMode('in')} />
          </>
        }>
        <Row gap={10} style={{ marginTop: 12 }}>
          <LogoMark size={34} />
          <T style={{ fontFamily: font.black, fontSize: 26, lineHeight: 28, letterSpacing: 4, includeFontPadding: false }}>KILN</T>
        </Row>
        <T v="title" accessibilityRole="header">{t('auth.resetTitle')}</T>
        <T v="body" muted>{t(passwordResetUrl ? 'auth.resetLinkBody' : 'auth.resetBody')}</T>
        <Field
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          editable={!codeSent}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        {codeSent ? (
          <>
            <Notice text={t(passwordResetUrl ? 'auth.resetEmailSent' : 'auth.codeSent')} tone="plain" icon="mail" />
            {!showCode ? <Button label={t('auth.useResetCode')} variant="outline" onPress={() => setShowCode(true)} /> : null}
            {showCode && !verified ? (
              <Field
                label={t('auth.code')}
                value={code}
                onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                maxLength={6}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
              />
            ) : null}
            {showCode ? newPassword(t('auth.newPassword')) : null}
          </>
        ) : null}
        {error ? <Notice text={error} tone="danger" icon="alert-circle" /> : null}
      </Screen>
    );
  }

  // a team invite came first: the notice stays on every page until they're signed in
  const joinNotice = join ? <Notice text={teamText(appLang).signInFirst} tone="soft" icon="users" /> : null;
  const back = (to: Mode) => (
    <Button label={t('common.back')} icon="chevron-left" variant="ghost" style={{ alignSelf: 'flex-start', marginLeft: -12 }} onPress={() => switchMode(to)} />
  );

  if (mode === 'welcome') {
    return (
      <Screen
        footer={
          <>
            <Button label={t('auth.signIn')} icon="log-in" big onPress={() => switchMode('in')} />
            <Button label={t('auth.signUp')} variant="outline" onPress={() => switchMode('agree')} />
            {join ? null : <TextLink label={t('auth.joinLink')} onPress={() => router.setParams({ join: '1' })} />}
          </>
        }>
        <View style={{ alignItems: 'center', gap: 14, paddingTop: 88, paddingBottom: 24 }}>
          <LogoMark size={76} />
          <T style={{ fontFamily: font.black, fontSize: 38, lineHeight: 42, letterSpacing: 8, includeFontPadding: false }} accessibilityRole="header">KILN</T>
          <T v="body" muted style={{ textAlign: 'center' }}>{t('auth.welcome')}</T>
        </View>
        {joinNotice}
      </Screen>
    );
  }

  if (mode === 'agree') {
    return (
      <Screen footer={<Button label={t('agree.continue')} big disabled={!agreed || !canAgree(opened)} onPress={() => { setAcceptedAt(new Date()); switchMode('up'); }} />}>
        {back('welcome')}
        <T v="eyebrow">{t('auth.step', { n: 1 })}</T>
        <T v="title" accessibilityRole="header">{t('agree.title')}</T>
        <T v="body" muted>{t('agree.body')}</T>
        <PolicyRow title={t('agree.terms')} summary={t('agree.termsSummary')} read={t('agree.read')} href="/terms" opened={opened.terms}
          onOpen={() => setOpened((o) => ({ ...o, terms: true }))} />
        <PolicyRow title={t('agree.privacy')} summary={t('agree.privacySummary')} read={t('agree.read')} href="/privacy" opened={opened.privacy}
          onOpen={() => setOpened((o) => ({ ...o, privacy: true }))} />
        <Checkbox label={t('agree.consent')} value={agreed} onChange={setAgreed} disabled={!canAgree(opened)} />
        {canAgree(opened) ? null : <T v="small" muted>{t('agree.openFirst')}</T>}
        {joinNotice}
      </Screen>
    );
  }

  const signingUp = mode === 'up';
  return (
    <Screen
      footer={
        <Button label={busy ? t('auth.working') : confirmingEmail ? t('auth.verifyEmail') : signingUp ? t('auth.signUp') : t('auth.signIn')}
          icon="log-in" big disabled={busy || (confirmingEmail ? !codeOk : !ready)} onPress={submit} />
      }>
      {/* waiting for the email code: the account already exists, so Back goes to signing in */}
      {back(confirmingEmail ? 'in' : signingUp ? 'agree' : 'welcome')}
      {signingUp && !confirmingEmail ? <T v="eyebrow">{t('auth.step', { n: 2 })}</T> : null}
      <T v="title" accessibilityRole="header">{confirmingEmail ? t('auth.confirmTitle') : signingUp ? t('auth.signUpTitle') : t('auth.signInTitle')}</T>
      {/* the language is picked when making the account, never when signing in */}
      {signingUp && !confirmingEmail ? <LanguageChoice label={t('setup.language')} compact /> : null}
      <Field label={t('auth.email')} value={email} onChangeText={setEmail} editable={!confirmingEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" />
      {confirmingEmail ? <>
        <Notice text={t('auth.confirmSignup')} tone="plain" icon="mail" />
        <Field label={t('auth.code')} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" textContentType="oneTimeCode" />
        <T v="small" muted>{t('auth.confirmNoEmail')}</T>
        <Button label={waitLeft > 0 ? t('auth.resendWait', { seconds: waitLeft }) : t('auth.resendConfirm')} icon="refresh-cw" variant="outline"
          disabled={waitLeft > 0 || busy} onPress={resendConfirmation} />
      </> : signingUp ? newPassword(t('auth.password')) : (
        <Field
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
        />
      )}
      {/* reset needs a server to email the code; the sign-in screen only shows when one is set up, but check anyway */}
      {!signingUp && auth.configured ? <TextLink label={t('auth.forgot')} align="left" onPress={() => switchMode('reset')} /> : null}
      {error ? <Notice text={error} tone="danger" icon="alert-circle" /> : null}
      {/* invited workers sign in here, then enter the code on the next page */}
      {joinNotice ?? (!signingUp ? <Button label={teamText(appLang).invited} icon="users" variant="outline" onPress={() => router.setParams({ join: '1' })} /> : null)}
    </Screen>
  );
}

/** A small underlined link, still a full finger's height to tap. */
function TextLink({ label, onPress, align = 'center' }: { label: string; onPress: () => void; align?: 'center' | 'left' | 'right' }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8}
      style={{ minHeight: tap.min, justifyContent: 'center', alignSelf: align === 'right' ? 'flex-end' : align === 'left' ? 'flex-start' : 'center' }}>
      <T v="small" style={{ fontFamily: font.semi, textDecorationLine: 'underline' }}>{label}</T>
    </Pressable>
  );
}

/** One policy on the "Before you start" page: its name, what it covers, and Read (opens the full page). */
function PolicyRow({ title, summary, read, href, opened, onOpen }: {
  title: string; summary: string; read: string; href: '/terms' | '/privacy'; opened: boolean; onOpen: () => void;
}) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={`${read}: ${title}`} onPress={() => { onOpen(); router.push(href as Href); }}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Card>
        <Row gap={12} style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T v="body" style={{ fontFamily: font.bold }}>{title}</T>
            <T v="small" muted>{summary}</T>
          </View>
          <Row gap={4}>
            {/* opened once: a check, so they can see which one is left */}
            {opened ? <Icon name="check-circle" size={18} color={p.accent} /> : null}
            <T v="small" style={{ fontFamily: font.semi }}>{read}</T>
            <Icon name="chevron-right" size={18} color={p.ink} />
          </Row>
        </Row>
      </Card>
    </Pressable>
  );
}
