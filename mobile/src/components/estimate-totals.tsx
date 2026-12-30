import type { ReactNode } from 'react';

import type { TFn } from '@/i18n';
import type { formatters } from '@/lib/format';
import { documentTotals, lineTotal, type LineKind, type TaxRule } from '@/lib/money';
import { lineSub } from '@/lib/unit-text';
import { usePalette } from '@/theme/use-palette';

import { Card, Hair, LineRow } from './ui';

/** An estimate's lines and totals. The customer's link and the owner's preview both draw them from here. */
export function EstimateTotals({ lines, tax, tc, fc, after }: {
  lines: { description: string; kind: LineKind; unit?: string | null; qtyHundredths: number; unitCents: number }[];
  tax: TaxRule; tc: TFn; fc: ReturnType<typeof formatters>; after?: ReactNode;
}) {
  const p = usePalette();
  const totals = documentTotals(lines, tax);
  return (
    <Card style={{ gap: 6 }}>
      {lines.map((l, i) => (
        <LineRow key={i} label={l.description} sub={lineSub(tc, fc, l)} value={fc.money(lineTotal(l.qtyHundredths, l.unitCents))} />
      ))}
      <Hair style={{ marginVertical: 6, backgroundColor: p.ink, height: 2 }} />
      {totals.tax !== 0 ? <>
        <LineRow label={tc('invoice.subtotal')} value={fc.money(totals.subtotal)} />
        <LineRow label={tc('customer.taxAll', { pct: fc.pct(tax.rateBps) })} value={fc.money(totals.tax)} />
      </> : null}
      <LineRow label={tc('customer.total')} value={fc.money(totals.total)} strong />
      {after}
    </Card>
  );
}
