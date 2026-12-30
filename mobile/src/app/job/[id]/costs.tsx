import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { RecordGate } from '@/components/record-gate';
import { Sheet } from '@/components/sheet';
import { Button, Card, Hair, IconButton, LineRow, ListCard, ListRow, Notice, PageHeader, Row, Screen, T } from '@/components/ui';
import { useAuth } from '@/data/auth';
import * as sample from '@/data/sample';
import { hasJob, hoursFor, jobById, jobProfit, partsCost, receiptsOnJob, workItemsFor, workLocked } from '@/data/selectors';
import { useStore } from '@/data/store';
import { useTeam } from '@/features/team/use-team';
import { useLang } from '@/i18n';
import { useFormat } from '@/lib/format';
import { lineTotal } from '@/lib/money';
import { can } from '@/lib/permissions';
import { quantityText } from '@/lib/unit-text';
import { usePalette } from '@/theme/use-palette';

const useNarrow = () => useWindowDimensions().width < 350;

function Stat({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const p = usePalette();
  // very narrow phones: one per line, so an amount is never split
  if (useNarrow()) return <LineRow label={label} value={value} />;
  return (
    <View style={{ flex: 1, gap: 2, paddingHorizontal: 12, borderRightWidth: last ? 0 : 1, borderRightColor: p.line }}>
      <T v="small" muted>{label}</T>
      <T v="money">{value}</T>
    </View>
  );
}

/** How the job is charged, the work and hours logged on it, and the receipts sorted to it. */
function JobCosts() {
  const { t } = useLang();
  const f = useFormat();
  const narrow = useNarrow();
  const { state, actions } = useStore();
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = jobById(id);
  const { role } = useAuth();
  const { data: team } = useTeam();
  const earnings = can(role, 'seeCosts', team?.settings) ? jobProfit(state, job.id) : null;
  const entries = state.timeEntries.filter((x) => x.jobId === job.id);
  const receipts = receiptsOnJob(state, job.id);
  const work = workItemsFor(state, job.id);
  const locked = workLocked(state, job.id);
  // one stray tap on a trash button never removes anything
  const [removing, setRemoving] = useState<{ name: string; run: () => void } | null>(null);
  const ask = (name: string, run: () => void) => setRemoving({ name, run });
  const day = (iso: string) => (iso === sample.TODAY ? t('common.today') : f.date(iso));

  return (
    <Screen header={<PageHeader title={t('job.costs')} sub={job.title} back={() => router.back()} />}>
      <Card style={narrow ? undefined : { flexDirection: 'row', paddingHorizontal: 6 }}>
        <Stat label={t('job.labor')} value={job.pricing === 'hourly' && job.rateCents ? t('job.perHour', { amount: f.money(job.rateCents) }) : t('job.flat')} />
        <Stat label={t('job.hours')} value={f.qty(hoursFor(state, job.id))} />
        <Stat label={t('job.partsCost')} value={f.money(partsCost(state, job.id))} last />
      </Card>
      {earnings && (earnings.revenueCents !== 0 || earnings.materialCostCents !== 0) ? (
        <Card>
          <LineRow label={t('job.afterMaterials')} value={f.money(earnings.earnedCents)} strong />
          <T v="small" muted>{t(earnings.fromInvoice ? 'job.afterMaterialsInvoice' : 'job.afterMaterialsSoFar')}</T>
        </Card>
      ) : null}

      <T v="eyebrow" style={{ marginTop: 8 }}>{t('job.work')}</T>
      {work.length === 0 ? <T v="body" muted>{t('job.noWork')}</T> : (
        <ListCard>
          {work.map((item, i) => (
            <View key={item.id}>
              {i ? <Hair /> : null}
              <ListRow icon="tool" title={item.description}
                sub={`${day(item.date)} · ${quantityText(t, f, item.qtyHundredths, item.unit)} × ${f.money(item.unitCents)}`}
                right={
                  <Row gap={8}>
                    <T v="money">{f.money(lineTotal(item.qtyHundredths, item.unitCents))}</T>
                    {locked ? null : <IconButton icon="trash-2" label={t('job.workRemove', { name: item.description })} onPress={() => ask(item.description, () => actions.removeWorkItem(item.id))} />}
                  </Row>
                } />
            </View>
          ))}
        </ListCard>
      )}
      {locked && work.length + entries.length > 0 ? <Notice text={t('job.workLocked')} icon="lock" tone="soft" /> : null}

      <T v="eyebrow" style={{ marginTop: 8 }}>{t('job.hours')}</T>
      {entries.length === 0 ? <T v="body" muted>{t('job.noHours')}</T> : (
        <ListCard>
          {entries.map((entry, i) => (
            <View key={entry.id}>
              {i ? <Hair /> : null}
              <ListRow icon="clock" title={entry.note || t('job.hours')} sub={day(entry.date)} right={
                <Row gap={8}>
                  <T v="money">{quantityText(t, f, entry.hundredths, 'hour')}</T>
                  {locked ? null : <IconButton icon="trash-2" label={t('job.hoursRemove', { hours: f.qty(entry.hundredths) })}
                    onPress={() => ask(`${quantityText(t, f, entry.hundredths, 'hour')}${entry.note ? ` · ${entry.note}` : ''}`, () => actions.removeHours(entry.id))} />}
                </Row>
              } />
            </View>
          ))}
        </ListCard>
      )}

      <T v="eyebrow" style={{ marginTop: 8 }}>{t('job.receipts')}</T>
      {receipts.length === 0 ? <T v="body" muted>{t('job.noReceipts')}</T> : (
        <ListCard>
          {receipts.map(({ receipt, items, cost }, i) => (
            <View key={receipt.id}>
              {i ? <Hair /> : null}
              <ListRow
                icon="file-text"
                title={t('job.receiptLine', { store: receipt.store, count: items.length })}
                sub={`${day(receipt.date)} · ${items.map((x) => state.fixedNames[x.id] ?? x.name).join(', ')}`}
                right={<T v="money">{f.money(cost)}</T>}
                onPress={() => router.push(`/receipt/${receipt.id}`)}
              />
            </View>
          ))}
        </ListCard>
      )}
      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={t('job.removeTitle')}>
        <T v="body">{t('job.removeSure', { name: removing?.name ?? '' })}</T>
        <Button label={t('job.remove')} icon="trash-2" variant="danger" big onPress={() => { removing?.run(); setRemoving(null); }} />
        <Button label={t('common.cancel')} variant="outline" onPress={() => setRemoving(null)} />
      </Sheet>
    </Screen>
  );
}

/** Waits for the record to load (a link or refresh can arrive first) instead of crashing. */
export default function JobCostsRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RecordGate found={() => hasJob(id)}><JobCosts /></RecordGate>;
}
