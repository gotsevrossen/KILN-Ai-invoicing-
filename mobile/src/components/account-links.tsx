import { router, type Href } from 'expo-router';
import { useState } from 'react';

import { useAuth } from '@/data/auth';
import { useLang } from '@/i18n';
import { userError } from '@/lib/user-errors';

import { ListCard, ListRow, Notice } from './ui';

/**
 * Sign out, the policies and Delete my account, on pages a person can be held at before they reach
 * Settings (setup, joining, waiting for approval, subscribing). The stores require deletion to be reachable.
 */
export function AccountLinks({ settings = false }: { settings?: boolean }) {
  const { t } = useLang();
  const auth = useAuth();
  const [error, setError] = useState<string | null>(null);
  if (!auth.configured || !auth.session) return null;
  return <>
    {error ? <Notice text={error} tone="danger" icon="alert-circle" /> : null}
    <ListCard>
      {settings ? <ListRow icon="settings" title={t('home.settings')} chevron onPress={() => router.push('/settings' as Href)} /> : null}
      <ListRow icon="file-text" title={t('legal.terms')} chevron onPress={() => router.push('/terms' as Href)} />
      <ListRow icon="shield" title={t('legal.privacy')} chevron onPress={() => router.push('/privacy' as Href)} />
      <ListRow icon="trash-2" title={t('deleteAccount.title')} chevron onPress={() => router.push('/delete-account' as Href)} />
      <ListRow icon="log-out" title={t('auth.signOut')} onPress={() => {
        setError(null);
        void auth.signOut().then(() => router.replace('/sign-in'), (e: unknown) => setError(userError(t, e)));
      }} />
    </ListCard>
  </>;
}
