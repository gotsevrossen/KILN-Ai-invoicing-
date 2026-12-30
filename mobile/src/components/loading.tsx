import { ActivityIndicator, Text, View } from 'react-native';

import { useScreenFonts } from '@/i18n';
import { usePalette } from '@/theme/use-palette';

import { Button } from './ui';

/** The whole-screen loading page: KILN's orange wheel and one line. With retry, the wheel gives way to a Try again button. */
export function Loading({ text, retry, retryLabel, signOut, signOutLabel }: {
  text: string; retry?: () => void; retryLabel?: string;
  /** The way out when an account can't be loaded. */
  signOut?: () => void; signOutLabel?: string;
}) {
  const p = usePalette();
  const f = useScreenFonts();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: p.ground }}>
      {retry ? null : <ActivityIndicator color={p.accent} size="large" />}
      <Text style={{ fontFamily: f.semi, fontSize: 16, color: p.ink, textAlign: 'center' }}>{text}</Text>
      {retry ? <Button label={retryLabel ?? ''} onPress={retry} /> : null}
      {retry && signOut ? <Button label={signOutLabel ?? ''} icon="log-out" variant="outline" onPress={signOut} /> : null}
    </View>
  );
}
