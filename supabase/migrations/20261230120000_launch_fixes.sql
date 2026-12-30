-- Fixes found in the pre-launch review (Dec 30): numbers that repeat, crew saves that jam, hours on the
-- wrong day, shared receipts after cleanup, prepaid invoices, Stripe bank refunds, declined estimates,
-- email limits, and a silent cleanup job.

-- ---------------------------------------------------------------- document numbers never repeat
-- The phone proposes a number, but it can't see documents that were removed or made on another phone.
-- The server keeps the highest number each business has used and never goes back.

create table public.document_counters (
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind text not null check (kind in ('invoice', 'estimate')),
  last_number integer not null,
  primary key (business_id, kind)
);
alter table public.document_counters enable row level security;
revoke all on public.document_counters from public, anon, authenticated;
comment on table public.document_counters is 'Highest invoice and estimate number each business has used. Server only: no policies on purpose.';

insert into public.document_counters (business_id, kind, last_number)
  select business_id, kind, max(n) from (
    select business_id, 'invoice' as kind, number::integer as n from public.invoices where number ~ '^[0-9]{1,9}$'
    union all select business_id, 'estimate', substring(number from 3)::integer from public.estimates where number ~ '^E-[0-9]{1,9}$'
    union all select business_id, document_type, regexp_replace(number, '^E-', '')::integer from public.saved_documents
      where document_type in ('invoice', 'estimate') and number ~ '^(E-)?[0-9]{1,9}$'
  ) used group by business_id, kind;

create function public.assign_document_number() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text := tg_argv[0]; prefix text := case when tg_argv[0] = 'estimate' then 'E-' else '' end;
  existing text; wanted integer; used integer;
begin
  -- a retry, or a draft saved again (upsert): it keeps the number it has
  if k = 'estimate' then select number into existing from public.estimates where id = new.id or job_id = new.job_id limit 1;
  else select number into existing from public.invoices where id = new.id or job_id = new.job_id limit 1; end if;
  if existing is not null then new.number := existing; return new; end if;
  if new.number ~ ('^' || prefix || '[0-9]{1,9}$') then wanted := substring(new.number from length(prefix) + 1)::integer; end if;
  -- KILN numbers from 1001. Anything else someone typed is kept while it's free.
  if new.number is not null and coalesce(wanted, 0) <= 1000 and not exists (
    select 1 from public.invoices where k = 'invoice' and business_id = new.business_id and number = new.number
    union all select 1 from public.estimates where k = 'estimate' and business_id = new.business_id and number = new.number) then
    return new;
  end if;
  insert into public.document_counters (business_id, kind, last_number) values (new.business_id, k, 1000)
    on conflict (business_id, kind) do nothing;
  select last_number into used from public.document_counters where business_id = new.business_id and kind = k for update;
  if wanted is null or wanted <= used then wanted := used + 1; end if;
  update public.document_counters set last_number = wanted where business_id = new.business_id and kind = k;
  new.number := prefix || wanted;
  return new;
end $$;
revoke all on function public.assign_document_number() from public, anon, authenticated;
create trigger assign_document_number before insert on public.invoices for each row execute function public.assign_document_number('invoice');
create trigger assign_document_number before insert on public.estimates for each row execute function public.assign_document_number('estimate');

-- Two people writing a change order for one job at the same time: the second gets the next number.
create function public.assign_change_order_number() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.change_orders where id = new.id) then return new; end if;
  perform 1 from public.jobs where id = new.job_id for update;
  if exists (select 1 from public.change_orders where job_id = new.job_id and number = new.number) then
    select max(number) + 1 into new.number from public.change_orders where job_id = new.job_id;
  end if;
  return new;
end $$;
revoke all on function public.assign_change_order_number() from public, anon, authenticated;
create trigger assign_change_order_number before insert on public.change_orders for each row execute function public.assign_change_order_number();

-- ---------------------------------------------------------------- hours can be fixed until the invoice is sent
create trigger time_entries_invoiced before update or delete on public.time_entries
  for each row execute function public.block_invoiced_work();

-- ---------------------------------------------------------------- crew saves
-- Something already saved answers "saved", even if the job closed before the phone heard back.
CREATE OR REPLACE FUNCTION public.team_add_note(p_id uuid, p_job uuid, p_body text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bid uuid; begin
 if exists(select 1 from public.notes where id=p_id and worker_user_id=(select auth.uid()) and job_id=p_job and body=btrim(p_body)) then return p_id; end if;
 if not public.team_job_is_open(p_job) then raise exception using errcode='42501',message='job unavailable'; end if;
 if p_body is null or length(btrim(p_body)) not between 1 and 4000 then raise exception using errcode='23514',message='invalid note'; end if;
 select business_id into bid from public.jobs where id=p_job;
 insert into public.notes(id,business_id,job_id,body,worker_user_id) values(p_id,bid,p_job,btrim(p_body),(select auth.uid()));
 return p_id;
end $function$;
CREATE OR REPLACE FUNCTION public.team_add_work(p_id uuid, p_job uuid, p_item uuid, p_qty integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bid uuid; item record; qty integer; begin
  if exists(select 1 from public.work_items where id = p_id and job_id = p_job and created_by = (select auth.uid())) then return p_id; end if;
  if not public.team_job_is_open(p_job) then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  select business_id into bid from public.jobs where id = p_job;
  select * into item from public.price_list_items where id = p_item and business_id = bid;
  if not found then raise exception using errcode = '23514', message = 'invalid item'; end if;
  if item.unit_cents is null then raise exception using errcode = '23514', message = 'item needs a price'; end if;
  -- haul away and cleanup is charged by price alone
  qty := case when item.catalog_id = 'haul' then 100 else p_qty end;
  if qty is null or qty not between 1 and 10000000 then raise exception using errcode = '23514', message = 'invalid quantity'; end if;
  insert into public.work_items (id, business_id, job_id, price_item_ref, description, unit, qty_hundredths, unit_cents, kind)
    values (p_id, bid, p_job, coalesce(item.catalog_id, item.id::text), left(item.name, 300), item.unit, qty, item.unit_cents,
      case when item.catalog_id in ('trip', 'diag', 'haul') then 'fee' else 'labor' end);
  return p_id;
end $function$;
CREATE OR REPLACE FUNCTION public.team_suggest_change(p_id uuid, p_job uuid, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bid uuid; begin
  if exists(select 1 from public.change_requests where id = p_id and job_id = p_job and created_by = (select auth.uid())) then return p_id; end if;
  if not public.team_job_is_open(p_job) then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  if length(btrim(coalesce(p_description, ''))) not between 1 and 2000 then raise exception using errcode = '23514', message = 'invalid change'; end if;
  select business_id into bid from public.jobs where id = p_job;
  insert into public.change_requests (id, business_id, job_id, description) values (p_id, bid, p_job, btrim(p_description));
  return p_id;
end $function$;
CREATE OR REPLACE FUNCTION public.team_save_photo(p_id uuid, p_job uuid, p_taken_at timestamp with time zone, p_tag text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bid uuid; file_path text; begin
 if exists(select 1 from public.photos where id=p_id and job_id=p_job and worker_user_id=(select auth.uid())) then return p_id; end if;
 if not public.team_job_is_open(p_job) then raise exception using errcode='42501',message='job unavailable'; end if;
 if p_tag is null or p_tag not in ('before','during','after') or p_taken_at is null then raise exception using errcode='23514',message='invalid photo'; end if;
 select business_id into bid from public.jobs where id=p_job;
 file_path:=bid::text||'/'||p_job::text||'/'||p_id::text||'.jpg';
 if not exists(select 1 from storage.objects where bucket_id='job-photos' and name=file_path and owner_id=(select auth.uid())::text) then raise exception using errcode='42501',message='photo unavailable'; end if;
 insert into public.photos(id,business_id,job_id,storage_path,tag,taken_at,worker_user_id) values(p_id,bid,p_job,file_path,p_tag,p_taken_at,(select auth.uid()));
 return p_id;
end $function$;

-- The day comes from the phone: the server's clock is in another time zone, and offline hours arrive later.
drop function public.team_log_hours(uuid, uuid, integer, text);
CREATE OR REPLACE FUNCTION public.team_log_hours(p_id uuid, p_job uuid, p_hundredths integer, p_note text, p_worked_on date default null)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bid uuid; worker uuid; begin
 if exists(select 1 from public.time_entries t where t.id=p_id and t.worker_user_id=(select auth.uid()) and t.job_id=p_job and t.hundredths=p_hundredths and t.note=coalesce(p_note,'')) then return p_id; end if;
 if not public.team_job_is_open(p_job) then raise exception using errcode='42501',message='job unavailable'; end if;
 if p_hundredths is null or p_hundredths not between 1 and 2400 or length(coalesce(p_note,''))>1000 then raise exception using errcode='23514',message='invalid hours'; end if;
 select j.business_id,a.worker_id into bid,worker from public.jobs j join public.team_worker_accounts a on a.business_id=j.business_id and a.user_id=(select auth.uid()) where j.id=p_job;
 if worker is null then raise exception using errcode='42501',message='worker unavailable'; end if;
 -- Stable client id makes a retry after a dropped connection safe.
 insert into public.time_entries(id,business_id,job_id,worked_on,hundredths,note,worker_user_id)
  values(p_id,bid,p_job,case when p_worked_on between current_date-60 and current_date+1 then p_worked_on else current_date end,p_hundredths,coalesce(p_note,''),(select auth.uid()));
 insert into public.operations_labor_costs(time_entry_id,business_id,worker_id,loaded_rate_cents) values(p_id,bid,worker,0);
 return p_id;
end $function$;
revoke all on function public.team_log_hours(uuid, uuid, integer, text, date) from public, anon;
grant execute on function public.team_log_hours(uuid, uuid, integer, text, date) to authenticated;

-- ---------------------------------------------------------------- a receipt shared by two jobs
-- Removing one job takes its share of the tax and of split items with it, so the other job's cost stays the same.
CREATE OR REPLACE FUNCTION public.purge_job_records(p_job uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  j record;
  docs uuid[];
  estimates uuid[];
  invoices uuid[];
  files jsonb;
  touched uuid[];
  receipt_files jsonb;
  shared record;
  saved integer := 0;
begin
  select jb.id, jb.business_id, jb.documents_choice, b.auto_save_documents into j
  from public.jobs jb join public.businesses b on b.id = jb.business_id where jb.id = p_job for update of jb;
  if not found or not public.job_removal_due(p_job) then
    raise exception using errcode = '42501', message = 'job not due for removal';
  end if;
  perform set_config('kiln.purge', 'on', true);

  if j.auto_save_documents or j.documents_choice = 'save' then saved := public.save_job_documents(p_job); end if;

  select coalesce(array_agg(id), '{}') into estimates from public.estimates where job_id = p_job;
  select coalesce(array_agg(id), '{}') into invoices from public.invoices where job_id = p_job;
  docs := estimates || invoices || coalesce((select array_agg(id) from public.change_orders where job_id = p_job), '{}');

  for shared in
    select r.id, r.tax_cents, sum(ri.cost_cents)::numeric as before,
      sum(coalesce(round(ri.cost_cents * w.kept::numeric / nullif(w.total, 0)), ri.cost_cents))::numeric as after
    from public.receipts r join public.receipt_items ri on ri.receipt_id = r.id
    cross join lateral (select
      coalesce(sum(x.weight) filter (where x.job_id <> p_job), 0) as kept, sum(x.weight) as total
      from public.receipt_item_jobs x where x.receipt_item_id = ri.id) w
    where exists (select 1 from public.receipt_items i join public.receipt_item_jobs x on x.receipt_item_id = i.id
      where i.receipt_id = r.id and x.job_id = p_job)
    group by r.id, r.tax_cents
  loop
    if shared.before > 0 then
      update public.receipts set tax_cents = round(shared.tax_cents * shared.after / shared.before) where id = shared.id;
    end if;
    update public.receipt_items ri set cost_cents = round(ri.cost_cents * w.kept::numeric / w.total)
      from (select x.receipt_item_id, sum(x.weight) filter (where x.job_id <> p_job) as kept, sum(x.weight) as total
        from public.receipt_item_jobs x group by x.receipt_item_id
        having bool_or(x.job_id = p_job) and bool_or(x.job_id <> p_job)) w
      where w.receipt_item_id = ri.id and ri.receipt_id = shared.id;
  end loop;

  -- receipt items that went only to this job go with it; a receipt left with no items goes too
  with gone_items as (
    delete from public.receipt_items ri
    where exists (select 1 from public.receipt_item_jobs x where x.receipt_item_id = ri.id and x.job_id = p_job)
      and not exists (select 1 from public.receipt_item_jobs x where x.receipt_item_id = ri.id and x.job_id <> p_job)
    returning ri.receipt_id)
  select coalesce(array_agg(distinct receipt_id), '{}') into touched from gone_items;
  with gone as (
    delete from public.receipts r
    where r.id = any(touched) and not exists (select 1 from public.receipt_items ri where ri.receipt_id = r.id)
    returning r.storage_path)
  select coalesce(jsonb_agg(storage_path) filter (where storage_path is not null), '[]') into receipt_files from gone;

  files := jsonb_build_object(
    'job-photos', coalesce((select jsonb_agg(storage_path) from public.photos where job_id = p_job and storage_path is not null), '[]'),
    'voice-notes', coalesce((select jsonb_agg(storage_path) from public.voice_notes where job_id = p_job and storage_path is not null), '[]'),
    'receipts', receipt_files);

  delete from public.signatures where document_id = any(docs);
  delete from public.share_links where document_id = any(docs);
  delete from public.document_delivery_events where document_id = any(docs);
  delete from public.estimate_access_links where estimate_id = any(estimates);
  delete from public.invoice_payment_reservations where invoice_id = any(invoices);
  delete from public.payments where job_id = p_job or invoice_id = any(invoices) or estimate_id = any(estimates);
  delete from public.job_payment_requests where job_id = p_job;
  delete from public.jobs where id = p_job;

  insert into public.audit_log (business_id, actor, action, entity, entity_id)
    values (j.business_id, null, case when saved > 0 then 'job.removed_documents_saved' else 'job.removed' end, 'job', p_job);
  perform set_config('kiln.purge', 'off', true);
  return jsonb_build_object('saved', saved, 'files', files);
end $function$;

-- ---------------------------------------------------------------- an invoice the deposit already covers is paid
create function public.settle_covered_invoice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.invoice_total_cents(new.id) <= (select coalesce(sum(amount_cents), 0) from public.payments
      where job_id = new.job_id and status = 'succeeded')
    and not exists (select 1 from public.payments where job_id = new.job_id and status = 'processing') then
    update public.invoices set paid_at = now() where id = new.id and paid_at is null;
  end if;
  return null;
end $$;
revoke all on function public.settle_covered_invoice() from public, anon, authenticated;
create trigger settle_covered_invoice after update of sent_at on public.invoices
  for each row when (old.sent_at is null and new.sent_at is not null) execute function public.settle_covered_invoice();

-- ---------------------------------------------------------------- Stripe bank refunds and disputes
-- Bank payments use other id prefixes (pyr_, dp_, pdp_), so the prefix isn't checked any more.
CREATE OR REPLACE FUNCTION public.reconcile_stripe_adjustment(p_account text, p_test boolean, p_intent text, p_provider text, p_kind text, p_amount integer, p_state text, p_event_at bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bid uuid;
  original public.payments;
  archived public.saved_documents;
  gross integer;
  job uuid;
  refunds integer;
  disputes integer;
  dispute_open boolean;
  net_paid bigint;
  invoice uuid;
  refunded_at timestamptz := to_timestamp(p_event_at);
begin
  if p_intent !~ '^pi_[A-Za-z0-9]+$' or p_amount is null or p_amount <= 0 or p_event_at is null or p_event_at <= 0
    or p_kind is null or p_kind not in ('refund','dispute') or p_state is null or p_state not in ('pending','debit','closed')
    or p_provider is null or p_provider !~ '^[a-z]{2,8}_[A-Za-z0-9]+$' then
    raise exception 'Invalid Stripe adjustment';
  end if;
  select business_id into bid from public.stripe_accounts where account_id=p_account and (test_mode=p_test or test_mode is null);
  if not found then return true; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_intent,0));
  select * into original from public.payments where business_id=bid and stripe_payment_intent=p_intent;
  job := original.job_id;
  -- Serialize with payment recording and paid-job removal.
  if job is not null then perform 1 from public.jobs where id=job for update; end if;
  select * into original from public.payments where business_id=bid and stripe_payment_intent=p_intent;
  if original.id is not null then
    if original.status <> 'succeeded' then return false; end if;
    gross := original.amount_cents;
  else
    select d.* into archived from public.saved_documents d
    where d.business_id=bid and d.document_type='invoice'
      and d.snapshot->'payments' @> jsonb_build_array(jsonb_build_object('paymentIntent',p_intent))
    order by d.id limit 1 for update;
    if not found then
      -- A connected checkout may deliver an adjustment before its first settlement webhook.
      return not exists (select 1 from public.invoice_payment_reservations r
        join public.invoices i on i.id=r.invoice_id where r.intent_id=p_intent and i.business_id=bid)
        and not exists (select 1 from public.job_payment_requests r where r.intent_id=p_intent and r.business_id=bid);
    end if;
    select (item->>'amountCents')::integer into gross from jsonb_array_elements(archived.snapshot->'payments') item
      where item->>'paymentIntent'=p_intent;
  end if;
  if p_kind='refund' and p_amount > gross then raise exception 'Stripe refund exceeds payment'; end if;
  insert into public.stripe_payment_adjustments as existing (business_id,intent_id,provider_id,kind,amount_cents,state,event_at)
    values(bid,p_intent,p_provider,p_kind,p_amount,p_state,p_event_at)
    on conflict (business_id,provider_id) do update set
      amount_cents=excluded.amount_cents,state=excluded.state,event_at=excluded.event_at
    where existing.intent_id=excluded.intent_id and existing.kind=excluded.kind
      and existing.event_at <= excluded.event_at
      and (existing.state='pending' or excluded.state<>'pending')
      and (existing.amount_cents,existing.state) is distinct from (excluded.amount_cents,excluded.state);
  if not found then return true; end if;
  select least(gross,coalesce(sum(amount_cents) filter (where kind='refund' and state='debit'),0)),
    least(gross,coalesce(sum(amount_cents) filter (where kind='dispute' and state='debit'),0)),
    coalesce(bool_or(kind='dispute' and state='pending'),false)
    into refunds,disputes,dispute_open
    from public.stripe_payment_adjustments where business_id=bid and intent_id=p_intent;
  disputes := least(gross-refunds,disputes);

  if original.id is not null then
    invoice := original.invoice_id;
    if invoice is null then
      select i.id into invoice from public.invoices i where i.job_id=job and i.sent_at is not null order by i.sent_at desc limit 1;
    end if;
    update public.payments set stripe_dispute_open=dispute_open where id=original.id;
    delete from public.payments where stripe_adjustment_of=original.id
      and ((stripe_adjustment_kind='refund' and refunds=0) or (stripe_adjustment_kind='dispute' and disputes=0));
    insert into public.payments(business_id,job_id,invoice_id,method,status,amount_cents,paid_at,stripe_adjustment_of,stripe_adjustment_kind)
      select bid,job,invoice,'other','succeeded',-entry.cents,refunded_at,original.id,entry.kind
      from (values ('refund',refunds),('dispute',disputes)) entry(kind,cents) where entry.cents>0
    on conflict (stripe_adjustment_of,stripe_adjustment_kind) do update set amount_cents=excluded.amount_cents
      where payments.amount_cents is distinct from excluded.amount_cents;
    if invoice is not null then
      select coalesce(sum(amount_cents),0) into net_paid from public.payments
      where status='succeeded' and (job_id=job or invoice_id=invoice);
      perform set_config('kiln.stripe_adjustment','on',true);
      if net_paid < public.invoice_total_cents(invoice) then
        update public.invoices set paid_at=null where id=invoice and paid_at is not null;
        if found then update public.jobs set removal_warned_at=null, documents_choice=null where id=job; end if;
      else
        update public.invoices set paid_at=now() where id=invoice and paid_at is null;
      end if;
      perform set_config('kiln.stripe_adjustment','off',true);
    end if;
  else
    -- The archived invoice already contains the gross receipt. Replace its adjustment rows.
    with retained as (
      select coalesce(jsonb_agg(item),'[]'::jsonb) as items
      from jsonb_array_elements(archived.snapshot->'payments') item
      where item->>'adjustmentFor' is distinct from p_intent
    ), corrections as (
      select coalesce(jsonb_agg(jsonb_build_object('amountCents',-entry.cents,'method',entry.kind,
        'paidAt',refunded_at,'status','succeeded','adjustmentFor',p_intent)),'[]'::jsonb) as items
      from (values ('refund',refunds),('dispute',disputes)) entry(kind,cents) where entry.cents>0
    )
    update public.saved_documents d set snapshot=jsonb_set(d.snapshot,'{payments}',retained.items||corrections.items)
      from retained,corrections where d.id=archived.id;
  end if;

  insert into public.audit_log(business_id,actor,action,entity,entity_id)
    values(bid,null,'payment.'||p_kind||'.'||p_state,'invoice',coalesce(invoice,archived.id,job));
  return true;
end $function$;

-- ---------------------------------------------------------------- the estimate link knows about its deposit
CREATE OR REPLACE FUNCTION public.view_estimate_access(p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.estimate_access_links; e public.estimates; signature jsonb;
begin
  select * into l from public.estimate_access_links where token_hash = p_hash and revoked_at is null and expires_at > now() for update;
  if l.id is null then raise exception 'not found'; end if;
  if l.opened_at is null then
    update public.estimate_access_links set opened_at=now() where id=l.id;
    insert into public.document_delivery_events(business_id,document_type,document_id,stage)
      values (l.business_id,'estimate',l.estimate_id,'customer_viewed');
  end if;
  select * into e from public.estimates where id=l.estimate_id;
  if e.signed_at is not null then
    select jsonb_build_object('name', s.signer_name, 'ink', s.ink, 'method', s.signature_method) into signature
      from public.signatures s where s.business_id=l.business_id and s.document_type='estimate' and s.document_id=e.id;
  end if;
  return jsonb_build_object('snapshot', l.snapshot, 'hash', l.snapshot_hash, 'expiresAt', l.expires_at,
    'acceptedAt', e.signed_at, 'declinedAt', e.declined_at, 'signature', signature,
    'invoiced', exists(select 1 from public.invoices i where i.job_id = e.job_id and i.sent_at is not null),
    'deposit', (select case p.status when 'succeeded' then 'paid' else 'pending' end from public.payments p
      join public.job_payment_requests r on r.id = p.request_id
      where r.job_id = e.job_id and r.kind = 'deposit' and p.status in ('succeeded', 'processing') limit 1));
end $function$;
CREATE OR REPLACE FUNCTION public.deposit_for_estimate_access(p_hash text, p_request_id uuid, p_token_hash text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.estimate_access_links; e public.estimates; existing public.job_payment_requests;
 subtotal numeric; taxable numeric; amount integer; reserved bigint; total integer;
begin
 select * into l from public.estimate_access_links where token_hash=p_hash and revoked_at is null and expires_at>now();
 if l.id is null then raise exception 'not allowed'; end if;
 select * into e from public.estimates where id=l.estimate_id;
 if e.signed_at is null or not e.deposit_on or p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'not allowed'; end if;
 perform 1 from public.jobs where id=e.job_id for update;
 if exists(select 1 from public.invoices where job_id=e.job_id and sent_at is not null) then raise exception 'Use the final invoice'; end if;
 select * into existing from public.job_payment_requests where job_id=e.job_id and kind='deposit';
 if existing.id is not null then
   -- already paid or on its way: the same page opens and says so (a second payment is refused there)
   update public.job_payment_requests set token_hash=p_token_hash,expires_at=now()+interval '30 days' where id=existing.id;
   return existing.id;
 end if;
 select coalesce(sum(round(qty_hundredths::numeric*unit_cents/100)),0),coalesce(sum(case when (kind='material' and e.tax_materials) or (kind<>'material' and e.tax_labor) then round(qty_hundredths::numeric*unit_cents/100) else 0 end),0)
 into subtotal,taxable from public.estimate_lines where estimate_id=e.id and not excluded;
 amount:=round((subtotal+round(taxable*coalesce(e.tax_rate_bps,0)/10000))*e.deposit_bps/10000)::integer;
 total:=public.job_agreed_total(e.job_id);
 select coalesce(sum(amount_cents),0) into reserved from public.job_payment_requests where job_id=e.job_id;
 if amount<1 or reserved+amount>total then raise exception 'Nothing due'; end if;
 insert into public.job_payment_requests(id,business_id,job_id,kind,label,amount_cents,token_hash,expires_at)
 values(p_request_id,e.business_id,e.job_id,'deposit',case when l.snapshot->>'lang'='es' then 'Depósito' else 'Deposit' end,amount,p_token_hash,now()+interval '30 days');
 return p_request_id;
end $function$;

-- ---------------------------------------------------------------- changing an estimate that wasn't signed
-- Takes a sent or declined estimate back to a draft. Its links stop working, so the old version can't be
-- signed; the version the customer saw stays with the closed link and in the audit log.
CREATE OR REPLACE FUNCTION public.check_estimate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    if new.sent_at is not null or new.signed_at is not null or new.declined_at is not null then
      raise exception 'an estimate starts as a draft';
    end if;
    return new;
  end if;
  if current_setting('kiln.revise_estimate', true) is not distinct from 'on' and old.signed_at is null
    and current_user not in ('anon', 'authenticated', 'service_role') then return new; end if;
  if new.sent_at is not null and old.sent_at is null then
    if not exists (select 1 from public.estimate_lines l where l.estimate_id = new.id and not l.excluded) then
      raise exception 'an estimate needs an included line before it is sent';
    end if;
    if exists (select 1 from public.estimate_lines l where l.estimate_id = new.id and not l.excluded
      and (length(trim(l.description)) = 0 or l.qty_hundredths <= 0 or l.unit_cents is null)) then
      raise exception 'price or exclude every included line before sending';
    end if;
    if new.tax_rate_bps is null or new.tax_labor is null or new.tax_materials is null then
      raise exception 'the tax rule is saved when the estimate is sent';
    end if;
  end if;
  if new.signed_at is not null and new.sent_at is null then
    raise exception 'only a sent estimate can be signed';
  end if;
  if new.signed_at is not null and new.declined_at is not null then
    raise exception 'a declined estimate cannot be signed';
  end if;
  if new.declined_at is distinct from old.declined_at and (
    old.sent_at is null or old.declined_at is not null or current_user in ('authenticated', 'anon')
  ) then raise exception 'estimate decline requires a valid customer link'; end if;
  if old.sent_at is not null and (to_jsonb(new) - 'signed_at' - 'declined_at') is distinct from (to_jsonb(old) - 'signed_at' - 'declined_at') then
    raise exception 'this document is signed or sent and can''t be changed';
  end if;
  if old.signed_at is not null and new.signed_at is distinct from old.signed_at then
    raise exception 'this document is signed or sent and can''t be changed';
  end if;
  return new;
end $function$;

create function public.revise_estimate(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.estimates;
begin
  select * into e from public.estimates where job_id = p_job for update;
  if e.id is null or not public.is_owner(e.business_id) then raise exception using errcode = '42501', message = 'not allowed'; end if;
  if e.sent_at is null then return; end if;
  if e.signed_at is not null then raise exception 'this document is signed or sent and can''t be changed'; end if;
  if exists (select 1 from public.invoices where job_id = p_job and sent_at is not null) then raise exception 'Invoice already sent'; end if;
  update public.estimate_access_links set revoked_at = now() where estimate_id = e.id and revoked_at is null;
  perform set_config('kiln.revise_estimate', 'on', true);
  update public.estimates set sent_at = null, declined_at = null, tax_rate_bps = null, tax_labor = null, tax_materials = null where id = e.id;
  perform set_config('kiln.revise_estimate', 'off', true);
  insert into public.audit_log (business_id, actor, action, entity, entity_id)
    values (e.business_id, (select auth.uid()), 'estimate.revised', 'estimate', e.id);
end $$;
revoke all on function public.revise_estimate(uuid) from public, anon;
grant execute on function public.revise_estimate(uuid) to authenticated;

-- The customer says no on the owner's phone (the link has its own decline).
create function public.decline_estimate(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.estimates;
begin
  select * into e from public.estimates where job_id = p_job for update;
  if e.id is null or not public.is_owner(e.business_id) then raise exception using errcode = '42501', message = 'not allowed'; end if;
  if e.declined_at is not null then return; end if;
  if e.sent_at is null or e.signed_at is not null then raise exception 'estimate cannot be declined'; end if;
  update public.estimates set declined_at = now() where id = e.id;
  insert into public.audit_log (business_id, actor, action, entity, entity_id)
    values (e.business_id, (select auth.uid()), 'estimate.declined_in_person', 'estimate', e.id);
end $$;
revoke all on function public.decline_estimate(uuid) from public, anon;
grant execute on function public.decline_estimate(uuid) to authenticated;

-- ---------------------------------------------------------------- email limits
CREATE OR REPLACE FUNCTION public.reserve_invoice_email(p_invoice uuid, p_attempt uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.invoices where id = p_invoice and sent_at is not null for update;
  if not found then raise exception 'invoice must be issued'; end if;
  if exists (select 1 from public.invoice_email_deliveries where id = p_attempt and invoice_id = p_invoice) then
    return false;
  end if;
  if exists (select 1 from public.invoice_email_deliveries
    where invoice_id = p_invoice and created_at > now() - interval '30 seconds') then
    raise sqlstate 'PT429' using message = 'wait before resending';
  end if;
  -- open sign-up must not turn KILN's address into a way to send spam: 60 a day per business, 2,000 in all
  if (select count(*) from public.invoice_email_deliveries d join public.invoices i on i.id = d.invoice_id
      where i.business_id = (select business_id from public.invoices where id = p_invoice) and d.created_at > now() - interval '1 day') >= 60
    or (select count(*) from public.invoice_email_deliveries where created_at > now() - interval '1 day') >= 2000 then
    raise sqlstate 'PT429' using message = 'daily email limit';
  end if;
  insert into public.invoice_email_deliveries(id, invoice_id) values (p_attempt, p_invoice);
  return true;
end $function$;

-- ---------------------------------------------------------------- account deletion
-- A person's name and email also leave the invites they joined with.
CREATE OR REPLACE FUNCTION public.purge_account(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare req record; bid uuid; queued integer := 0;
begin
  select * into req from public.account_deletions where user_id = p_user and delete_after <= now() for update;
  if not found then raise exception using errcode = '42501', message = 'account not due for deletion'; end if;
  update public.team_invites set email = null, name = '' where requested_user_id = p_user
    or lower(email) = (select lower(u.email) from auth.users u where u.id = p_user);
  -- only while they're still its owner (an ownership change since then means the business stays)
  select bm.business_id into bid from public.business_members bm
    where bm.user_id = p_user and bm.business_id = req.business_id and bm.role = 'owner';
  if bid is null then return jsonb_build_object('business', null, 'files', 0); end if;

  perform set_config('kiln.purge', 'on', true);
  insert into public.job_cleanup_files (business_id, bucket, path)
    select bid, f.bucket, f.path from (
      select 'job-photos' as bucket, storage_path as path from public.photos where business_id = bid
      union all select 'voice-notes', storage_path from public.voice_notes where business_id = bid
      union all select 'receipts', storage_path from public.receipts where business_id = bid
    ) f where f.path is not null and public.owned_storage_path(bid, f.path)
    on conflict do nothing;
  get diagnostics queued = row_count;

  -- rows that don't go away with the business on their own, and evidence the locks keep
  delete from public.signatures where business_id = bid;
  delete from public.document_delivery_events where business_id = bid;
  delete from public.estimate_access_links where business_id = bid;
  delete from public.share_links where business_id = bid;
  delete from public.invoice_payment_reservations r using public.invoices i where r.invoice_id = i.id and i.business_id = bid;
  delete from public.payments where business_id = bid;
  delete from public.job_payment_requests where business_id = bid;
  delete from public.businesses where id = bid;
  perform set_config('kiln.purge', 'off', true);
  return jsonb_build_object('business', bid, 'files', queued);
end $function$;

-- A cleanup job that isn't fully set up must fail where it can be seen: account deletions depend on it.
CREATE OR REPLACE FUNCTION public.kick_scheduled_job_cleanup()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare endpoint text; token text;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name='kiln_cleanup_endpoint';
  select decrypted_secret into token from vault.decrypted_secrets where name='kiln_cleanup_token';
  if endpoint is null or token is null then raise exception 'KILN cleanup is not set up: add the kiln_cleanup_endpoint and kiln_cleanup_token secrets'; end if;
  if endpoint !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/job-cleanup$' or length(token)<32 then
    raise exception 'Invalid cleanup configuration';
  end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object('Content-Type','application/json','X-Kiln-Cleanup-Token',token),
    body := '{}'::jsonb, timeout_milliseconds := 25000);
end $function$;

-- ---------------------------------------------------------------- cash after a declined card
-- A failed online try no longer stops the owner from recording that deposit as cash.
create or replace function public.record_job_cash(p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; received bigint;
begin
 select * into r from public.job_payment_requests where id=p_request;
 if not found or not public.is_owner(r.business_id) then raise exception 'Not allowed'; end if;
 perform 1 from public.jobs where id=r.job_id for update;
 select * into r from public.job_payment_requests where id=p_request;
 if exists(select 1 from public.payments where request_id=p_request and method='cash' and status='succeeded') then return; end if;
 if exists(select 1 from public.invoices where job_id=r.job_id and id in (select invoice_id from public.invoice_payment_reservations)) then raise exception 'An online payment was started'; end if;
 if r.intent_method is not null or exists(select 1 from public.payments where request_id=p_request and status<>'failed') then raise exception 'An online payment was started'; end if;
 select coalesce(sum(amount_cents),0) into received from public.payments where job_id=r.job_id and status in ('succeeded','processing');
 received:=received+coalesce((select sum(x.amount_cents) from public.job_payment_requests x where x.job_id=r.job_id and x.id<>r.id and x.intent_method is not null and not exists(select 1 from public.payments p where p.request_id=x.id and p.status in ('succeeded','processing'))),0);
 if received+r.amount_cents>public.job_agreed_total(r.job_id) then raise exception 'Nothing due'; end if;
 insert into public.payments(business_id,job_id,request_id,amount_cents,method,status) values(r.business_id,r.job_id,r.id,r.amount_cents,'cash','succeeded')
 on conflict (request_id) where request_id is not null do update set method='cash',status='succeeded',stripe_payment_intent=null,amount_cents=excluded.amount_cents,paid_at=now();
 insert into public.audit_log(business_id,actor,action,entity,entity_id) values(r.business_id,auth.uid(),'payment.cash','job',r.job_id);
end $function$;

-- ---------------------------------------------------------------- a crew receipt that was already saved
-- Like hours and work: saving it again after the job closed answers "saved".
create or replace function public.team_add_receipt(p_id uuid, p_job uuid, p_store text, p_number text, p_date date, p_tax_cents integer, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bid uuid; item jsonb; line integer := 0; item_id uuid; total bigint := 0; begin
  if not public.team_job_is_open(p_job) and not exists(select 1 from public.receipts r
    join public.receipt_items ri on ri.receipt_id = r.id join public.receipt_item_jobs rj on rj.receipt_item_id = ri.id
    where r.id = p_id and rj.job_id = p_job and r.created_by = (select auth.uid())) then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '23514', message = 'invalid receipt';
  end if;
  if length(btrim(coalesce(p_store, ''))) not between 1 and 120 or length(coalesce(p_number, '')) > 60
    or p_date is null or p_date > current_date + 1 or p_tax_cents is null or p_tax_cents not between 0 and 100000000
    or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception using errcode = '23514', message = 'invalid receipt';
  end if;
  for item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item->'cost_cents') is distinct from 'number' or jsonb_typeof(item->'name') is distinct from 'string' then
      raise exception using errcode = '23514', message = 'invalid receipt item';
    end if;
    if (item->>'cost_cents')::numeric not between 0 and 100000000
      or (item->>'cost_cents')::numeric <> trunc((item->>'cost_cents')::numeric)
      or length(btrim(coalesce(item->>'name', ''))) not between 1 and 160
      or coalesce(item->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception using errcode = '23514', message = 'invalid receipt item';
    end if;
    total := total + (item->>'cost_cents')::integer;
  end loop;
  if total + p_tax_cents > 2147483647 then
    raise exception using errcode = '23514', message = 'receipt total too large';
  end if;
  select business_id into bid from public.jobs where id = p_job;
  if exists(select 1 from public.receipts where id = p_id) then
    if not exists(select 1 from public.receipts r where r.id = p_id and r.business_id = bid
      and r.created_by = (select auth.uid()) and r.store = btrim(p_store) and r.receipt_number = coalesce(p_number, '')
      and r.purchased_on = p_date and r.tax_cents = p_tax_cents
      and (select jsonb_agg(jsonb_build_object('name', ri.name, 'cost_cents', ri.cost_cents) order by ri.line)
        from public.receipt_items ri where ri.receipt_id = r.id)
        = (select jsonb_agg(jsonb_build_object('name', btrim(x.value->>'name'), 'cost_cents', (x.value->>'cost_cents')::integer) order by x.n)
          from jsonb_array_elements(p_items) with ordinality x(value,n))
      and not exists(select 1 from public.receipt_items ri where ri.receipt_id = r.id and
        not exists(select 1 from public.receipt_item_jobs rj where rj.receipt_item_id = ri.id and rj.job_id = p_job))) then
      raise exception using errcode = '23514', message = 'receipt retry differs from saved receipt';
    end if;
    return p_id;
  end if;
  insert into public.receipts (id, business_id, store, receipt_number, purchased_on, tax_cents, total_cents, status)
    values (p_id, bid, btrim(p_store), coalesce(p_number, ''), p_date, p_tax_cents, total + p_tax_cents, 'ready');
  for item in select * from jsonb_array_elements(p_items) loop
    line := line + 1;
    item_id := (item->>'id')::uuid;
    insert into public.receipt_items (id, business_id, receipt_id, line, name, qty_label, cost_cents, assignment)
      values (item_id, bid, p_id, line, btrim(item->>'name'), '', (item->>'cost_cents')::integer, 'jobs');
    insert into public.receipt_item_jobs (receipt_item_id, job_id, business_id) values (item_id, p_job, bid);
  end loop;
  return p_id;
end $function$;

-- ---------------------------------------------------------------- usage reports
-- A payment counts once, when the money arrives, and deposits are told apart.
create or replace function public.app_event_milestones()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare job_created timestamptz;
begin
  if tg_table_name = 'jobs' then
    perform public.record_app_event(new.business_id, 'job_created', jsonb_build_object('pricing', new.pricing));
  elsif tg_table_name = 'estimates' then
    select created_at into job_created from public.jobs where id = new.job_id;
    if new.sent_at is not null and (tg_op = 'INSERT' or old.sent_at is null) then
      perform public.record_app_event(new.business_id, 'estimate_sent', jsonb_build_object('hours_since_job', public.hours_between(job_created, new.sent_at)));
    end if;
    if new.signed_at is not null and (tg_op = 'INSERT' or old.signed_at is null) then
      perform public.record_app_event(new.business_id, 'estimate_signed', jsonb_build_object('hours_since_sent', public.hours_between(new.sent_at, new.signed_at)));
    end if;
  elsif tg_table_name = 'invoices' then
    select created_at into job_created from public.jobs where id = new.job_id;
    if new.sent_at is not null and (tg_op = 'INSERT' or old.sent_at is null) then
      perform public.record_app_event(new.business_id, 'invoice_sent', jsonb_build_object('hours_since_job', public.hours_between(job_created, new.sent_at)));
    end if;
    if new.paid_at is not null and (tg_op = 'INSERT' or old.paid_at is null) then
      perform public.record_app_event(new.business_id, 'invoice_paid', jsonb_build_object(
        'hours_since_sent', public.hours_between(new.sent_at, new.paid_at),
        'hours_since_job', public.hours_between(job_created, new.paid_at)));
    end if;
  elsif tg_table_name = 'change_orders' then
    if new.sent_at is not null and (tg_op = 'INSERT' or old.sent_at is null) then
      perform public.record_app_event(new.business_id, 'change_order_sent', '{}'::jsonb);
    end if;
    if new.signed_at is not null and (tg_op = 'INSERT' or old.signed_at is null) then
      perform public.record_app_event(new.business_id, 'change_order_signed', '{}'::jsonb);
    end if;
  elsif tg_table_name = 'payments' then
    if new.status = 'succeeded' and (tg_op = 'INSERT' or old.status <> 'succeeded') then
      perform public.record_app_event(new.business_id, 'payment', jsonb_build_object('cents', new.amount_cents, 'method', new.method,
        'deposit', new.request_id is not null));
    end if;
  elsif tg_table_name = 'receipts' then
    -- a receipt with a photo was scanned; one without was typed in
    perform public.record_app_event(new.business_id, 'receipt_added', jsonb_build_object('scanned', new.storage_path is not null));
  elsif tg_table_name = 'photos' then
    perform public.record_app_event(new.business_id, 'photo_added', '{}'::jsonb);
  end if;
  return null;
exception when others then
  return null;
end $function$;
drop trigger app_event_milestones on public.payments;
create trigger app_event_milestones after insert or update of status on public.payments
  for each row execute function public.app_event_milestones();

-- ---------------------------------------------------------------- what crew see on a job
-- Whether the customer declined the estimate, who is the owner, and units on invoice lines.
create or replace function public.team_job(p_job uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j record; prices boolean; begin
  if not public.team_can_work(p_job) then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  select jb.id, jb.title, jb.address, coalesce(jb.private_note, '') as private_note, jb.business_id,
    c.name as customer_name, c.phone as customer_phone, c.lang as customer_lang
    into j from public.jobs jb join public.customers c on c.id = jb.customer_id where jb.id = p_job;
  select b.crew_sees_prices into prices from public.businesses b where b.id = j.business_id;
  return jsonb_build_object(
    'job', jsonb_build_object('id', j.id, 'title', j.title, 'address', j.address, 'private_note', j.private_note,
      'customer_name', j.customer_name, 'customer_phone', j.customer_phone, 'customer_lang', j.customer_lang,
      'is_open', public.team_job_is_open(p_job), 'prices', prices),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.name, 'role', m.role)), '[]'::jsonb)
      from public.business_members m where m.business_id = j.business_id and m.status = 'active'),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'storage_path', p.storage_path, 'tag', p.tag,
      'taken_at', p.taken_at, 'created_by', p.created_by) order by p.taken_at desc), '[]'::jsonb) from public.photos p where p.job_id = p_job),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'created_at', n.created_at,
      'created_by', n.created_by) order by n.created_at desc), '[]'::jsonb) from public.notes n where n.job_id = p_job),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'worked_on', t.worked_on, 'hundredths', t.hundredths,
      'note', t.note, 'created_by', t.created_by) order by t.created_at desc), '[]'::jsonb) from public.time_entries t where t.job_id = p_job),
    'work', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'description', w.description, 'unit', w.unit,
      'qty_hundredths', w.qty_hundredths, 'unit_cents', case when prices then w.unit_cents end, 'kind', w.kind,
      'created_by', w.created_by, 'created_at', w.created_at) order by w.created_at desc), '[]'::jsonb) from public.work_items w where w.job_id = p_job),
    'receipts', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'store', r.store, 'purchased_on', r.purchased_on,
      'items', (select count(*) from public.receipt_items ri join public.receipt_item_jobs rj on rj.receipt_item_id = ri.id
        where ri.receipt_id = r.id and rj.job_id = p_job),
      'created_by', r.created_by) order by r.created_at desc), '[]'::jsonb)
      from public.receipts r where exists(select 1 from public.receipt_items ri join public.receipt_item_jobs rj on rj.receipt_item_id = ri.id
        where ri.receipt_id = r.id and rj.job_id = p_job)),
    'changes', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'description', r.description, 'status', r.status,
      'created_by', r.created_by, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb) from public.change_requests r where r.job_id = p_job),
    'estimate', (select jsonb_build_object('number', e.number, 'sent', e.sent_at is not null, 'signed', e.signed_at is not null, 'declined', e.declined_at is not null,
      'scope', e.scope, 'lines', (select coalesce(jsonb_agg(jsonb_build_object('description', l.description, 'unit', l.unit,
        'qty_hundredths', l.qty_hundredths, 'unit_cents', case when prices then l.unit_cents end, 'excluded', l.excluded)
        order by l.position), '[]'::jsonb) from public.estimate_lines l where l.estimate_id = e.id))
      from public.estimates e where e.job_id = p_job),
    'invoice', (select jsonb_build_object('number', i.number, 'sent', i.sent_at is not null, 'paid', i.paid_at is not null,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('description', l.description, 'kind', l.kind, 'unit', l.unit,
        'qty_hundredths', l.qty_hundredths, 'unit_cents', case when prices then l.unit_cents end) order by l.position), '[]'::jsonb)
        from public.invoice_lines l where l.invoice_id = i.id))
      from public.invoices i where i.job_id = p_job));
end $function$;

-- ---------------------------------------------------------------- the day money arrived
-- A payment that went through after a declined try is dated when it went through.
create or replace function public.record_job_payment(p_id uuid, p_intent text, p_amount integer, p_method text, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   paid_at = case when public.payments.status<>'succeeded' and (excluded.status='succeeded' or public.payments.stripe_payment_intent is distinct from excluded.stripe_payment_intent)
     then now() else public.payments.paid_at end,
   stripe_payment_intent = case when public.payments.status='succeeded' then public.payments.stripe_payment_intent else excluded.stripe_payment_intent end;
 insert into public.audit_log(business_id,actor,action,entity,entity_id) values(r.business_id,null,'payment.'||p_status,'job',r.job_id);
end $function$;

create or replace function public.record_reserved_stripe_payment(p_business uuid, p_invoice uuid, p_intent text, p_amount_cents integer, p_method text, p_status text, p_invoice_total integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i record; paid bigint;
begin
 select * into i from public.invoices where id=p_invoice and business_id=p_business and sent_at is not null;
 if not found then raise exception 'Missing invoice'; end if;
 perform 1 from public.jobs where id=i.job_id for update;
 if (p_method is null or p_method not in ('wallet','bank','card')) or p_status not in ('processing','succeeded','failed') or p_amount_cents<1 or p_intent !~ '^pi_[A-Za-z0-9]{8,64}$' then raise exception 'Invalid payment'; end if;
 if exists(select 1 from public.invoice_payment_reservations where invoice_id=i.id and (intent_id is distinct from p_intent or collection_cents<>p_amount_cents or collection_method<>p_method)) then raise exception 'Payment does not match reservation'; end if;
 if exists(select 1 from public.payments where stripe_payment_intent=p_intent and (invoice_id is distinct from p_invoice or business_id<>p_business or amount_cents<>p_amount_cents)) then raise exception 'Payment does not match'; end if;
 insert into public.payments(business_id,job_id,invoice_id,amount_cents,method,stripe_payment_intent,status)
 values(p_business,i.job_id,p_invoice,p_amount_cents,p_method,p_intent,p_status)
 on conflict(stripe_payment_intent) do update set status=case when public.payments.status='succeeded' then 'succeeded' else excluded.status end,
   paid_at=case when public.payments.status<>'succeeded' and excluded.status='succeeded' then now() else public.payments.paid_at end;
 select coalesce(sum(amount_cents),0) into paid from public.payments where job_id=i.job_id and status='succeeded';
 if paid>=public.invoice_total_cents(i.id) then update public.invoices set paid_at=coalesce(paid_at,now()) where id=i.id; end if;
 insert into public.audit_log(business_id,actor,action,entity,entity_id) values(p_business,null,'payment.'||p_status,'invoice',p_invoice);
end $function$;

-- ---------------------------------------------------------------- credits without a signed estimate
create or replace function public.validate_credit_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare agreed integer; paid bigint;
begin
 if new.amount_cents<0 and (tg_op='INSERT' or old.signed_at is null) then
  perform 1 from public.jobs where id=new.job_id for update;
  if exists(select 1 from public.invoices where job_id=new.job_id and sent_at is not null) then raise exception 'Invoice already sent'; end if;
  -- a job without a signed estimate (hourly, or the estimate was skipped) has no agreed total: its work so far counts
  agreed:=case when exists(select 1 from public.estimates where job_id=new.job_id and signed_at is not null) then public.job_agreed_total(new.job_id) else new.base_cents end;
  select coalesce(sum(amount_cents),0) into paid from public.payments where job_id=new.job_id and status in ('succeeded','processing');
  paid:=paid+coalesce((select sum(r.amount_cents) from public.job_payment_requests r where r.job_id=new.job_id and r.intent_method is not null and not exists(select 1 from public.payments p where p.request_id=r.id and p.status in ('succeeded','processing'))),0);
  -- Conservative protection: tax can only increase this discount's effect.
  if agreed+round(new.amount_cents::numeric*(10000+coalesce((select tax_rate_bps from public.estimates where job_id=new.job_id and tax_labor),0))/10000)<paid or new.base_cents+new.amount_cents<0 then raise exception 'Credit exceeds the unpaid agreed balance'; end if;
 end if;
 return new;
end $function$;

-- An old estimate can't be signed once the job's final invoice is out: the job would show two agreed prices.
create or replace function public.estimate_not_after_invoice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
 if old.signed_at is null and new.signed_at is not null and exists(select 1 from public.invoices where job_id=new.job_id and sent_at is not null) then
  raise exception 'invoice already sent' using errcode='P0001';
 end if;
 return new;
end $$;
revoke all on function public.estimate_not_after_invoice() from public, anon, authenticated;
drop trigger if exists estimate_not_after_invoice on public.estimates;
create trigger estimate_not_after_invoice before update of signed_at on public.estimates for each row execute function public.estimate_not_after_invoice();
