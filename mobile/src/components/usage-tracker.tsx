import { useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { Hair, SwitchRow } from '@/components/ui';
import { useAuth } from '@/data/auth';
import { clearQueue, flush, setCurrentScreen, setUsageSharing, track, usageSharing } from '@/data/analytics';
import { useLang } from '@/i18n';
import { screenEvent, screenName } from '@/lib/analytics';
import { supabase } from '@/lib/supabase';

const SEND_EVERY = 30_000;

/**
 * Records which page is open and for how long (only while the app is in front), and each time the
 * app is opened, for the signed-in person. Renders nothing.
 */
export function UsageTracker() {
  const segments = useSegments();
  const auth = useAuth();
  const { appLang } = useLang();
  const userId = auth.session?.user.id ?? null;
  const screen = screenName(segments);

  const shown = useRef(screen);
  // set when the account effect first runs
  const since = useRef(0);
  const active = useRef(AppState.currentState === 'active');
  const who = useRef(userId);
  const lang = useRef(appLang);

  useEffect(() => {
    lang.current = appLang;
  }, [appLang]);

  // a new account starts with nothing queued from the last one
  useEffect(() => {
    who.current = userId;
    clearQueue();
    since.current = Date.now();
    if (userId) track({ name: 'app_open', at: new Date().toISOString(), props: { lang: lang.current } });
  }, [userId]);

  // moving to another page ends the visit to the last one
  useEffect(() => {
    setCurrentScreen(screen);
    if (shown.current === screen) return;
    const ended = screenEvent(shown.current, since.current, Date.now());
    if (ended && who.current && active.current) track(ended);
    shown.current = screen;
    since.current = Date.now();
  }, [screen]);

  // time in the background doesn't count; going to the background sends what's waiting
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (active.current) return;
        active.current = true;
        since.current = Date.now();
        if (who.current) track({ name: 'app_open', at: new Date().toISOString(), props: { lang: lang.current } });
      } else if (active.current) {
        active.current = false;
        const ended = screenEvent(shown.current, since.current, Date.now());
        if (ended && who.current) track(ended);
        void flush();
      }
    });
    const timer = setInterval(() => void flush(), SEND_EVERY);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, []);

  return null;
}

/**
 * Settings → "Share how I use KILN". Hidden in example mode (nothing is sent there).
 * `divider`: in a divided settings card it draws its own line, only when it shows something.
 */
export function UsageSetting({ divider }: { divider?: boolean }) {
  const { t } = useLang();
  const [on, setOn] = useState(usageSharing);
  if (!supabase) return null;
  return <>
    {divider ? <Hair /> : null}
    <SwitchRow label={t('settings.usage')} help={t('settings.usageHelp')} value={on}
      onChange={(next) => { setOn(next); setUsageSharing(next); }} />
  </>;
}
