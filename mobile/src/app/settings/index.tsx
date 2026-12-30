import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AppLockSetting } from '@/components/app-lock';
import { AiConsentSetting } from '@/components/ai-consent';
import { UsageSetting } from '@/components/usage-tracker';
import { LanguageChoice } from '@/components/language-choice';
import { Button, Card, Hair, ListCard, ListRow, Notice, OptionGroup, PageHeader, Screen, Segmented, SwitchRow, T } from '@/components/ui';
import { useSubscription } from '@/data/subscription';
import { useAiReady } from '@/data/ai';
import { useAuth } from '@/data/auth';
import { loadAutoSave, saveAutoSave } from '@/data/job-cleanup';
import { useStore } from '@/data/store';
import { saveTeamSettings, type TeamSettings } from '@/data/team-access';
import { accountText } from '@/features/account/text';
import { cleanupText } from '@/features/cleanup/text';
import { teamText } from '@/features/team/text';
import { refreshTeam, useTeam } from '@/features/team/use-team';
import { can } from '@/lib/permissions';
import { useLang } from '@/i18n';
import { userError } from '@/lib/user-errors';
import { loadVoiceLang, saveVoiceLang, type VoiceLang } from '@/lib/voice';
import { useThemeMode } from '@/theme/theme-mode';
import { appVersionText } from '@/lib/app-version';

/** Settings home: language right here, everything else one tap away on its own page. */
export default function Settings() {
  const { t, appLang } = useLang();
  const { state, actions } = useStore();
  const ai = useAiReady(state.mode);
  const auth = useAuth();
  const subscription = useSubscription();
  const theme = useThemeMode();
  const s = state.settings;
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(loadVoiceLang);
  const [error, setError] = useState<string | null>(null);
  const unpriced = state.priceList.filter((i) => i.unitCents === null).length;
  const team = useTeam();
  const c = teamText(appLang);
  const owner = can(auth.role, 'businessSettings');
  const [teamError, setTeamError] = useState<string | null>(null);
  const k = cleanupText(appLang);
  const a = accountText(appLang);
  const connected = state.mode === 'connected' && !!auth.businessId;
  const [autoSave, setAutoSave] = useState<boolean | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  useEffect(() => {
    if (!connected || !owner || !auth.businessId) return;
    let live = true;
    loadAutoSave(auth.businessId).then((on) => { if (live) setAutoSave(on); }, (e: unknown) => { if (live) setDocsError(userError(t, e)); });
    return () => { live = false; };
  }, [connected, owner, auth.businessId, t]);
  const changeAutoSave = (on: boolean) => {
    if (!auth.businessId) return;
    const before = autoSave;
    setAutoSave(on);
    setDocsError(null);
    saveAutoSave(auth.businessId, on).catch((e: unknown) => { setAutoSave(before); setDocsError(userError(t, e)); });
  };
  const setTeam = (patch: Partial<TeamSettings>) => {
    if (!team.businessId) return;
    setTeamError(null);
    saveTeamSettings(team.businessId, patch).then(refreshTeam, (e: unknown) => setTeamError(userError(t, e)));
  };

  return (
    <Screen
      header={
        <PageHeader title={t('settings.title')} back={() => router.back()} />
      }>

      <Card divided style={{ gap: 8 }}>
        <View style={{ gap: 4 }}>
          <T v="h3">{state.profile.businessName}</T>
          {state.profile.phone || state.profile.email ? <T v="small" muted>{[state.profile.phone, state.profile.email].filter(Boolean).join(' · ')}</T> : null}
        </View>
        {owner ? <ListRow icon="briefcase" title={a.editBusiness} chevron onPress={() => router.push('/settings/business')} /> : null}
        {auth.configured && auth.session ? <ListRow icon="user" title={a.accountTitle} sub={auth.session.user.email} chevron onPress={() => router.push('/settings/account')} /> : null}
        {subscription.sub ? <ListRow icon="award" title={t('sub.title')} chevron onPress={() => router.push('/settings/subscription' as Href)} /> : null}
      </Card>

      <ListCard>
        {owner ? <>
          <ListRow icon="tool" title={t('settings.trades')} sub={state.profile.trades.map((id) => t(`trades.${id}`)).join(', ')} onPress={() => router.push('/settings/trades')} />
        </> : null}
        <ListRow
          icon="tag"
          iconTone={unpriced > 0 ? 'flag' : 'soft'}
          title={t('settings.priceList')}
          sub={unpriced > 0 ? t('settings.needPrices', { count: unpriced }) : t('settings.itemCount', { count: state.priceList.length })}
          onPress={() => router.push('/settings/prices')}
        />
        {owner ? <>
          <ListRow icon="percent" title={t('settings.pricing')} sub={t('settings.pricingSub', { markup: s.markupBps / 100, tax: s.tax.rateBps / 100 })} onPress={() => router.push('/settings/pricing')} />
          <ListRow icon="credit-card" title={t('settings.payments')}
            sub={`${t('settings.due')}: ${s.dueDays === 0 ? t('settings.dueOnReceipt') : t('settings.dueDays', { days: s.dueDays })}`}
            onPress={() => router.push('/settings/payments')} />
        </> : null}
        {connected && (auth.role === 'owner' || auth.role === 'manager') ? (
          <ListRow icon="file-text" title={k.history} onPress={() => router.push('/saved-documents')} />
        ) : null}
      </ListCard>

      {team.businessId && owner && team.data ? (
        <Card divided style={{ gap: 12 }}>
          <T v="eyebrow">{c.teamSection}</T>
          <SwitchRow label={c.hasTeam} help={c.hasTeamHelp} value={team.data.settings.hasTeam} onChange={(hasTeam) => setTeam({ hasTeam })} />
          {team.data.settings.hasTeam ? <>
            <SwitchRow label={c.crewPrices} help={c.crewPricesHelp} value={team.data.settings.crewSeesPrices} onChange={(crewSeesPrices) => setTeam({ crewSeesPrices })} />
            <SwitchRow label={c.managerCosts} help={c.managerCostsHelp} value={team.data.settings.managersSeeCosts} onChange={(managersSeeCosts) => setTeam({ managersSeeCosts })} />
          </> : null}
          {teamError ? <Notice text={teamError} tone="danger" icon="alert-circle" /> : null}
        </Card>
      ) : null}

      {owner && ((connected && autoSave !== null) || ai) ? (
        <Card divided style={{ gap: 12 }}>
          {connected && autoSave !== null ? <SwitchRow label={k.autoSave} help={k.autoSaveHelp} value={autoSave} onChange={changeAutoSave} /> : null}
          {docsError ? <Notice text={docsError} tone="danger" icon="alert-circle" /> : null}
          {ai ? <SwitchRow label={t('ai.scopeSetting')} help={t('ai.scopeSettingHelp')} value={state.aiScope} onChange={actions.setAiScope} /> : null}
        </Card>
      ) : null}

      <Card divided style={{ gap: 12 }}>
        <OptionGroup>
          <T v="label">{t('settings.language')}</T>
          <LanguageChoice label={t('settings.language')} help={t('settings.languageHelp')} />
        </OptionGroup>
        <OptionGroup>
          <T v="label">{t('voice.langSetting')}</T>
          <Segmented label={t('voice.langSetting')} value={voiceLang}
            onChange={(v) => { setVoiceLang(v); saveVoiceLang(v); }}
            options={[{ key: 'app', label: t('voice.sameAsApp') }, { key: 'en', label: 'English' }, { key: 'es', label: 'Español' }]} />
          <T v="small" muted>{t('voice.langHelp')}</T>
        </OptionGroup>
        <OptionGroup>
          <T v="label">{t('settings.theme')}</T>
          <Segmented label={t('settings.theme')} value={theme.mode} onChange={theme.setMode}
            options={[{ key: 'light', label: t('settings.themeLight') }, { key: 'dark', label: t('settings.themeDark') }, { key: 'system', label: t('settings.themeSystem') }]} />
        </OptionGroup>
        <AppLockSetting divider />
        <AiConsentSetting divider />
        <UsageSetting divider />
      </Card>

      <ListCard>
        <ListRow icon="shield" title={t('legal.privacy')} chevron onPress={() => router.push('/privacy' as Href)} />
        <ListRow icon="file-text" title={t('legal.terms')} chevron onPress={() => router.push('/terms' as Href)} />
        {auth.configured && auth.session ? <ListRow icon="trash-2" title={t('deleteAccount.title')} chevron onPress={() => router.push('/delete-account' as Href)} /> : null}
      </ListCard>

      <Card style={{ gap: 8 }}>
        {auth.configured ? (
          <>
            {error ? <Notice text={error} tone="danger" icon="alert-circle" /> : null}
            <Button label={t('auth.signOut')} icon="log-out" variant="outline" onPress={() => {
              setError(null);
              void auth.signOut().then(() => router.replace('/sign-in')).catch((e: unknown) => setError(userError(t, e)));
            }} />
          </>
        ) : (
          <Button
            label={t('settings.redoSetup')}
            icon="refresh-cw"
            variant="outline"
            onPress={() => {
              actions.redoSetup();
              router.replace('/setup');
            }}
          />
        )}
      </Card>

      <T v="small" muted style={{ textAlign: 'center' }}>{t('settings.version', { version: appVersionText() })}</T>

      {state.mode === 'example' ? <>
        <Hair />
        <Notice text={t('settings.about')} icon="info" tone="soft" />
      </> : null}
    </Screen>
  );
}
