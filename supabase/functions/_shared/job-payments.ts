import type { SupabaseClient } from '@supabase/supabase-js';
import { hashToken, Refused, setting, tokenShape } from './invoice.ts';
import { BANK_OPTIONS, invoiceOnlineOptions, isWalletKind, merchantCapabilities, stripe, stripeAccountColumns, stripeCheckoutEnabled, stripeTestMode,
  walletAvailable, type StripeAccount } from './stripe.ts';
import { validPaymentProof } from './payment-proof.ts';

interface RequestRow { id:string; business_id:string; job_id:string; kind:string; label:string; amount_cents:number; expires_at:string; intent_id:string|null; intent_method:'wallet'|'bank'|'card'|null; reserved_at:string|null }
export async function requestByToken(db:SupabaseClient, token:unknown) {
 if (!tokenShape(token)) return null;
 const res=await db.from('job_payment_requests').select('*').eq('token_hash',await hashToken(token)).maybeSingle<RequestRow>();
 if(res.error) throw new Error('load failed');
 if(!res.data || Date.parse(res.data.expires_at)<Date.now()) return null;
 return res.data;
}
async function context(db:SupabaseClient,r:RequestRow) {
 const [job,account,payment,business]=await Promise.all([
 db.from('jobs').select('title,address,customer_id').eq('id',r.job_id).eq('business_id',r.business_id).single(),
 db.from('stripe_accounts').select(stripeAccountColumns)
   .eq('business_id',r.business_id).eq('test_mode',stripeTestMode()).maybeSingle<StripeAccount>(),
 db.from('payments').select('amount_cents,status,method').eq('request_id',r.id).maybeSingle(),
 db.from('businesses').select('name,phone,alternative_methods').eq('id',r.business_id).single<{name:string;phone:string;alternative_methods:Record<string,string>|null}>(),
 ]);
 if(job.error||account.error||payment.error||business.error) throw new Error('load failed');
 const customer=await db.from('customers').select('name,lang').eq('id',job.data.customer_id).single();
 if(customer.error) throw new Error('load failed');
 const {alternative_methods:alternativeMethods,...publicBusiness}=business.data;
 return {job:job.data,account:account.data,payment:payment.data,business:publicBusiness,alternativeMethods:alternativeMethods??{},customer:customer.data};
}
type Intent = { id: string; status: string; amount: number; amount_received: number; currency: string; client_secret?: string; metadata?: Record<string, string> };
/** Stripe statuses where nothing was charged and the payment can still be canceled. */
export const OPEN_INTENT = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

/**
 * Lets go of a deposit payment the customer started but never finished (declined card, closed
 * bank window), so it stops holding the deposit. Stripe cancels it first, so it can never be
 * charged afterwards. One that went through or is on its way is recorded instead and kept.
 * True when the deposit is free again.
 */
export async function releaseDeposit(db: SupabaseClient, key: string, account: string,
  r: { id: string; business_id: string; intent_id: string | null }): Promise<boolean> {
  if (r.intent_id) {
    const path = `/v1/payment_intents/${r.intent_id}`;
    const intent = await stripe<Intent>(key, { method: 'GET', path, account });
    if (intent.metadata?.request_id !== r.id || intent.metadata.business_id !== r.business_id) return false;
    if (intent.status === 'succeeded' || intent.status === 'processing') {
      if (validPaymentProof(intent, intent.status)) {
        const saved = await db.rpc('record_job_payment', { p_id: r.id, p_intent: intent.id, p_amount: intent.amount, p_method: intent.metadata.kiln_method, p_status: intent.status });
        if (saved.error) throw new Error('save failed');
      }
      return false;
    }
    if (intent.status !== 'canceled') {
      if (!OPEN_INTENT.has(intent.status)) return false;
      const canceled = await stripe<Intent>(key, { method: 'POST', path: `${path}/cancel`, account });
      if (canceled.status !== 'canceled') return false;
    }
  }
  const released = await db.rpc('release_job_payment', { p_id: r.id, p_intent: r.intent_id });
  if (released.error) throw new Error('release failed');
  return released.data === true;
}

/**
 * Once the final invoice is sent, a deposit can't be paid any more: any deposit payment left
 * unfinished is canceled and released, so it doesn't count as money on the way.
 */
export async function settleOpenDeposits(db: SupabaseClient, key: string, account: string, jobId: string) {
  const open = await db.from('job_payment_requests').select('id,business_id,intent_id').eq('job_id', jobId).not('intent_method', 'is', null)
    .returns<{ id: string; business_id: string; intent_id: string | null }[]>();
  if (open.error) throw new Error('load failed');
  for (const r of open.data) {
    const paid = await db.from('payments').select('status').eq('request_id', r.id).in('status', ['succeeded', 'processing']).maybeSingle();
    if (paid.error) throw new Error('load failed');
    if (!paid.data) await releaseDeposit(db, key, account, r);
  }
}

export async function jobRequestAction(db:SupabaseClient,r:RequestRow,body:{action?:unknown;method?:unknown;intent?:unknown;wallet?:unknown},again=false):Promise<Record<string,unknown>> {
 const c=await context(db,r);
 const online=invoiceOnlineOptions(c.account);
 if(body.action==='view') return {business:c.business,customer:c.customer,request:{label:r.label,kind:r.kind,amountCents:r.amount_cents,job:c.job.title,address:c.job.address},paid:c.payment?.status==='succeeded',pending:c.payment?.status==='processing',expiresAt:r.expires_at,
 alternativeMethods:c.alternativeMethods,
 pay:online&&(online.wallet||online.bank||online.card)&&c.payment?.status!=='succeeded'&&c.payment?.status!=='processing'?online:null};
 const key=setting('STRIPE_SECRET_KEY'); if(!stripeCheckoutEnabled()) throw new Refused(503,'not_set_up');
 if(!c.account) throw new Refused(409,'not_ready');
 if(body.action==='start') {
 const method=body.method;
 if(method!=='wallet'&&method!=='bank'&&method!=='card') throw new Refused(400,'bad_request');
 if(body.wallet!==undefined&&(method!=='wallet'||!isWalletKind(body.wallet))) throw new Refused(400,'bad_request');
 // Stripe takes nothing under 50 cents
 if(!online?.[method]||r.amount_cents<50) throw new Refused(409,'not_ready');
 const caps=await merchantCapabilities(key,c.account.account_id);
 if(!(method==='bank'?caps.bank:caps.card)||(!stripeTestMode()&&!caps.payouts)) throw new Refused(409,'not_ready');
 if(method==='wallet'&&!(await walletAvailable(key,c.account.account_id,isWalletKind(body.wallet)?body.wallet:undefined))) {
  throw new Refused(409,'not_ready');
 }
 // a payment started with another method (a declined card, say) is canceled first, so they can switch
 const held=await db.from('job_payment_requests').select('intent_id,intent_method,reserved_at').eq('id',r.id).single<{intent_id:string|null;intent_method:string|null;reserved_at:string|null}>();
 if(held.error) throw new Error('load failed');
 // (a try that never reached Stripe expires after a day, and is let go too)
 const expired=!held.data.intent_id&&!!held.data.reserved_at&&Date.now()-Date.parse(held.data.reserved_at)>23*60*60*1000;
 if(held.data.intent_method&&(held.data.intent_method!==method||expired)&&!(await releaseDeposit(db,key,c.account.account_id,{id:r.id,business_id:r.business_id,intent_id:held.data.intent_id}))) {
  throw new Refused(409,'nothing_due');
 }
 const reserved=await db.rpc('reserve_job_payment',{p_id:r.id,p_method:method});
 if(reserved.error) throw new Refused(409,'nothing_due');
 const current=await db.from('job_payment_requests').select('intent_id,reserved_at').eq('id',r.id).single<{intent_id:string|null;reserved_at:string}>();
 if(current.error) throw new Error('load failed');
 if(current.data.intent_id) {
  const existing=await stripe<{id:string;status:string;client_secret:string;amount:number;currency:string;metadata:Record<string,string>}>(key,{method:'GET',path:`/v1/payment_intents/${current.data.intent_id}`,account:c.account.account_id});
  if(existing.metadata?.kiln_method!==method||existing.metadata?.request_id!==r.id||existing.metadata.business_id!==r.business_id||existing.amount!==r.amount_cents||existing.currency!=='usd') throw new Refused(409,'not_ready');
  // Stripe already ended this one: let it go and start over with a new payment
  if(existing.status==='canceled') {
   if(!again&&await releaseDeposit(db,key,c.account.account_id,{id:r.id,business_id:r.business_id,intent_id:existing.id})) return jobRequestAction(db,r,body,true);
   throw new Refused(409,'nothing_due');
  }
  return {clientSecret:existing.client_secret,amount:r.amount_cents};
 }
 // A crash before persisting the intent may be retried within Stripe's idempotency window only.
 if(Date.now()-Date.parse(current.data.reserved_at)>23*60*60*1000) throw new Refused(409,'not_ready');
 const intent=await stripe<{id:string;client_secret:string}>(key,{method:'POST',path:'/v1/payment_intents',account:c.account.account_id,
 // a new key for each try: a released deposit gets a fresh Stripe payment
 idempotencyKey:`kiln-request-${r.id}-${Date.parse(current.data.reserved_at)}`,
 body:{amount:r.amount_cents,currency:'usd',allowed_payment_method_types:[method==='bank'?'us_bank_account':'card'],description:r.label,metadata:{request_id:r.id,business_id:r.business_id,kiln_method:method},
  ...(method==='bank'?{payment_method_options:BANK_OPTIONS}:{})}});
 // only binds to the try it was made for: one released meanwhile is never charged
 const saved=await db.from('job_payment_requests').update({intent_id:intent.id}).eq('id',r.id).eq('reserved_at',current.data.reserved_at).is('intent_id',null).select('id').maybeSingle();
 if(saved.error||!saved.data) throw new Error('save failed');
 return {clientSecret:intent.client_secret,amount:r.amount_cents};
 }
 if(body.action==='check') {
 if(typeof body.intent!=='string'||!/^pi_[A-Za-z0-9]{8,64}$/.test(body.intent)||body.intent!==r.intent_id) throw new Refused(404,'not_found');
 const intent=await stripe<{id:string;status:string;amount:number;amount_received:number;currency:string;metadata:Record<string,string>}>(key,{method:'GET',path:`/v1/payment_intents/${body.intent}`,account:c.account.account_id});
 if(intent.metadata?.request_id!==r.id||intent.metadata.business_id!==r.business_id||intent.currency!=='usd'||intent.amount!==r.amount_cents) throw new Refused(404,'not_found');
 const status=intent.status==='succeeded'?'succeeded':intent.status==='processing'?'processing':null;
 if(status && !validPaymentProof(intent,status)) throw new Refused(409,'not_ready');
 if(status) {const result=await db.rpc('record_job_payment',{p_id:r.id,p_intent:intent.id,p_amount:intent.amount,p_method:intent.metadata.kiln_method,p_status:status});if(result.error) throw new Error('save failed');}
 return {status:status??'not_paid'};
 }
 throw new Refused(400,'bad_request');
}
