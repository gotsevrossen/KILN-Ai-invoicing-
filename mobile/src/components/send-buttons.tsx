import { router } from 'expo-router';

import type { Customer } from '@/data/types';
import { useLang } from '@/i18n';

import { Button } from './ui';

/** How the owner sends a document: their text app, KILN's own email, their email app, or the share menu. */
export type SendHow = 'text' | 'email' | 'share' | 'direct';

/**
 * The send choices shared by the estimate and invoice send sheets: text the customer's phone,
 * email the customer's saved address (or add one), the email app, and the share menu.
 * `directEmail`: KILN sends the email itself (invoices). Without it, "Email <address>" opens the
 * owner's email app with the address filled in, so there's no second email button.
 */
export function SendButtons({ customer, jobId, busy, directEmail = false, onSend, onClose }: {
  customer: Customer;
  jobId: string;
  busy: SendHow | null;
  directEmail?: boolean;
  onSend: (how: SendHow) => void;
  /** Closes the sheet before leaving for the customer's page to add an email. */
  onClose: () => void;
}) {
  const { t } = useLang();
  const label = (how: SendHow, text: string) => (busy === how ? t('invoice.working') : text);
  return <>
    <Button label={label('text', customer.phone ? t('invoice.textTo', { phone: customer.phone }) : t('invoice.textNoPhone'))}
      icon="message-square" big disabled={!!busy} onPress={() => onSend('text')} />
    {customer.email ? <Button label={label(directEmail ? 'direct' : 'email', t('share.emailTo', { email: customer.email }))}
      icon="mail" variant="outline" disabled={!!busy} onPress={() => onSend(directEmail ? 'direct' : 'email')} />
      : <Button label={t('share.addEmail')} icon="mail" variant="outline" disabled={!!busy}
        onPress={() => { onClose(); router.push(`/job/${jobId}/customer`); }} />}
    {directEmail || !customer.email
      ? <Button label={label('email', t('share.openEmailApp'))} icon="mail" variant="outline" disabled={!!busy} onPress={() => onSend('email')} />
      : null}
    <Button label={label('share', t('invoice.shareIt'))} icon="share" variant="soft" disabled={!!busy} onPress={() => onSend('share')} />
  </>;
}
