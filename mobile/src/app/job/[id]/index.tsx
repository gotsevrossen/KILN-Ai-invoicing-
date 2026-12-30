import { JobPayments } from '@/components/job-payments';
import { JobTeam } from '@/features/team/job-team';
import { OfflineStatus } from '@/components/offline-status';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { aiErrorText } from '@/components/ai-parts';
import { ActivityDays, useJobActivity } from '@/components/job-activity';
import { PhotoSourceSheet } from '@/components/job-photos';
import { useJobDocs, type DocStatus } from '@/components/job-docs';
import { RecordGate } from '@/components/record-gate';
import { Sheet } from '@/components/sheet';
import { Stepper } from '@/components/stepper';
import { WorkSheet } from '@/components/work-sheet';
import { canReadNoteForWork, NoteWorkSheet } from '@/components/note-work';
import { Button, Card, Field, Hair, Icon, IconButton, ListCard, ListRow, Notice, PageHeader, Row, Screen, T, type IconName } from '@/components/ui';
import { useAiReady, draftChange, type ChangeDraft } from '@/data/ai';
import * as sample from '@/data/sample';
import { changeOrderBase, canDeleteJob, changeOrdersForJob, customerOf, hasJob, hoursFor, invoiceForJob, jobById, jobStage, partsCost, type Stage, workTotal } from '@/data/selectors';
import { useStore } from '@/data/store';
import { useLang } from '@/i18n';
import type { AssistantText } from '@/i18n/assistant';
import { FlameIcon } from '@/components/flame-icon';
import { localized } from '@/i18n/side-text';
import { priceChange } from '@/lib/ai-check';
import { callNumber, dialable, textNumber } from '@/lib/contact';
import { useFormat } from '@/lib/format';
import { parseHundredths, parsePositive } from '@/lib/parse-amount';
import { quantityText } from '@/lib/unit-text';
import { usePalette } from '@/theme/use-palette';

function parseHours(text: string): number | null {
  const hundredths = parsePositive(text);
  return hundredths !== null && hundredths <= 2400 ? hundredths : null;
}

function JobDetail() {
  const p = usePalette();
  const { t, appLang } = useLang();
  const f = useFormat();
  const { state, actions } = useStore();
  const ai = useAiReady(state.mode);
  useEffect(() => { const timer = setInterval(() => { void actions.refreshDocuments().catch(() => {}); }, 15000); return () => clearInterval(timer); }, [actions]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = jobById(id);
  const customer = customerOf(job);
  const invoice = invoiceForJob(job.id);
  const changes = changeOrdersForJob(job.id);
  const pendingChange = changes.find((change) => !state.signed[change.id] && !state.declinedChanges.includes(change.id));
  const co = pendingChange ?? changes[changes.length - 1];
  const { stage, detail } = jobStage(state, job);

  // a sent estimate opens as the customer sees it; a draft opens in the builder
  const sentEstimate = sample.customerEstimates.find((e) => e.jobId === job.id);
  const draft = state.estimates[job.id];
  const customerEstimateRoute: Href = sentEstimate ? `/customer/estimate/${sentEstimate.id}` : `/customer/estimate/${job.id}`;
  const builderRoute: Href = `/estimate/${job.id}`;

  const [hoursOpen, setHoursOpen] = useState(false);
  const [hoursText, setHoursText] = useState('');
  const [hoursNote, setHoursNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteWork, setNoteWork] = useState<string | null>(null);
  const [photoAdded, setPhotoAdded] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeDescription, setChangeDescription] = useState('');
  const [changePrice, setChangePrice] = useState('');
  const changeCents = parseHundredths(changePrice, { negative: true });
  // KILN writes up the owner's quick note for the customer and prices it from the owner's own list
  const [changeDraft, setChangeDraft] = useState<ChangeDraft | null>(null);
  const [changeDrafting, setChangeDrafting] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const draftWithKiln = () => {
    setChangeDrafting(true);
    setChangeError(null);
    draftChange({
      lang: customer.lang,
      title: job.title.slice(0, 200),
      note: changeDescription.slice(0, 2000),
      agreed: (draft?.lines ?? []).filter((l) => !l.excluded).slice(0, 100).map((l) => l.description.slice(0, 300)),
      items: state.priceList.slice(0, 400).map((i) => ({ id: i.id, name: i.name.slice(0, 160), unit: i.unit })),
    })
      .then((d) => {
        setChangeDescription(d.description);
        const { cents } = priceChange(d, state.priceList);
        if (cents !== null) setChangePrice((cents / 100).toFixed(2));
        setChangeDraft(d);
      }, (e: unknown) => setChangeError(aiErrorText(t, e)))
      .finally(() => setChangeDrafting(false));
  };
  const changeTooLow = changeCents !== null && changeOrderBase(state, job) + changeCents < 0;
  const changePriced = changeDraft ? priceChange(changeDraft, state.priceList) : null;
  const itemName = (itemId: string) => state.priceList.find((i) => i.id === itemId)?.name ?? itemId;
  const hoursValue = parseHours(hoursText);
  const canUnskip = state.skippedEstimates.includes(job.id) && !draft?.signed && !invoice && !co;

  // ---------- tapping the progress bar ----------
  // a draft opens in the builder; once sent or signed, it opens as the customer sees it
  const estimateRoute: Href = draft && !draft.signed && !sentEstimate ? builderRoute : draft || sentEstimate ? customerEstimateRoute : builderRoute;
  const onStep: Partial<Record<Stage, () => void>> = {
    estimate: canUnskip
      ? () => actions.unskipEstimate(job.id)
      : draft || sentEstimate || stage === 'estimate'
        ? () => router.push(estimateRoute)
        : undefined,
    // back from an unsent invoice draft; a sent invoice locks the work
    work: detail === 'invoiceDraft' ? () => actions.reopenWork(job.id) : undefined,
    // only opens an invoice that exists, so a stray tap never makes one
    invoice: invoice && stage !== 'paid' ? () => router.push(`/invoice/${actions.finishJob(job.id)}`) : undefined,
    paid: invoice && stage === 'paid' ? () => router.push(`/invoice/${invoice.id}`) : undefined,
  };

  // ---------- what's next ----------
  type Next = { title: string; body: string; action?: { label: string; icon: IconName; onPress: () => void }; extra?: ReactNode };
  const next: Next = (() => {
    switch (detail) {
      case 'estimateDraft':
        return {
          title: t('flow.estimateDraft'),
          body: t('flow.estimateDraftBody'),
          action: { label: t('flow.buildEstimate'), icon: 'clipboard', onPress: () => router.push(builderRoute) },
          extra: <Button label={t('flow.skipEstimate')} variant="outline" onPress={() => actions.skipEstimate(job.id)} />,
        };
      case 'estimateWaiting':
        if (draft?.declinedAt) return {
          title: t('flow.estimateDeclined', { name: customer.firstName }),
          body: t('flow.estimateDeclinedBody'),
          action: { label: t('flow.changeEstimate'), icon: 'edit-3', onPress: () => router.push(builderRoute) },
          extra: <Button label={t('flow.continueWithout')} variant="outline" onPress={() => actions.skipEstimate(job.id)} />,
        };
        return {
          title: t('flow.estimateWaiting', { name: customer.firstName }),
          body: t('flow.estimateWaitingBody'),
          extra: <View style={{ gap: 8 }}>
            <Button label={t('estimate.sendOrChange')} icon="send" variant="outline" onPress={() => router.push(builderRoute)} />
            {/* a sample estimate has no draft behind it to skip */}
            {draft ? <Button label={t('flow.continueWithout')} variant="outline" onPress={() => actions.skipEstimate(job.id)} /> : null}
          </View>,
          action: { label: t('flow.openEstimate'), icon: 'eye', onPress: () => router.push(customerEstimateRoute) },
        };
      case 'working':
        return {
          title: t('flow.working'),
          body: t('flow.workingBody'),
          action: {
            label: t('flow.jobDone'),
            icon: 'check',
            onPress: () => router.push(`/invoice/${actions.finishJob(job.id)}`),
          },
          // undo a skipped estimate, but only while nothing has been signed or invoiced
          extra: canUnskip ? <Button label={t('flow.backToEstimate')} icon="corner-up-left" variant="outline" onPress={() => actions.unskipEstimate(job.id)} /> : undefined,
        };
      case 'invoiceDraft':
        return {
          title: t('flow.invoiceDraft'),
          body: t('flow.invoiceDraftBody'),
          action: invoice ? { label: t('flow.reviewInvoice'), icon: 'file-text', onPress: () => router.push(`/invoice/${invoice.id}`) } : undefined,
          // not sent yet, so the owner can still add hours, photos, or receipts
          extra: <Button label={t('flow.backToWork')} icon="corner-up-left" variant="outline" onPress={() => actions.reopenWork(job.id)} />,
        };
      case 'invoiceSent':
        return {
          title: t('flow.invoiceSent'),
          body: t('flow.invoiceSentBody'),
          action: invoice ? { label: t('flow.markPaid'), icon: 'dollar-sign', onPress: () => router.push(`/invoice/${invoice.id}?pay=1` as Href) } : undefined,
          extra: invoice ? <Button label={t('flow.viewInvoice')} variant="outline" onPress={() => router.push(`/invoice/${invoice.id}`)} /> : undefined,
        };
      default:
        return { title: t('flow.paidDone'), body: t('flow.paidBody') };
    }
  })();

  // ---------- summaries: each opens its own page ----------
  const activity = useJobActivity(job.id);
  const docs = useJobDocs(job);
  const status = (x: DocStatus) => t(`job.docStatus.${x}`);
  const docsSub = [
    docs.estimate ? `${t('job.estimate')}: ${status(docs.estimate.status)}` : null,
    ...docs.changes.map(({ co: c, status: x }) => `${t('job.changeOrder')} #${c.number}: ${status(x)}`),
    docs.invoiceStatus ? `${t('flow.invoice')}: ${status(docs.invoiceStatus)}` : null,
  ].filter(Boolean).join(' · ') || t('job.noDocuments');
  const hours = hoursFor(state, job.id);
  const costSub = [
    job.pricing === 'hourly' && job.rateCents ? t('job.perHour', { amount: f.money(job.rateCents) }) : t('job.flat'),
    job.pricing === 'hourly' || hours > 0 ? quantityText(t, f, hours, 'hour') : null,
    `${t('job.partsCost')} ${f.money(partsCost(state, job.id))}`,
    state.workItems.some((w) => w.jobId === job.id) ? t('job.workTotal', { amount: f.money(workTotal(state, job.id)) }) : null,
  ].filter(Boolean).join(' · ');
  // photos and notes help on a site visit; work, receipts, and hours wait for the Work step
  const canCapture = stage === 'estimate' || stage === 'work';
  const canLogWork = stage === 'work';

  return (
    <Screen
      header={
        <>
          <PageHeader stacked
            title={job.title}
            back={() => router.back()}
            right={
              <>
                {/* the KILN chat, already knowing this job */}
                {ai ? <IconButton icon="zap" tone="accent" glyph={(color) => <FlameIcon color={color} />} label={localized<AssistantText>('assistant', appLang).open} onPress={() => router.push(`/assistant?job=${job.id}`)} /> : null}
                {dialable(customer.phone) ? (
                <>
                  <IconButton icon="phone" label={t('job.call', { name: customer.firstName })} onPress={() => callNumber(customer.phone)} />
                  <IconButton icon="message-square" label={t('job.text', { name: customer.firstName })} onPress={() => textNumber(customer.phone)} />
                </>
                ) : null}
              </>
            }
          />
          <Stepper stage={stage} onStep={onStep} />
        </>
      }
      footer={next.action ? <Button label={next.action.label} icon={next.action.icon} big onPress={next.action.onPress} /> : undefined}>
      <OfflineStatus />
      {state.estimates[job.id]?.signed ? <JobPayments jobId={job.id} /> : null}
      <ListCard>
        <ListRow
          icon="user"
          title={customer.name}
          sub={`${job.address}${job.workOrder ? ` · ${t('job.workOrder', { number: job.workOrder })}` : ''}`}
          onPress={() => router.push(`/job/${job.id}/customer`)}
        />
        {job.privateNote ? (
          <Row gap={10} style={{ alignItems: 'flex-start', borderTopWidth: 1, borderTopColor: p.line, paddingVertical: 10 }}>
            <Icon name="lock" size={18} color={p.muted} />
            <View style={{ flex: 1 }} accessibilityLabel={`${t('common.privateNote')}: ${job.privateNote}`}>
              <T v="label">{job.privateNote}</T>
            </View>
          </Row>
        ) : null}
      </ListCard>
      <JobTeam jobId={job.id} />

      <Card tone={stage === 'paid' ? 'inverse' : 'plain'} style={{ gap: 6 }}>
        <T v="h2" color={stage === 'paid' ? p.onInverse : undefined}>{next.title}</T>
        <T v="body" color={stage === 'paid' ? p.onInverseMuted : p.muted}>{next.body}</T>
        {next.extra}
      </Card>

      {canCapture ? (
        // what gets added on site, in one place: work and receipts only once work has started
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          {canLogWork ? <>
            <Button label={t('flow.workDone')} icon="tool" variant="soft" stacked style={{ backgroundColor: p.card, flexBasis: '30%' }} onPress={() => setWorkOpen(true)} />
            <Button label={t('flow.receipt')} icon="file-text" variant="soft" stacked style={{ backgroundColor: p.card, flexBasis: '30%' }}
              onPress={() => router.push({ pathname: '/receipt/new', params: { job: job.id } })} />
            {/* every job: hourly jobs bill these; flat-price jobs keep them for the owner's records */}
            <Button label={t('job.logHours')} icon="clock" variant="soft" stacked style={{ backgroundColor: p.card, flexBasis: '30%' }} onPress={() => setHoursOpen(true)} />
          </> : null}
          <Button label={t('flow.photo')} icon="camera" variant="soft" stacked style={{ backgroundColor: p.card, flexBasis: '30%' }} onPress={() => setPhotoOpen(true)} />
          <Button label={t('flow.note')} icon="edit-3" variant="soft" stacked style={{ backgroundColor: p.card, flexBasis: '30%' }} onPress={() => setNoteOpen(true)} />
          {/* change orders belong to the Work step only, never the invoice */}
          {stage === 'work' ? (
            <Button label={t('job.changeOrder')} icon="plus" variant="soft" stacked style={{ backgroundColor: p.card, flexBasis: '30%' }}
              onPress={() => pendingChange ? router.push(`/change-order/${pendingChange.id}`) : setChangeOpen(true)} />
          ) : null}
        </Row>
      ) : null}
      {photoAdded ? <Notice text={t('flow.photoAdded')} icon="camera" /> : null}

      <ListCard>
        <ListRow icon="folder" iconTone={pendingChange ? 'flag' : 'soft'} title={t('job.documents')} sub={docsSub}
          onPress={() => router.push(`/job/${job.id}/documents`)} />
        <Hair />
        <ListRow icon="dollar-sign" title={t('job.costs')} sub={costSub} onPress={() => router.push(`/job/${job.id}/costs`)} />
        <Hair />
        <ListRow icon="clipboard" title={t('improvements.tradeTools')} onPress={() => router.push(`/job/${job.id}/trade-tools`)} />
      </ListCard>

      {activity.length === 0 ? <T v="body" muted>{t('job.noTimeline')}</T> : <ActivityDays items={activity.slice(0, 3)} />}
      {activity.length > 3 ? (
        <Button label={t('job.seeAll', { count: activity.length })} icon="list" variant="outline" onPress={() => router.push(`/job/${job.id}/activity`)} />
      ) : null}

      {/* only while nothing on it was sent or signed */}
      {canDeleteJob(state, job) ? (
        <Button label={t('job.delete')} icon="trash-2" variant="outline" style={{ marginTop: 16 }} onPress={() => setDeleteOpen(true)} />
      ) : null}

      <Sheet open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('job.deleteTitle')}>
        <T v="body">{t('job.deleteBody')}</T>
        <Button label={t('job.delete')} icon="trash-2" variant="danger" big onPress={() => {
          setDeleteOpen(false);
          if (router.canGoBack()) router.back();
          else router.replace('/jobs');
          // once this screen has closed, so it never shows a job that's gone
          setTimeout(() => actions.deleteJob(job.id), 400);
        }} />
        <Button label={t('common.cancel')} variant="outline" onPress={() => setDeleteOpen(false)} />
      </Sheet>

      <Sheet open={changeOpen} onClose={() => setChangeOpen(false)} title={t('review.newChange')}>
        <T muted>{ai ? t('ai.changeHelp') : t('review.changeHelp')}</T>
        <Field label={t('review.changeDescription')} value={changeDescription} onChangeText={setChangeDescription}
          multiline maxLength={2000} style={{ minHeight: 100 }} />
        {ai ? (
          <Button label={changeDrafting ? t('ai.writing') : t('ai.draftChange')} icon="zap" variant="outline"
            disabled={changeDrafting || !changeDescription.trim()} onPress={draftWithKiln} />
        ) : null}
        {changeError ? <T v="small" color={p.danger}>{changeError}</T> : null}
        <Field label={t('review.changePrice')} value={changePrice} onChangeText={setChangePrice} keyboardType="numbers-and-punctuation" />
        {changePrice.trim() && changeCents === null ? <T v="small" color={p.danger}>{t('review.changePriceBad')}</T>
          : changeTooLow ? <T v="small" color={p.danger}>{t('review.changeTooLow')}</T> : null}
        {changeDraft && changePriced ? (
          <View style={{ gap: 4 }}>
            {changeDraft.statedCents !== null ? <T v="small" muted>{t('ai.changeStated')}</T> : null}
            {changeDraft.quantities.map((q) => {
              const unitCents = state.priceList.find((i) => i.id === q.itemId)?.unitCents ?? null;
              return <T key={q.itemId} v="small" muted>
                {`${f.qty(q.qtyHundredths)} × ${itemName(q.itemId)} · ${unitCents === null ? t('estimate.needsPrice') : f.money(unitCents)}`}
              </T>;
            })}
            {changePriced.unpriced.length ? (
              <Notice text={t('ai.changeUnpriced', { items: changePriced.unpriced.map(itemName).join(', ') })} icon="alert-triangle" tone="flag" />
            ) : changePriced.cents === null ? <Notice text={t('ai.changeNoPrice')} icon="info" tone="soft" /> : null}
          </View>
        ) : null}
        <Button label={t('review.changeCreate')} disabled={!changeDescription.trim() || changeCents === null || changeTooLow} onPress={() => {
          if (changeCents === null) return;
          const changeId = actions.createChangeOrder(job.id, changeDescription, changeCents);
          if (!changeId) return;
          setChangeOpen(false);
          setChangeDescription('');
          setChangePrice('');
          setChangeDraft(null);
          setTimeout(() => router.push(`/change-order/${changeId}`), 400);
        }} />
      </Sheet>

      <PhotoSourceSheet open={photoOpen} onClose={() => setPhotoOpen(false)} onPicked={(photos) => {
        setPhotoOpen(false);
        if (actions.addPhotos(job.id, photos)) setPhotoAdded(true);
      }} />

      {/* a fresh review for each note */}
      <NoteWorkSheet key={noteWork ?? ''} jobId={job.id} text={noteWork} onClose={() => setNoteWork(null)} />
      <WorkSheet jobId={job.id} open={workOpen} onClose={() => setWorkOpen(false)} onEstimate={!!draft?.signed} />

      <Sheet open={hoursOpen} onClose={() => setHoursOpen(false)} title={t('logHours.title')}>
        {job.pricing === 'flat' ? <T v="small" muted>{t('logHours.flatNote')}</T> : null}
        <Field label={t('logHours.hours')} value={hoursText} onChangeText={setHoursText} keyboardType="decimal-pad" placeholder="2.5" />
        {hoursText && hoursValue === null ? <T v="small" color={p.danger}>{t('logHours.bad')}</T> : null}
        <Field label={t('logHours.note')} value={hoursNote} onChangeText={setHoursNote} placeholder={t('logHours.notePlaceholder')} />
        <Hair />
        <Button
          label={t('common.save')}
          disabled={hoursValue === null}
          onPress={() => {
            if (hoursValue === null) return;
            actions.logHours(job.id, hoursValue, hoursNote.trim());
            setHoursText('');
            setHoursNote('');
            setHoursOpen(false);
          }}
        />
      </Sheet>

      <Sheet open={noteOpen} onClose={() => setNoteOpen(false)} title={t('flow.note')}>
        <Field value={noteText} onChangeText={setNoteText} placeholder={t('capture.notePlaceholder')} multiline autoFocus style={{ minHeight: 120 }} />
        <Button
          label={t('common.save')}
          disabled={!noteText.trim()}
          onPress={() => {
            actions.addCapture(job.id, 'note', noteText.trim());
            // the note may describe work done: KILN offers to add it, charged or just listed
            if (canReadNoteForWork(state.mode, job.id)) setTimeout(() => setNoteWork(noteText.trim()), 350);
            setNoteText('');
            setNoteOpen(false);
          }}
        />
      </Sheet>
    </Screen>
  );
}

/** Waits for the record to load (a link or refresh can arrive first) instead of crashing. */
export default function JobDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useStore();
  return <RecordGate found={() => hasJob(id)}><JobDetail key={`${state.businessId ?? 'example'}:${id}`} /></RecordGate>;
}
