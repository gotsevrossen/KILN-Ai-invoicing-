import { useEffect, useRef, useState } from 'react';
import { Share } from 'react-native';

import { prepareEstimateAccess, recordDelivery, type EstimateAccess, type ShareChannel } from '@/data/document-delivery';
import { currentState, useStore } from '@/data/store';
import type { Customer } from '@/data/types';
import { useLang } from '@/i18n';
import { emailMessage, textMessage } from '@/lib/contact';
import { SendButtons } from './send-buttons';
import { Sheet } from './sheet';
import { Button, Notice, T } from './ui';

/** Issuing a quote and opening a composer never assert successful delivery. */
type SendEstimateSheetProps = {
  open: boolean; onClose: () => void; jobId: string; customer: Customer;
};

export function SendEstimateSheet(props: SendEstimateSheetProps) {
  const { state } = useStore();
  return <SendEstimateSheetBody key={`${state.mode}:${state.businessId}:${props.jobId}`} {...props} />;
}
function SendEstimateSheetBody({ open, onClose, jobId, customer }: SendEstimateSheetProps) {
  const { t } = useLang();
  const { actions, state } = useStore();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const active = () => alive.current && currentState().mode === state.mode && currentState().businessId === state.businessId;
  const [busy, setBusy] = useState<ShareChannel | null>(null);
  const [prepared, setPrepared] = useState<EstimateAccess | null>(null);
  const [opened, setOpened] = useState<ShareChannel | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState(false);
  const share = async (how: ShareChannel) => {
    setBusy(how); setError(false);
    try {
      await actions.sendEstimate(jobId);
      if (!active()) return;
      const link = prepared && Date.parse(prepared.expiresAt) > Date.now() ? prepared : await prepareEstimateAccess(jobId);
      if (!active()) return;
      setPrepared(link);
      const body = customer.lang === 'es'
        ? `Hola ${customer.firstName}, revisa y acepta tu presupuesto de ${state.profile.businessName}: ${link.url}`
        : `Hi ${customer.firstName}, review and accept your estimate from ${state.profile.businessName}: ${link.url}`;
      if (how === 'text') await textMessage(customer.phone, body);
      else if (how === 'email') await emailMessage(customer.lang === 'es' ? 'Tu presupuesto' : 'Your estimate', body, customer.email);
      else { const result = await Share.share({ message: body }); if (result.action === Share.dismissedAction) return; }
      if (!active()) return;
      setOpened(how);
      await recordDelivery('estimate', link.documentId, 'share_opened', how);
    } catch { if (active()) setError(true); } finally { if (active()) setBusy(null); }
  };
  return <Sheet open={open} onClose={onClose} title={t('share.estimateTitle')}>
    <T muted>{t('share.estimateHelp')}</T>
    {state.mode === 'connected' ? <>
      {prepared ? <Notice text={t('share.estimatePrepared')} tone="soft" /> : null}
      {opened && !confirmed ? <Button label={t('share.confirmSent')} disabled={!!busy} onPress={async () => {
        if (!prepared) return;
        setBusy(opened); setError(false);
        try { await recordDelivery('estimate', prepared.documentId, 'owner_confirmed_shared', opened); if (active()) setConfirmed(true); }
        catch { setError(true); } finally { setBusy(null); }
      }} /> : null}
      {confirmed ? <Notice text={t('share.markedShared')} /> : null}
      {/* the same choices as the invoice's send sheet; KILN doesn't email estimates itself, so "Email" opens the email app */}
      <SendButtons customer={customer} jobId={jobId} busy={busy} onClose={onClose}
        onSend={(how) => { if (how !== 'direct') void share(how); }} />
    </> : <T muted>{t('share.needSignIn')}</T>}
    {error ? <Notice text={t('share.failed')} tone="danger" /> : null}
  </Sheet>;
}
