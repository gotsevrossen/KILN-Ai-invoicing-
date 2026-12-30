import type { Unit } from '@/data/types';
import type { TFn } from '@/i18n';

import type { formatters } from './format';

/** "boards", or "board" after a price ("$24.00 / board") and for exactly one. Nothing for a flat price. */
export function unitText(t: TFn, unit: string | null | undefined, one = false): string {
  if (!unit || unit === 'flat') return '';
  if (one && (unit === 'board' || unit === 'linear_ft')) return t(`estimate.unitOne.${unit}`);
  return t(`estimate.units.${unit as Exclude<Unit, 'flat'>}`);
}

/** "32 linear ft": a quantity with its unit. */
export const quantityText = (t: TFn, f: ReturnType<typeof formatters>, qtyHundredths: number, unit: string | null | undefined) =>
  `${f.qty(qtyHundredths)} ${unitText(t, unit, qtyHundredths === 100)}`.trim();

/** Under a line on an estimate or invoice: "32 linear ft × $18.00". Nothing for a flat price or a single thing. */
export const lineSub = (t: TFn, f: ReturnType<typeof formatters>, line: { unit?: string | null; qtyHundredths: number; unitCents: number }) =>
  line.unit === 'flat' || (line.qtyHundredths === 100 && (!line.unit || line.unit === 'each')) ? undefined
    : `${quantityText(t, f, line.qtyHundredths, line.unit)} × ${f.money(line.unitCents)}`;
