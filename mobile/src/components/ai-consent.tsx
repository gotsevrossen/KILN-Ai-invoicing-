import { router, type Href } from 'expo-router';
import { View } from 'react-native';

import { Button, Card, Hair, Icon, Row, Screen, SwitchRow, T } from '@/components/ui';
import { saveAiConsent, useAiConsent } from '@/data/ai-consent';
import { useLang } from '@/i18n';
import { supabase } from '@/lib/supabase';

/** Asked once per person on each phone, before KILN's AI helpers send anything. "Not now" leaves the rest of KILN working. */
export function AiConsentScreen() {
  const { t } = useLang();
  return (
    <Screen footer={<>
      <Button label={t('aiConsent.allow')} icon="check" big onPress={() => saveAiConsent('yes')} />
      <Button label={t('aiConsent.notNow')} variant="outline" onPress={() => saveAiConsent('no')} />
    </>}>
      <T v="title" accessibilityRole="header">{t('aiConsent.title')}</T>
      <T>{t('aiConsent.body')}</T>
      <Card style={{ gap: 12 }}>
        <T v="eyebrow">{t('aiConsent.sentTitle')}</T>
        {(['sentWork', 'sentPhotos', 'sentPeople'] as const).map((key) => (
          <Row key={key} gap={12} style={{ alignItems: 'flex-start' }}>
            <Icon name="arrow-up-right" size={18} />
            <View style={{ flex: 1 }}><T>{t(`aiConsent.${key}`)}</T></View>
          </Row>
        ))}
      </Card>
      <T muted>{t('aiConsent.notUsed')}</T>
      <T muted>{t('aiConsent.change')}</T>
      <Button label={t('legal.privacy')} variant="ghost" onPress={() => router.push('/privacy' as Href)} />
    </Screen>
  );
}

/** Settings → "Use KILN's AI helpers", for owners and crew. `divider` draws its own line in a divided card. */
export function AiConsentSetting({ divider }: { divider?: boolean }) {
  const { t } = useLang();
  const consent = useAiConsent();
  if (!supabase) return null;
  return <>
    {divider ? <Hair /> : null}
    <SwitchRow label={t('aiConsent.setting')} help={t('aiConsent.settingHelp')} value={consent === 'yes'}
      onChange={(on) => saveAiConsent(on ? 'yes' : 'no')} />
  </>;
}
