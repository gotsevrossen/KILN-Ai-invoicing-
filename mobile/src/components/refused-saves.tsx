import { useState } from 'react';
import { View } from 'react-native';

import { useLang } from '@/i18n';
import type { TKey } from '@/i18n/en';

import { Button, Card, T } from './ui';

export type RefusedKind = 'Job' | 'Customer' | 'Note' | 'Hours' | 'Work' | 'Receipt' | 'Estimate' | 'Change' | 'Invoice' | 'Photo' | 'Price' | 'Settings';
export interface RefusedSave { id: string; kind: RefusedKind; detail: string; reason: string }

/** Changes the server turned down: what each one was, why, and what to do about it. */
export function RefusedSaves({ items, onRetry, onDiscard }: { items: RefusedSave[]; onRetry: () => void; onDiscard: (id: string) => void }) {
  const { t } = useLang();
  const [asking, setAsking] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <Card style={{ gap: 12 }}>
      <T v="h3">{t('offlineSave.refusedTitle', { count: items.length })}</T>
      <T v="small" muted>{t('offlineSave.refusedHelp')}</T>
      {items.map((item) => (
        <View key={item.id} style={{ gap: 4 }}>
          <T v="label" numberOfLines={3}>{t(`offlineSave.kind${item.kind}`)}{item.detail ? `: ${item.detail}` : ''}</T>
          <T v="small" muted>{t(item.reason as TKey)}</T>
          {asking === item.id ? <>
            <T v="small">{t('offlineSave.discardSure')}</T>
            <Button label={t('offlineSave.discard')} icon="trash-2" variant="outline" onPress={() => { setAsking(null); onDiscard(item.id); }} />
            <Button label={t('common.cancel')} variant="ghost" onPress={() => setAsking(null)} />
          </> : <Button label={t('offlineSave.discard')} variant="ghost" style={{ alignSelf: 'flex-start' }} onPress={() => setAsking(item.id)} />}
        </View>
      ))}
      <Button label={t('offlineSave.tryAgain')} icon="refresh-cw" onPress={onRetry} />
    </Card>
  );
}
