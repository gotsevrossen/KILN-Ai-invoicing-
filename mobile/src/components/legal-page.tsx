import { router } from 'expo-router';
import { View } from 'react-native';

import { useLang, useTFor } from '@/i18n';
import { fillLegal, LEGAL, type LegalDoc } from '@/legal/details';

import { PageHeader, Screen, T } from './ui';

/**
 * The Privacy Policy or Terms of Use, in English or Spanish (docLang: the app's language when that is one of them).
 * Open to everyone, signed in or not (the web pages too). The whole page uses one language.
 */
export function LegalPage({ doc }: { doc: Record<'en' | 'es', LegalDoc> }) {
  const { docLang } = useLang();
  const t = useTFor(docLang);
  const d = doc[docLang];
  return (
    <Screen header={<PageHeader title={d.title} back={router.canGoBack() ? () => router.back() : undefined} />}>
      <T v="small" muted>{t('legal.updated', { date: LEGAL.updated[docLang] })}</T>
      {d.intro.map((p, i) => <T key={i}>{fillLegal(p, docLang)}</T>)}
      {d.sections.map((s) => (
        <View key={s.heading} style={{ gap: 6 }}>
          <T v="h3" accessibilityRole="header">{s.heading}</T>
          {s.body.map((p, i) => <T key={i}>{fillLegal(p, docLang)}</T>)}
        </View>
      ))}
    </Screen>
  );
}
