import type { SupabaseClient } from '@supabase/supabase-js';

import { OPEN_INTENT } from './job-payments.ts';
import { validPaymentProof } from './payment-proof.ts';
import { stripe } from './stripe.ts';

// An invoice's started online payment, for the customer's pay page and the owner's invoice page.

export interface Reservation {
  collection_method: 'wallet' | 'bank' | 'card'; collection_cents: number;
  intent_id: string | null; attempt_key: string | null; created_at: string;
}

/** An unbound checkout this old was dropped before Stripe was asked: it's safe to let go. */
const UNBOUND_STALE_MS = 10 * 60 * 1000;

/** Past Stripe's window for safely repeating the request that makes a payment. */
export const attemptExpired = (r: { intent_id: string | null; created_at: string }) =>
  !r.intent_id && Date.now() - Date.parse(r.created_at) > 23 * 60 * 60 * 1000;

/**
 * Whether a started checkout can give way to another way of paying: nothing was charged (a
 * declined card, a closed bank window) and Stripe can still cancel it.
 */
export async function checkoutOpen(key: string, account: string, invoiceId: string, r: Reservation): Promise<boolean> {
  if (!r.intent_id) return Date.now() - Date.parse(r.created_at) > UNBOUND_STALE_MS;
  const intent = await stripe<{ status: string; metadata?: Record<string, string> }>(key, {
    method: 'GET', path: `/v1/payment_intents/${r.intent_id}`, account,
  });
  return intent.metadata?.invoice_id === invoiceId && (OPEN_INTENT.has(intent.status) || intent.status === 'canceled');
}

/**
 * Lets go of a checkout the customer started but didn't finish, so they can pay another way or
 * another amount. Stripe cancels it first, so it can never be charged afterwards. One that went
 * through or is on its way is recorded instead. True when the invoice is free again.
 */
export async function releaseCheckout(db: SupabaseClient, key: string, account: string, invoice: { id: string; business_id: string }, r: Reservation, total: number) {
  if (!r.intent_id) {
    const released = await db.rpc('release_unbound_invoice_checkout', { p_invoice: invoice.id, p_attempt: r.attempt_key });
    if (released.error) throw new Error('checkout release failed');
    return released.data === true;
  }
  const path = `/v1/payment_intents/${r.intent_id}`;
  type Intent = { id: string; status: string; amount: number; amount_received: number; currency: string; metadata?: Record<string, string> };
  const intent = await stripe<Intent>(key, { method: 'GET', path, account });
  if (intent.metadata?.invoice_id !== invoice.id || intent.metadata.business_id !== invoice.business_id) return false;
  if (intent.status === 'succeeded' || intent.status === 'processing') {
    const method = intent.metadata.kiln_method;
    if (validPaymentProof(intent, intent.status) && (method === 'wallet' || method === 'bank' || method === 'card')) {
      const saved = await db.rpc('record_stripe_payment', { p_business: invoice.business_id, p_invoice: invoice.id, p_intent: intent.id,
        p_amount_cents: intent.amount, p_method: method, p_status: intent.status, p_invoice_total: total });
      if (saved.error) throw new Error('save failed');
    }
    return false;
  }
  if (intent.status !== 'canceled') {
    if (!OPEN_INTENT.has(intent.status)) return false;
    const canceled = await stripe<Intent>(key, { method: 'POST', path: `${path}/cancel`, account });
    if (canceled.status !== 'canceled') return false;
  }
  const released = await db.rpc('release_canceled_invoice_payment', { p_invoice: invoice.id, p_intent: r.intent_id });
  if (released.error) throw new Error('checkout release failed');
  return true;
}
