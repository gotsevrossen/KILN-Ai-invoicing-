import { useEffect, useState } from 'react';
import { invoiceEmailStatus, type InvoiceEmailResult } from '@/data/db-pay';
import { db, ok, one } from '@/data/db-client';
import { useStore } from '@/data/store';
import type { DeliveryEvent } from '@/data/document-delivery';
import { useLang, type TFn } from '@/i18n';
import { Button, Card, T } from './ui';
export function invoiceEmailMessage(t: TFn, result: InvoiceEmailResult): string {
  const message = result.status ? t(`delivery.email.${result.status}`) : '';
  return result.stale ? `${message} ${t('delivery.email.stale')}`.trim() : message;
}

export function DeliveryStatus({ invoiceId, jobId, refresh }: { invoiceId?: string; jobId?: string; refresh?: boolean }) {
  const { state } = useStore();
  if (state.mode !== 'connected' || !state.businessId) return null;
  return <Status key={`${state.businessId}:${invoiceId ?? jobId}`} invoiceId={invoiceId} jobId={jobId} refresh={refresh} />;
}
function Status({ invoiceId, jobId, refresh }: { invoiceId?: string; jobId?: string; refresh?: boolean }) {
  const { t } = useLang();
  const [event, setEvent] = useState<DeliveryEvent | null>(null);
  const [email, setEmail] = useState<InvoiceEmailResult | null>(null);
  const [expired, setExpired] = useState(false);
  const [failed, setFailed] = useState(false); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    if (invoiceId && !refresh) {
      void invoiceEmailStatus(invoiceId).then((result) => { if (live) setEmail(result); }, () => {
        if (live) setEmail((previous) => ({ status: previous?.status ?? null, stale: true }));
      });
    }
    void (async () => {
      try {
        const type = invoiceId ? 'invoice' : 'estimate';
        const estimate = invoiceId ? null : one<{ id: string; sent_at: string | null; signed_at: string | null; declined_at: string | null }>(
          await db().from('estimates').select('id,sent_at,signed_at,declined_at').eq('job_id', jobId!).single(),
        );
        const id = invoiceId ?? estimate!.id;
        // after a change, only what happened to the copy sent now counts
        const since = estimate?.sent_at ? Date.parse(estimate.sent_at) : 0;
        const events = (ok(await db().from('document_delivery_events').select('document_type,document_id,stage,created_at').eq('document_type', type).eq('document_id', id).order('created_at', { ascending: false }).limit(50)) as DeliveryEvent[]).filter((e) => Date.parse(e.created_at) >= since);
        const lastLink = estimate && !estimate.signed_at && !estimate.declined_at
          ? ok(await db().from('estimate_access_links').select('expires_at').eq('estimate_id', id).is('revoked_at', null)
            .order('expires_at', { ascending: false }).limit(1).maybeSingle<{ expires_at: string }>()) : null;
        const rank = { customer_viewed: 4, owner_confirmed_shared: 3, share_opened: 2, link_prepared: 1 };
        const latest = events.reduce<DeliveryEvent | null>((best, item) => !best || rank[item.stage] > rank[best.stage] ? item : best, null);
        if (live) { setEvent(latest); setExpired(!!lastLink && Date.parse(lastLink.expires_at) <= Date.now()); setFailed(false); }
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; };
  }, [invoiceId, jobId, attempt, refresh]);
  return <Card style={{ gap: 8 }}><T v="label">{t('delivery.title')}</T><T v="small">{failed ? t('delivery.failed') : event ? t(`delivery.${event.stage}`) : t('delivery.issued')}</T>
    {expired && !failed ? <T v="small">{t('delivery.expired')}</T> : null}
    {email && (email.status || email.stale) ? <T v="small">{invoiceEmailMessage(t, email)}</T> : null}
    <Button label={t('delivery.retry')} variant="outline" onPress={() => setAttempt((n) => n + 1)} />
  </Card>;
}
