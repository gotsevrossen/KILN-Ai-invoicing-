import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { Sheet } from '@/components/sheet';
import { Button, Card, Field, LineRow, Notice, PageHeader, Screen, Segmented, T } from '@/components/ui';
import { useAuth } from '@/data/auth';
import { invoiceRegisterCsv, loadInvoiceRegister, paymentRegisterCsv } from '@/data/billing-export';
import { onLiveRefresh } from '@/data/live-events';
import { currentState } from '@/data/store';
import { useLang } from '@/i18n';
import { useFormat } from '@/lib/format';
import { localDate } from '@/lib/invoice-aging';
import { shareCsv } from '@/lib/share-csv';

import { ArchivedDocuments } from './saved-documents';
import { cleanupText } from './text';

export function DocumentHistoryScreen() {
  const { businessId, role } = useAuth();
  const { appLang } = useLang();
  const c = cleanupText(appLang);
  return <Screen header={<PageHeader title={c.history} back={() => router.back()} />}>
    {businessId && (role === 'owner' || role === 'manager')
      ? <DocumentHistory key={`${businessId}:${role}`} businessId={businessId} owner={role === 'owner'} />
      : <T muted>{c.historyUnavailable}</T>}
  </Screen>;
}

function DocumentHistory({ businessId, owner }: { businessId: string; owner: boolean }) {
  const { appLang } = useLang();
  const c = cleanupText(appLang);
  const [section, setSection] = useState<'invoices' | 'saved'>('invoices');
  const [query, setQuery] = useState('');
  return <>
    {owner ? <Segmented label={c.history} value={section} onChange={setSection} options={[
      { key: 'invoices', label: c.invoices }, { key: 'saved', label: c.savedEstimatesAndChanges },
    ]} /> : null}
    <Field placeholder={c.search} accessibilityLabel={c.search} value={query} onChangeText={setQuery} returnKeyType="search" />
    {owner && section === 'invoices' ? <InvoiceHistory businessId={businessId} query={query} />
      : <ArchivedDocuments businessId={businessId} query={query} includeInvoices={!owner} />}
  </>;
}

function InvoiceHistory({ businessId, query }: { businessId: string; query: string }) {
  const { appLang, t } = useLang();
  const c = cleanupText(appLang);
  const f = useFormat();
  const [rows, setRows] = useState<Awaited<ReturnType<typeof loadInvoiceRegister>> | null>(null);
  const [filter, setFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [limit, setLimit] = useState(80);
  const [busy, setBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const focused = useRef(false);
  useFocusEffect(useCallback(() => {
    void attempt;
    let active = true;
    focused.current = true;
    let revision = 0;
    const load = () => {
      const request = ++revision;
      void loadInvoiceRegister(businessId).then((result) => {
        if (active && request === revision) { setRows(result); setError(false); }
      }, () => { if (active && request === revision) setError(true); });
    };
    load();
    const unsubscribe = onLiveRefresh(load);
    return () => { active = false; focused.current = false; unsubscribe(); };
  }, [businessId, attempt]));
  const q = query.trim().toLowerCase();
  const shown = rows?.filter(({ data }) => (filter === 'all' || (filter === 'paid' ? data.status === 'paid' : data.status !== 'paid')) &&
    `${data.number} ${data.customer} ${data.job} ${data.address ?? ''}`.toLowerCase().includes(q)) ?? [];
  const exportRecords = async (kind: 'invoices' | 'payments') => {
    setBusy(true); setError(false);
    setExportOpen(false);
    try {
      const csv = kind === 'invoices' ? invoiceRegisterCsv((await loadInvoiceRegister(businessId)).map(({ data }) => data)) : await paymentRegisterCsv(businessId);
      if (focused.current && currentState().businessId === businessId) await shareCsv(`kiln-${kind}.csv`, csv);
    } catch { if (focused.current) setError(true); }
    finally { setBusy(false); }
  };
  return <>
    <Button label={c.exportCsv} icon="download" variant="outline" disabled={busy} onPress={() => setExportOpen(true)} />
    <Sheet title={c.exportCsv} open={exportOpen} onClose={() => setExportOpen(false)}>
      <Button label={c.exportInvoices} disabled={busy} onPress={() => exportRecords('invoices')} />
      <Button label={c.exportPayments} variant="outline" disabled={busy} onPress={() => exportRecords('payments')} />
    </Sheet>
    {error ? <>
      <Notice text={c.exportFailed} tone="danger" />
      <Button label={c.reloadHistory} variant="outline" onPress={() => setAttempt((value) => value + 1)} />
    </> : null}
    <Segmented label={c.status} value={filter} onChange={setFilter} options={[
      { key: 'all', label: c.statusAll }, { key: 'open', label: c.statusOpen }, { key: 'paid', label: c.statusPaid },
    ]} />
    {!rows && !error ? <T>{t('common.loading')}</T> : null}
    {rows && !shown.length ? <T muted>{c.noInvoices}</T> : null}
    {shown.slice(0, limit).map(({ record_id, data, archived }) => <Card key={record_id} style={{ gap: 6 }}>
      <T v="label">{data.number} · {data.customer}</T>
      <T v="small" muted>{data.job}</T>
      {data.dueOn ? <T v="small" muted>{f.date(data.dueOn)}</T> : null}
      <LineRow label={data.status === 'paid' ? c.invoicePaid
        : data.dueOn && data.dueOn < localDate() ? c.overdue : c.balance}
        value={f.money(data.status === 'paid' ? data.paid : Math.max(0, data.total - data.paid))} />
      <Button label={c.openInvoice} variant="outline" onPress={() => router.push(archived ? `/saved-documents/${record_id}` : `/invoice/${record_id}`)} />
    </Card>)}
    {shown.length > limit ? <Button label={c.showMore} variant="outline" onPress={() => setLimit(limit + 80)} /> : null}
  </>;
}
