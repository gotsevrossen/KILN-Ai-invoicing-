// Amounts people type. A phone's keyboard may give a comma or a point for the decimals, and people
// also type thousands: "45,50" is 45.50, "1,250" is 1250, "1.250,50" and "1,250.50" are both 1250.50.

/** Hundredths (cents, or hundredths of a unit), or null when it isn't clearly a number. */
export function parseHundredths(text: string, options: { negative?: boolean; maxDigits?: number } = {}): number | null {
  let s = text.replace(/[$\s]/g, '');
  const negative = s.startsWith('-');
  if (negative) {
    if (!options.negative) return null;
    s = s.slice(1);
  }
  const plain = !/\d/.test(s) ? null : /^(\d*)(?:[.,](\d{1,2}))?$/.exec(s);
  const grouped = plain ? null : /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(s) ?? /^(\d{1,3}(?:\.\d{3})+),(\d{1,2})$/.exec(s);
  const match = plain ?? grouped;
  if (!match) return null;
  const whole = match[1].replace(/[.,]/g, '');
  if (whole.length > (options.maxDigits ?? 6)) return null;
  const value = Number(whole) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return negative && value ? -value : value;
}

/** "$45", "45.50" or "45,50" -> cents (zero is allowed), or null. */
export const parseDollars = (text: string): number | null => parseHundredths(text);

/** Like parseDollars, but nothing or zero is null: an hourly rate, a payment. */
export const parsePositive = (text: string): number | null => parseHundredths(text) || null;
