import { useEffect, useRef, useState, type JSX } from 'react';
import { Pressable, View } from 'react-native';

import { useLang, type Lang } from '@/i18n';
import { canHear, type Manifest, type ManifestLanguage } from '@/i18n/pack-logic';
import { fetchManifest, languagesUrl, loadCachedManifest } from '@/i18n/packs';
import { loadPhoneLocales } from '@/lib/voice';
import { radius, tap } from '@/theme/tokens';
import { usePalette } from '@/theme/use-palette';

import { Sheet } from './sheet';
import { Button, Icon, Notice, Segmented, T } from './ui';

type Choice = Lang | 'other';
const BUILT_IN = new Set<string>(['en', 'es']);

/**
 * The person's language: English, Español, or Other (a downloaded language).
 * With a downloaded language, a second row picks English or Spanish for what customers see.
 * `compact` leaves that row to Settings (sign-in, joining a team).
 */
export function LanguageChoice({ label, help, compact }: { label: string; help?: string; compact?: boolean }): JSX.Element {
  const { t, appLang, appLangName, docLang, setLang, setDocLang, chooseLanguage } = useLang();
  const [sheetOpen, setSheetOpen] = useState(false);
  // counts openings, so each opening starts the list fresh
  const [opened, setOpened] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // a second tap can land before the disabled look draws
  const inFlight = useRef(false);

  const value: Choice = BUILT_IN.has(appLang) ? (appLang as Lang) : 'other';
  const options: { key: Choice; label: string }[] = [
    { key: 'en', label: 'English' },
    { key: 'es', label: 'Español' },
  ];
  // no server (example mode): nothing to download
  if (languagesUrl !== null) options.push({ key: 'other', label: value === 'other' && appLangName ? appLangName : t('language.other') });

  const pick = (key: Choice) => {
    if (inFlight.current) return;
    setError(null);
    if (key === 'other') {
      setOpened((n) => n + 1);
      setSheetOpen(true);
    } else setLang(key);
  };

  const save = async (lang: ManifestLanguage) => {
    if (inFlight.current) return;
    if (lang.code === appLang) {
      setSheetOpen(false);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await chooseLanguage(lang);
      setSheetOpen(false);
    } catch {
      // nothing changed: still in the language from before
      setError(t('language.failed', { language: lang.name }));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <Segmented label={label} value={value} onChange={pick} options={options} disabled={busy} />
      {help ? <T v="small" muted>{help}</T> : null}
      {error && !sheetOpen ? <Notice text={error} tone="danger" icon="alert-circle" /> : null}
      {value === 'other' && !compact ? (
        <>
          <T v="label">{t('language.docsIn')}</T>
          <Segmented label={t('language.docsIn')} value={docLang} onChange={setDocLang} disabled={busy}
            options={[{ key: 'en', label: 'English' }, { key: 'es', label: 'Español' }]} />
          <T v="small" muted>{t('language.docsInHelp')}</T>
        </>
      ) : null}
      {languagesUrl !== null ? (
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={t('language.pickTitle')}>
          <LanguageList key={opened} open={sheetOpen} current={appLang} busy={busy} error={error} onSave={(l) => void save(l)} />
        </Sheet>
      ) : null}
    </>
  );
}

/** The sheet's contents. Made anew each time the sheet opens (see `opened`). */
function LanguageList({ open, current, busy, error, onSave }: {
  open: boolean; current: string; busy: boolean; error: string | null; onSave: (lang: ManifestLanguage) => void;
}) {
  const { t } = useLang();
  // the last list shows at once; the server's fresh one replaces it
  const [manifest, setManifest] = useState<Manifest | null>(loadCachedManifest);
  // false until the server answered (or didn't), so "offline" isn't shown while still asking
  const [checked, setChecked] = useState(false);
  // what the phone can listen in; null while asking or when it can't tell (then no language is marked)
  const [phone, setPhone] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string>(current);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void fetchManifest().then((fresh) => {
      if (!live) return;
      if (fresh) setManifest(fresh);
      setChecked(true);
    });
    void loadPhoneLocales().then((locales) => { if (live) setPhone(locales); });
    return () => { live = false; };
  }, [open]);

  // every language is offered; one this phone can't hear is marked, and its voice notes are in English
  const langs = manifest ? manifest.languages : [];
  const chosen = langs.find((l) => l.code === picked) ?? null;
  const offline = checked && manifest === null;
  // the server answered: an empty list now means there is nothing to offer
  const settled = checked && manifest !== null;
  const noneYet = settled && manifest.languages.length === 0;

  return (
    <>
      {offline ? <Notice text={t('language.offline')} tone="soft" icon="wifi-off" /> : null}
      {noneYet ? <Notice text={t('language.noneYet')} tone="soft" icon="info" /> : null}
      {!offline && langs.length === 0 && !settled ? <T muted>{t('common.loading')}</T> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel={t('language.pickTitle')} style={{ gap: 8 }}>
        {langs.map((l) => (
          <LanguageRow key={l.code} lang={l} on={l.code === picked} disabled={busy} onPress={() => setPicked(l.code)}
            voiceNote={canHear(l.speech, phone) ? null : t('language.voiceEnglish')} />
        ))}
      </View>
      {error ? <Notice text={error} tone="danger" icon="alert-circle" /> : null}
      {langs.length > 0 ? (
        <Button label={busy ? t('language.downloading') : t('language.save')} icon="download" big disabled={busy || !chosen}
          onPress={() => { if (chosen) onSave(chosen); }} />
      ) : null}
    </>
  );
}

function LanguageRow({ lang, on, disabled, onPress, voiceNote }: {
  lang: ManifestLanguage; on: boolean; disabled: boolean; onPress: () => void; voiceNote: string | null;
}) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled }}
      accessibilityLabel={[lang.name, lang.english, voiceNote].filter(Boolean).join(', ')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: tap.main,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: radius.sm,
        borderWidth: 1.5,
        borderColor: on ? p.ink : p.line,
        backgroundColor: on ? p.accentSoft : 'transparent',
        opacity: disabled ? 0.4 : pressed ? 0.85 : 1,
      })}>
      <View style={{ flex: 1, gap: 2 }}>
        <T v="label" style={{ fontSize: 16 }}>{lang.name}</T>
        <T v="small" muted>{lang.english}</T>
        {voiceNote ? <T v="small" muted>{voiceNote}</T> : null}
      </View>
      {on ? <Icon name="check-circle" /> : null}
    </Pressable>
  );
}
