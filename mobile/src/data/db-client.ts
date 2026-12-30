import { supabase } from '@/lib/supabase';

/** The server connection. Only the data files use it; screens go through the store. */
export function db() {
  if (!supabase) throw new Error('No server is set up');
  return supabase;
}

const PAGE = 1000;

/** Every row of a list. The server answers with at most 1,000 rows at a time, so the query must have a fixed order. */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<{ data: T[]; error: null }> {
  const rows: T[] = [];
  for (;;) {
    const next = ok(await page(rows.length, rows.length + PAGE - 1)) ?? [];
    rows.push(...next);
    if (next.length < PAGE) return { data: rows, error: null };
  }
}

/** The result's data, or the server's error as a thrown Error (shown to the owner by the store). */
/** A single row the query must find (e.g. the estimate being sent). */
export function one<T>(res: { data: T | null; error: { message: string } | null }): T {
  const row = ok(res);
  if (!row) throw new Error('The record was not found on the server');
  return row;
}

export function ok<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw Object.assign(new Error(res.error.message), res.error);
  return res.data;
}
