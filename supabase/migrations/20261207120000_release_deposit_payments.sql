-- A deposit payment the customer started but never finished (declined card, closed bank window)
-- used to hold the deposit forever: it stayed locked to that method and, once the final invoice
-- was sent, counted as money on the way, so the invoice page had no pay buttons. The server
-- functions now cancel the Stripe payment first (so it can never be charged) and then release
-- the deposit here, which frees it for another try or another way to pay.

-- A bound Stripe payment still can't be swapped for another; the only change allowed is a full
-- release (payment, method and time cleared together), which release_job_payment makes after
-- Stripe has canceled the payment.
create function public.keep_bound_job_payment_intent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.intent_id is not null and new.intent_id is distinct from old.intent_id
    and not (new.intent_id is null and new.intent_method is null and new.reserved_at is null) then
    raise exception 'Payment intent already bound';
  end if;
  return new;
end $$;
drop trigger keep_job_payment_intent on public.job_payment_requests;
create trigger keep_job_payment_intent
  before update of intent_id on public.job_payment_requests
  for each row execute function public.keep_bound_job_payment_intent();

create function public.release_job_payment(p_id uuid, p_intent text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.job_payment_requests;
begin
  select * into r from public.job_payment_requests where id = p_id;
  if not found then return false; end if;
  perform 1 from public.jobs where id = r.job_id for update;
  select * into r from public.job_payment_requests where id = p_id;
  if r.intent_method is null then return true; end if;
  -- only the payment the caller canceled at Stripe can be released
  if r.intent_id is distinct from p_intent then return false; end if;
  if exists(select 1 from public.payments where request_id = p_id and status in ('succeeded', 'processing')) then
    raise exception 'Payment already started';
  end if;
  update public.job_payment_requests set intent_id = null, intent_method = null, reserved_at = null where id = p_id;
  insert into public.audit_log(business_id, actor, action, entity, entity_id) values (r.business_id, null, 'payment.released', 'job', r.job_id);
  return true;
end $$;
revoke all on function public.release_job_payment(uuid, text) from public, anon, authenticated;
grant execute on function public.release_job_payment(uuid, text) to service_role;

-- A deposit keeps one payment row. After a release, the next try's Stripe payment replaces a failed
-- row's payment and method, so refunds and disputes find it by the payment that went through.
create or replace function public.record_job_payment(p_id uuid,p_intent text,p_amount integer,p_method text,p_status text) returns void
language plpgsql security definer set search_path='' as $$
declare r record;
begin
 select * into r from public.job_payment_requests where id=p_id;
 if not found then raise exception 'Missing request'; end if;
 perform 1 from public.jobs where id=r.job_id for update;
 select * into r from public.job_payment_requests where id=p_id;
 if p_amount is distinct from r.amount_cents or p_method is distinct from r.intent_method or p_intent is distinct from r.intent_id or r.intent_id is null
 or p_status not in ('processing','succeeded','failed') then raise exception 'Payment does not match'; end if;
 insert into public.payments(business_id,job_id,request_id,amount_cents,method,stripe_payment_intent,status)
 values(r.business_id,r.job_id,r.id,p_amount,p_method,p_intent,p_status)
 on conflict(request_id) where request_id is not null do update set
   status = case when public.payments.status='succeeded' then 'succeeded' else excluded.status end,
   method = case when public.payments.status='succeeded' then public.payments.method else excluded.method end,
   paid_at = case when public.payments.status<>'succeeded' and public.payments.stripe_payment_intent is distinct from excluded.stripe_payment_intent
     then now() else public.payments.paid_at end,
   stripe_payment_intent = case when public.payments.status='succeeded' then public.payments.stripe_payment_intent else excluded.stripe_payment_intent end;
 insert into public.audit_log(business_id,actor,action,entity,entity_id) values(r.business_id,null,'payment.'||p_status,'job',r.job_id);
end $$;
