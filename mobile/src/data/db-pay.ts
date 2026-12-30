import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import { errorDetails } from '@/lib/user-errors';
import type { AlternativeMethod } from '@/lib/invoice-payment';

import { allRows, db, ok } from './db-client';

// Getting paid online. The phone never talks to Stripe: KILN's server functions do
// (supabase/functions/payments for the owner, pay for the customer's page), and Stripe's
// notices land in the database. The app reads the results like any other saved data.

export type PayErrorCode = 'not_set_up' | 'not_sent' | 'owner_only' | 'stripe_failed' | 'signed_out' | 'not_found' | 'nothing_due' | 'not_ready' | 'offline' | 'failed' | 'email_not_set_up' | 'email_changed' | 'email_wait' | 'alternative_methods_required';

export class PayFailed extends Error {
  constructor(readonly code: PayErrorCode) {
    super(code);
  }
}

const CODES: PayErrorCode[] = ['not_set_up', 'not_sent', 'owner_only', 'stripe_failed', 'signed_out', 'not_found', 'nothing_due', 'not_ready', 'email_not_set_up', 'email_changed', 'email_wait', 'alternative_methods_required'];

export async function callFunction(name: 'payments' | 'pay', body: Record<string, unknown>): Promise<unknown> {
  if (!supabase) throw new PayFailed('not_set_up');
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data;
  if (error instanceof FunctionsHttpError) {
    const res = await (error.context as Response).json().catch(() => null) as { error?: string } | null;
    const code = CODES.find((c) => c === res?.error);
    throw new PayFailed(code ?? 'failed');
  }
  throw new PayFailed('offline');
}

/** A private link that opens this one sent invoice for the customer. */
export async function invoiceLink(invoiceId: string): Promise<string> {
  const res = await callFunction('payments', { action: 'link', invoiceId }) as { url?: unknown };
  if (typeof res?.url !== 'string' || !/^https?:\/\//.test(res.url)) throw new PayFailed('failed');
  return res.url;
}

/** Stripe's own page where the owner sets up (or finishes setting up) their Stripe account. */
export async function stripeSetupUrl(): Promise<string> {
  const res = await callFunction('payments', { action: 'connect' }) as { url?: unknown };
  if (typeof res?.url !== 'string' || !res.url.startsWith('https://')) throw new PayFailed('failed');
  return res.url;
}

export interface OnlinePay {
  configured?: boolean;
  cardReady?: boolean;
  testMode?: boolean;
  applePayReady?: boolean;
  googlePayReady?: boolean;
  payoutsReady?: boolean;
  checkoutEnabled?: boolean;
  walletCheckFailed?: boolean;
  walletDomain?: string;
  walletDomainEnabled?: boolean;
  connected: boolean;
  /** Apple Pay and Google Pay. */
  walletReady: boolean;
  bankReady: boolean;
}

/** Asks Stripe (through the server) what the owner's account can take now. */
export async function checkStripe(recheck: boolean): Promise<OnlinePay> {
  const res = await callFunction('payments', { action: 'status', recheck }) as Partial<OnlinePay> | null;
  return { ...res, connected: !!res?.connected, walletReady: !!res?.walletReady, bankReady: !!res?.bankReady };
}

export type InvoiceEmailStatus = 'sending' | 'accepted' | 'delivered' | 'delayed' | 'failed' | 'unknown';
export type InvoiceEmailResult = { status: InvoiceEmailStatus | null; stale?: boolean };

export function sendInvoiceEmail(invoiceId: string, attemptId: string, recipient: string, reminder = false): Promise<InvoiceEmailResult> {
  return callFunction('payments', { action: 'invoiceEmail', invoiceId, attemptId, recipient, reminder }) as Promise<InvoiceEmailResult>;
}

export function invoiceEmailStatus(invoiceId: string): Promise<InvoiceEmailResult> {
  return callFunction('payments', { action: 'invoiceEmailStatus', invoiceId }) as Promise<InvoiceEmailResult>;
}

export type PaymentMethod = 'wallet' | 'bank' | 'card' | 'cash' | 'check' | 'other';

export interface PaymentRecord {
  id: string;
  invoiceId: string | null;
  jobId?: string;
  requestId?: string;
  amountCents: number;
  method: PaymentMethod;
  alternativeMethod?: AlternativeMethod;
  adjustment?: 'refund' | 'dispute';
  disputeOpen?: boolean;
  status: 'processing' | 'succeeded' | 'failed';
  paidAt: string;
}

export interface PayState {
  payments: PaymentRecord[];
  /** When the customer first opened each invoice's link. */
  opened: Record<string, string>;
  paidInvoices: string[];
  online: OnlinePay;
}

interface PaymentRow {
  id: string; invoice_id: string | null; job_id: string | null; request_id: string | null;
  amount_cents: number; method: PaymentMethod; status: PaymentRecord['status']; paid_at: string;
  alternative_method: AlternativeMethod | null;
  stripe_adjustment_kind?: PaymentRecord['adjustment']; stripe_dispute_open?: boolean;
}

async function readPayments() {
  const columns = 'id, invoice_id, job_id, request_id, amount_cents, method, alternative_method, status, paid_at';
  const read = (list: string) => allRows<PaymentRow>((from, to) => db().from('payments').select(list).order('paid_at').order('id').range(from, to).returns<PaymentRow[]>());
  try {
    return await read(`${columns}, stripe_adjustment_kind, stripe_dispute_open`);
  } catch (e) {
    // An Expo preview can reload before its hosted database migration is applied.
    const { code, message } = errorDetails(e);
    if (code === '42703' && /stripe_adjustment_kind|stripe_dispute_open/.test(message)) return read(columns);
    throw e;
  }
}

/** Payments, opened links, and paid invoices as saved on the server (row rules limit it to this business). */
export async function loadPayState(): Promise<PayState> {
  const [payments, links, invoices, account] = await Promise.all([
    readPayments(),
    allRows<{ document_id: string; opened_at: string }>((from, to) => db().from('share_links').select('document_id, opened_at').eq('document_type', 'invoice').not('opened_at', 'is', null)
      .order('id').range(from, to).returns<{ document_id: string; opened_at: string }[]>()),
    allRows<{ id: string }>((from, to) => db().from('invoices').select('id').not('paid_at', 'is', null).order('id').range(from, to).returns<{ id: string }[]>()),
    db().from('stripe_accounts').select('wallet_ready, bank_ready, card_ready, test_mode')
      .not('test_mode', 'is', null).order('updated_at', { ascending: false }).limit(1)
      .maybeSingle<{ wallet_ready: boolean; bank_ready: boolean; card_ready: boolean; test_mode: boolean }>(),
  ]);
  const opened: Record<string, string> = {};
  for (const l of ok(links) ?? []) if (!opened[l.document_id] || l.opened_at < opened[l.document_id]) opened[l.document_id] = l.opened_at;
  const acct = ok(account);
  return {
    payments: (ok(payments) ?? []).map((p) => ({ id: p.id, invoiceId: p.invoice_id, jobId: p.job_id ?? undefined, requestId: p.request_id ?? undefined, amountCents: p.amount_cents, method: p.method, alternativeMethod: p.alternative_method ?? undefined, adjustment: p.stripe_adjustment_kind ?? undefined, disputeOpen: p.stripe_dispute_open, status: p.status, paidAt: p.paid_at })),
    opened,
    paidInvoices: (ok(invoices) ?? []).map((i) => i.id),
    online: { connected: !!acct, walletReady: !!acct?.wallet_ready, bankReady: !!acct?.bank_ready, cardReady: !!acct?.card_ready, testMode: acct?.test_mode ?? undefined },
  };
}
