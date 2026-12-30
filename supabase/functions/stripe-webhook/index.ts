import { BodyTooLarge, readBody } from '../_shared/request.ts';
import { serviceClient, setting, totalsOf, type LineRow } from '../_shared/invoice.ts';
import { validPaymentProof } from '../_shared/payment-proof.ts';
import { stripe, stripeTestMode, verifyWebhook } from '../_shared/stripe.ts';
import { reconcileAdjustment } from './adjustments.ts';

// POST /functions/v1/stripe-webhook — Stripe telling KILN a payment changed: on its way (bank
// payments take a few business days), went through, or failed. Only notices signed with KILN's
// webhook secret count. Each one is saved once, whatever order they come in; when the paid total
// reaches the invoice total, the invoice is marked paid and the owner sees it in the app.

interface Intent {
  id: string;
  amount: number;
  amount_received:number;
  currency:string;
  metadata?: { invoice_id?: string; business_id?: string; kiln_method?: string; request_id?: string };
}

const STATUS: Record<string, 'processing' | 'succeeded' | 'failed'> = {
  'payment_intent.processing': 'processing',
  'payment_intent.succeeded': 'succeeded',
  'payment_intent.payment_failed': 'failed',
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('no', { status: 405 });
  let payload: string;
  try {
    payload = await readBody(req, 200_000);
  } catch (error) {
    return new Response('invalid body', { status: error instanceof BodyTooLarge ? 413 : 400 });
  }
  if (!(await verifyWebhook(payload, req.headers.get('Stripe-Signature'), setting('STRIPE_WEBHOOK_SECRET')))) {
    return new Response('bad signature', { status: 400 });
  }

  let event: { type?: string; account?: string; created?: number; livemode?: boolean; data?: { object?: Intent } };
  try {
    event = JSON.parse(payload);
  } catch {
    return new Response('bad payload', { status: 400 });
  }
  // Disabling new checkouts must not acknowledge and discard settlement on an existing intent.
  // The recording procedures verify its durable binding, account, amount and payment method.
  if (!/^sk_(test|live)_/.test(setting('STRIPE_SECRET_KEY'))) return new Response('try again', { status: 503 });
  if (event.livemode !== !stripeTestMode()) return new Response('ok');
  const correction = await reconcileAdjustment(event);
  if (correction) return correction;
  let status = STATUS[event.type ?? ''];
  let intent = event.data?.object;
  // anything else (or a payment KILN didn't start) is acknowledged and ignored
  if (!status || !intent?.metadata?.business_id || (!intent.metadata.invoice_id && !intent.metadata.request_id)) return new Response('ok');
  if (!validPaymentProof(intent,status)) return new Response('invalid payment',{status:400});
  const { invoice_id: invoiceId, business_id: businessId, kiln_method: method } = intent.metadata;
  if ((invoiceId && !uuid.test(invoiceId)) || !uuid.test(businessId)) return new Response('ok');

  const db = serviceClient();
  // the payment must have been made on that business's own Stripe account
  if (typeof event.account !== 'string') return new Response('ok');
  const account = await db.from('stripe_accounts').select('account_id').eq('business_id', businessId)
    .eq('test_mode', stripeTestMode()).eq('account_id', event.account).maybeSingle<{ account_id: string }>();
  if (account.error) return new Response('try again', { status: 500 });
  if (!account.data || account.data.account_id !== event.account) return new Response('ok');

  // Notices can come late or out of order, and an old "on its way" would hold a payment that has since failed.
  // So anything but "paid" is checked against what Stripe says now.
  if (status !== 'succeeded') {
    let now: Intent & { status: string };
    try {
      now = await stripe<Intent & { status: string }>(setting('STRIPE_SECRET_KEY'), { method: 'GET', path: `/v1/payment_intents/${encodeURIComponent(intent.id)}`, account: event.account });
    } catch {
      return new Response('try again', { status: 500 });
    }
    status = now.status === 'succeeded' || now.status === 'processing' ? now.status : 'failed';
    if (now.id !== intent.id || now.amount !== intent.amount || !validPaymentProof(now, status)) return new Response('invalid payment', { status: 400 });
    intent = { ...now, metadata: intent.metadata };
  }

  if (intent.metadata!.request_id) {
    if (method !== 'bank' && method !== 'wallet' && method !== 'card') return new Response('ok');
    if (!uuid.test(intent.metadata!.request_id)) return new Response('ok');
    const r = await db.from('job_payment_requests').select('business_id,intent_id,intent_method').eq('id',intent.metadata!.request_id).maybeSingle();
    if (r.error) return new Response('try again',{status:500});
    if (!r.data || r.data.business_id!==businessId || (r.data.intent_id && r.data.intent_id!==intent.id)) return new Response('ok');
    // A webhook may arrive between Stripe creating the intent and our durable bind. Retry it.
    // A released deposit (no method held) had its payment canceled: nothing to save.
    if (!r.data.intent_id) return r.data.intent_method ? new Response('try again',{status:500}) : new Response('ok');
    const saved=await db.rpc('record_job_payment',{p_id:intent.metadata!.request_id,p_intent:intent.id,p_amount:intent.amount,p_method:method,p_status:status});
    return new Response(saved.error?'try again':'ok',{status:saved.error?500:200});
  }
  if (method !== 'bank' && method !== 'wallet' && method !== 'card') return new Response('ok');
  const [invoice, lines] = await Promise.all([
    db.from('invoices').select('tax_rate_bps, tax_labor, tax_materials').eq('id', invoiceId).eq('business_id', businessId)
      .maybeSingle<{ tax_rate_bps: number | null; tax_labor: boolean | null; tax_materials: boolean | null }>(),
    db.from('invoice_lines').select('description, kind, qty_hundredths, unit_cents, unit, position').eq('invoice_id', invoiceId).returns<LineRow[]>(),
  ]);
  if (invoice.error || lines.error) return new Response('try again', { status: 500 });
  // the job (and its invoice) was deleted: the money is still in Stripe, nothing to attach it to
  if (!invoice.data) return new Response('ok');

  const saved = await db.rpc('record_stripe_payment', {
    p_business: businessId, p_invoice: invoiceId, p_intent: intent.id, p_amount_cents: intent.amount,
    p_method: method, p_status: status, p_invoice_total: totalsOf(lines.data, invoice.data).total,
  });
  // a failed save asks Stripe to send it again later
  if (saved.error) {
    console.error('stripe-webhook: save failed', saved.error.code);
    return new Response('try again', { status: 500 });
  }
  return new Response('ok');
});
