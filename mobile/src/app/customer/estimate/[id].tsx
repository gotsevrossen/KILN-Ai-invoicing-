import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import { CustomerPage } from '@/components/customer-page';
import { ScopeCard } from '@/components/job-scope';
import { estimateReady } from '@/lib/billing';
import { RecordGate } from '@/components/record-gate';
import { Sheet } from '@/components/sheet';
import { SignaturePad, type SignatureInk } from '@/components/signature-pad';
import { Button, Card, Checkbox, Field, Hair, LineRow, Notice, Row, T } from '@/components/ui';
import * as sample from '@/data/sample';
import { customerOf, documentScope, estimateDocLines, estimateDraft, hasCustomerEstimate, jobById } from '@/data/selectors';
import { useStore } from '@/data/store';
import type { DocLine } from '@/data/types';
import { useTFor } from '@/i18n';
import { formatters } from '@/lib/format';
import { documentTotals, lineTotal, percentOf } from '@/lib/money';
import { font, radius, tap } from '@/theme/tokens';
import { usePalette } from '@/theme/use-palette';

/** Customer estimate page. `id` is a sent estimate (e-208) or a job whose draft is being previewed (walsh). */
function CustomerEstimate() {
  const p = usePalette();
  const { state, actions } = useStore();
  const { id } = useLocalSearchParams<{ id: string }>();

  const saved = sample.customerEstimates.find((e) => e.id === id);
  const job = jobById(saved ? saved.jobId : id);
  const customer = customerOf(job);
  const tc = useTFor(customer.lang);
  const fc = formatters(customer.lang);

  // Incomplete drafts are clearly marked and cannot be accepted.
  const draft = saved ? null : estimateDraft(state, job.id);
  const lines: DocLine[] = saved ? saved.lines : estimateDocLines(draft!);
  // non-breaking hyphen keeps "E-208" on one line under the big title
  const number = (saved ? saved.number : draft?.number ?? 'E-209').replace('-', '‑');
  // a real estimate's link works for 30 days from when it's shared
  const good = saved ? tc('customer.goodUntil', { date: fc.date(saved.goodUntil) }) : tc('customer.goodFor', { days: 30 });
  const tax = saved ? saved.tax ?? { rateBps: 0, labor: false, materials: false } : draft?.tax ?? state.settings.tax;
  const totals = documentTotals(lines, tax);
  const total = totals.total;
  const askDeposit = draft ? draft.depositOn : true;
  const depositBps = draft ? draft.depositBps : state.settings.depositBps;
  const deposit = askDeposit ? percentOf(total, depositBps) : 0;

  const [ink, setInk] = useState<SignatureInk>([]);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [name, setName] = useState('');
  const [hasInk, setHasInk] = useState(false);
  const markInk = useCallback(() => setHasInk(true), []);
  const [drawing, setDrawing] = useState(false);
  const [padKey, setPadKey] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [done, setDone] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [declined, setDeclined] = useState(!!draft?.declinedAt);
  const canAccept = saved ? true : !!draft?.sent && !draft.signed && !draft.declinedAt && estimateReady(draft);
  const ready = canAccept && name.trim().length > 1 && hasInk && agreed;
  const unit = (l: DocLine) => (l.unit ? tc(`estimate.units.${l.unit}`) : '');

  return (
    <CustomerPage who={customer.firstName} tc={tc} expires={saved ? fc.date(saved.goodUntil) : undefined} scrollEnabled={!drawing}>
      <View style={{ gap: 4 }}>
        <T v="title">{tc('customer.estimateNo', { n: number })}</T>
        <T v="small" muted>
          {tc('customer.forName', { name: customer.name })} · {job.address} · {good}
        </T>
      </View>

      {!saved && !draft?.sent ? <Notice text={tc('review.previewOnly')} tone="soft" /> : null}
      {draft?.signed ? <Notice text={tc('review.accepted')} /> : null}
      {draft && !estimateReady(draft) ? <Notice text={tc('review.unresolved')} tone="soft" /> : null}
      <ScopeCard scope={saved || draft?.sent ? draft?.scope : documentScope(state, job)}
        excluded={draft?.lines.filter((line) => line.excluded).map((line) => line.description)} t={tc} />
      <Card style={{ gap: 6 }}>
        {lines.map((l) => (
          <LineRow
            key={l.id}
            label={l.description}
            sub={l.unit && l.unit !== 'flat' ? `${fc.qty(l.qtyHundredths)} ${unit(l)} × ${fc.money(l.unitCents)}` : undefined}
            value={fc.money(lineTotal(l.qtyHundredths, l.unitCents))}
          />
        ))}
        <Hair style={{ marginVertical: 6, backgroundColor: p.ink, height: 2 }} />
        {totals.tax > 0 ? <>
          <LineRow label={tc('invoice.subtotal')} value={fc.money(totals.subtotal)} />
          <LineRow label={tc('customer.taxAll', { pct: fc.pct(tax.rateBps) })} value={fc.money(totals.tax)} />
        </> : null}
        <LineRow label={tc('customer.total')} value={fc.money(total)} strong />
      </Card>

      {askDeposit && deposit > 0 ? (
        <Card tone="inverse" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T v="label" color={p.onInverse}>{tc('customer.depositTitle', { pct: fc.pct(depositBps) })}</T>
            <T v="small" color={p.onInverseMuted}>{tc('customer.depositSub')}</T>
          </View>
          <T v="money" color={p.onInverse} style={{ fontFamily: font.black, fontSize: 24 }}>{fc.money(deposit)}</T>
        </Card>
      ) : null}

      {saveError ? <Notice text={tc('improvements.approvalFailed')} tone="danger" /> : null}
      {declined ? <Notice text={tc('customer.declined')} tone="soft" /> : done ? (
        <Notice text={askDeposit && deposit > 0 ? tc('customer.signedDeposit', { business: state.profile.businessName }) : tc('customer.signed')} icon="check-circle" />
      ) : canAccept ? (
        <>
          <Field label={tc('customer.yourName')} value={name} onChangeText={setName} placeholder={tc('customer.namePlaceholder')} autoComplete="name" />
          <View style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="label">{tc('customer.signFinger')}</T>
              <Pressable onPress={() => { setPadKey((k) => k + 1); setHasInk(false); setInk([]); }} accessibilityRole="button" style={{ minHeight: tap.min, justifyContent: 'center', paddingHorizontal: 8 }}>
                <T v="label" style={{ textDecorationLine: 'underline' }}>{tc('changeOrder.clear')}</T>
              </Pressable>
            </Row>
            <SignaturePad key={padKey} placeholder={tc('customer.signHere')} label={tc('customer.signFinger')} onInk={markInk} onDrawing={setDrawing} onChange={setInk} />
          </View>
          <Checkbox
            label={deposit > 0 ? tc('customer.accept', { total: fc.money(total), deposit: fc.money(deposit) }) : tc('customer.acceptOnly', { total: fc.money(total) })}
            value={agreed}
            onChange={setAgreed}
          />
          <Button label={tc('customer.signPay')} big disabled={!ready || busy || ink.flat().length < 2} onPress={async () => {
              setBusy(true); setSaveError(false);
              try { if (!saved) await actions.signEstimate(job.id, name.trim(), ink); setDone(true); }
              catch { setSaveError(true); } finally { setBusy(false); }
            }} style={{ borderRadius: radius.sm }} />
          <Button label={tc('customer.decline')} variant="outline" disabled={busy} onPress={() => setDeclining(true)} />
          <Sheet open={declining} onClose={() => setDeclining(false)} title={tc('customer.declineSure')}>
            <T v="body">{tc('customer.declineEstimateBody')}</T>
            <Button label={tc('customer.decline')} variant="danger" big disabled={busy} onPress={async () => {
              setBusy(true); setSaveError(false);
              try { if (!saved) await actions.declineEstimate(job.id); setDeclined(true); }
              catch { setSaveError(true); } finally { setBusy(false); setDeclining(false); }
            }} />
            <Button label={tc('common.cancel')} variant="outline" disabled={busy} onPress={() => setDeclining(false)} />
          </Sheet>
        </>
      ) : null}
    </CustomerPage>
  );
}

/** Waits for the record to load (a link or refresh can arrive first) instead of crashing. */
export default function CustomerEstimateRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useStore();
  return <RecordGate found={() => hasCustomerEstimate(id)}><CustomerEstimate key={`${state.businessId ?? 'example'}:${id}`} /></RecordGate>;
}
