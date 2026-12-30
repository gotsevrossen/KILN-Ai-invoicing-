import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useStore } from '@/data/store';
import { useLang, type TFn } from '@/i18n';
import { tap } from '@/theme/tokens';
import { usePalette } from '@/theme/use-palette';

import { Card, Icon, Row, Screen, T } from './ui';

/**
 * Frame for previewing a customer web page inside the app. The black strip is
 * in the owner's language; the page itself is in the customer's.
 */
export function CustomerPage({
  who,
  tc,
  expires,
  scrollEnabled = true,
  bare = false,
  children,
}: {
  who: string;
  tc: TFn;
  /** When the private link stops working; left out while no link exists yet. */
  expires?: string;
  scrollEnabled?: boolean;
  /** The page draws its own business card and footer (the shared invoice view). */
  bare?: boolean;
  children: ReactNode;
}) {
  const p = usePalette();
  const { t } = useLang();
  const { state } = useStore();
  return (
    <View style={{ flex: 1, backgroundColor: p.ground }}>
      <SafeAreaView edges={['top']} style={{ backgroundColor: p.inverse }}>
        <Row style={{ justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 6 }}>
          <Row gap={8} style={{ flex: 1 }}>
            <Icon name="eye" size={16} color={p.onInverse} />
            <T v="small" color={p.onInverse} style={{ flex: 1 }}>{t('customer.preview', { name: who })}</T>
          </Row>
          <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ minHeight: tap.min, justifyContent: 'center', paddingHorizontal: 8 }}>
            <T v="label" color={p.onInverse}>{t('common.close')}</T>
          </Pressable>
        </Row>
      </SafeAreaView>
      <Screen noTopInset scrollEnabled={scrollEnabled}>
        {bare ? children : <>
        <BusinessCard name={state.profile.businessName} phone={state.profile.phone} email={state.profile.email} address={state.profile.address} />
        {children}
        <CustomerFooter tc={tc} expires={expires} />
        </>}
      </Screen>
    </View>
  );
}

/** Whose document this is: the same card at the top of every customer page. */
export function BusinessCard({ name, phone, email, address }: { name: string; phone?: string | null; email?: string | null; address?: string | null }) {
  const p = usePalette();
  const link = (label: string, url: string) => (
    <Pressable accessibilityRole="link" hitSlop={{ left: 8, right: 8 }} onPress={() => { Linking.openURL(url).catch(() => {}); }} style={{ minHeight: 32, justifyContent: 'center' }}>
      <T v="small" muted style={{ textDecorationLine: 'underline' }}>{label}</T>
    </Pressable>
  );
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      {/* the business's first letter until logo upload exists */}
      <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: p.accent, alignItems: 'center', justifyContent: 'center' }}>
        <T v="h3" color={p.onAccent}>{name.trim().charAt(0).toUpperCase() || 'K'}</T>
      </View>
      <View style={{ flex: 1 }}>
        <T v="h3">{name}</T>
        {phone ? link(phone, `tel:${phone.replace(/[^\d+]/g, '')}`) : null}
        {email ? link(email, `mailto:${email}`) : null}
        {address ? <T v="small" muted>{address}</T> : null}
      </View>
    </Card>
  );
}

/** The foot of every page a customer opens from a link: when it closes, and KILN's own policies. */
export function CustomerFooter({ tc, expires }: { tc: TFn; expires?: string }) {
  const p = usePalette();
  const link = (label: string, href: '/privacy' | '/terms') => (
    <Pressable accessibilityRole="link" onPress={() => router.push(href)} style={{ minHeight: tap.min, justifyContent: 'center', paddingHorizontal: 8 }}>
      <T v="small" muted style={{ textDecorationLine: 'underline' }}>{label}</T>
    </Pressable>
  );
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      {expires ? <Row gap={6}>
        <Icon name="lock" size={14} color={p.muted} />
        <T v="small" muted>{tc('customer.privateLink', { date: expires })}</T>
      </Row> : null}
      <T v="small" muted>{tc('customer.sentWith')}</T>
      <Row gap={8}>{link(tc('legal.privacy'), '/privacy')}{link(tc('legal.terms'), '/terms')}</Row>
    </View>
  );
}
