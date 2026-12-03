-- Usage analytics, kept on KILN's own server (no outside analytics service).
--   * app_events: what signed-in people do in the app (pages opened and time on each, app opens,
--     screen errors) and job milestones written by the database itself (job created, estimate
--     sent and signed, invoice sent and paid, payments, receipts, photos, change orders).
--     Never what anyone types: no names, amounts typed into forms, notes or AI text.
--   * ai_person_usage gains token counts per person, per day, per AI helper.
--   * Reports for Rossen live in the separate "analytics" schema, which the app's API can't reach.
--     Read them in the Supabase dashboard (SQL editor or Table editor, schema "analytics").
-- Nobody reads app_events through the API; the app only adds its own events with track_app_events().
-- Events are kept 13 months (purge_old_app_events(), run by the hourly job-cleanup) and go with the
-- person's login or the business when either is deleted.

create table public.app_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users on delete cascade,
  business_id uuid references public.businesses on delete cascade,
  role text check (role in ('owner', 'manager', 'crew')),
  -- 'app' from the phone, 'db' for milestones the database records itself
  source text not null check (source in ('app', 'db')),
  name text not null check (name ~ '^[a-z][a-z0-9_]{1,39}$'),
  screen text check (char_length(screen) <= 80),
  ms integer check (ms between 0 and 86400000),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object' and pg_column_size(props) <= 600),
  platform text check (platform in ('ios', 'android', 'web')),
  app_version text check (char_length(app_version) <= 20)
);

create index app_events_at on public.app_events (at);
create index app_events_user_at on public.app_events (user_id, at);
create index app_events_business_at on public.app_events (business_id, at);

alter table public.app_events enable row level security;
-- no policies: the API can't read or write it; only the functions below do

-- ---------------------------------------------------------------- from the app

-- a time the phone sent, or null if it isn't one
create function public.safe_timestamptz(p text) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  return p::timestamptz;
exception when others then
  return null;
end $$;

-- The phone sends its events in batches of up to 50. Anything that doesn't fit is skipped, not
-- refused, so a bad event never makes the phone retry forever. Each person can add at most 3,000
-- events a day; past that they're dropped. Returns how many were saved.
create function public.track_app_events(p_events jsonb, p_platform text, p_version text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  bid uuid;
  member_role text;
  room integer;
  saved integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception using errcode = '22023', message = 'send up to 50 events at a time';
  end if;
  select m.business_id, m.role into bid, member_role from public.business_members m
    where m.user_id = uid and m.status = 'active' order by m.created_at limit 1;
  select 3000 - count(*) into room from public.app_events
    where user_id = uid and source = 'app' and at > now() - interval '1 day';
  if room <= 0 then return 0; end if;

  insert into public.app_events (at, user_id, business_id, role, source, name, screen, ms, props, platform, app_version)
  select
    -- the phone's clock, unless it's more than a week old or in the future
    case when public.safe_timestamptz(e->>'at') between now() - interval '7 days' and now() + interval '5 minutes'
      then public.safe_timestamptz(e->>'at') else now() end,
    uid, bid, member_role, 'app', e->>'name',
    case when e->>'name' in ('screen', 'screen_error') then e->>'screen' end,
    case when e->>'name' = 'screen' and jsonb_typeof(e->'ms') = 'number' then least(greatest((e->>'ms')::numeric, 0), 86400000)::integer end,
    case when jsonb_typeof(e->'props') = 'object' then e->'props' else '{}'::jsonb end,
    case when p_platform in ('ios', 'android', 'web') then p_platform end,
    left(p_version, 20)
  from jsonb_array_elements(p_events) e
  where jsonb_typeof(e) = 'object'
    and e->>'name' in ('screen', 'app_open', 'screen_error')
    and (e->>'name' = 'app_open' or coalesce(e->>'screen', '') ~ '^[a-z0-9_/\[\]\-]{1,80}$')
    and (jsonb_typeof(e->'props') is distinct from 'object' or pg_column_size(e->'props') <= 600)
  limit room;
  get diagnostics saved = row_count;
  return saved;
end $$;

-- ---------------------------------------------------------------- milestones the database records

create function public.record_app_event(p_business uuid, p_name text, p_props jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); member_role text;
begin
  if uid is not null then
    select m.role into member_role from public.business_members m
      where m.user_id = uid and m.business_id = p_business and m.status = 'active';
  end if;
  insert into public.app_events (user_id, business_id, role, source, name, props)
    values (case when member_role is null then null else uid end, p_business, member_role, 'db', p_name, coalesce(p_props, '{}'::jsonb));
exception when others then
  -- analytics must never stop real work
  null;
end $$;

-- hours between two times, rounded to one decimal; null if either is missing
create function public.hours_between(p_from timestamptz, p_to timestamptz) returns numeric
language sql immutable set search_path = '' as $$
  select round((extract(epoch from (p_to - p_from)) / 3600)::numeric, 1)
$$;

create function public.app_event_milestones() returns trigger
language plpgsql security definer set search_path = '' as $$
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
    perform public.record_app_event(new.business_id, 'payment', jsonb_build_object('cents', new.amount_cents, 'method', new.method,
      'deposit', new.estimate_id is not null));
  elsif tg_table_name = 'receipts' then
    -- a receipt with a photo was scanned; one without was typed in
    perform public.record_app_event(new.business_id, 'receipt_added', jsonb_build_object('scanned', new.storage_path is not null));
  elsif tg_table_name = 'photos' then
    perform public.record_app_event(new.business_id, 'photo_added', '{}'::jsonb);
  end if;
  return null;
exception when others then
  return null;
end $$;

create trigger app_event_milestones after insert on public.jobs
  for each row execute function public.app_event_milestones();
create trigger app_event_milestones after insert or update of sent_at, signed_at on public.estimates
  for each row execute function public.app_event_milestones();
create trigger app_event_milestones after insert or update of sent_at, paid_at on public.invoices
  for each row execute function public.app_event_milestones();
create trigger app_event_milestones after insert or update of sent_at, signed_at on public.change_orders
  for each row execute function public.app_event_milestones();
create trigger app_event_milestones after insert on public.payments
  for each row execute function public.app_event_milestones();
create trigger app_event_milestones after insert on public.receipts
  for each row execute function public.app_event_milestones();
create trigger app_event_milestones after insert on public.photos
  for each row execute function public.app_event_milestones();

-- ---------------------------------------------------------------- AI tokens per person

alter table public.ai_person_usage
  add column input_tokens bigint not null default 0 check (input_tokens >= 0),
  add column output_tokens bigint not null default 0 check (output_tokens >= 0),
  add column cache_read_tokens bigint not null default 0 check (cache_read_tokens >= 0),
  add column cache_write_tokens bigint not null default 0 check (cache_write_tokens >= 0);

-- Called by the ai function (server key only) after Claude answers, for the request
-- use_ai_quota_for() already counted today. One request can't add more than a million of each.
create function public.record_ai_tokens(p_user uuid, p_task text, p_input integer, p_output integer,
  p_cache_read integer, p_cache_write integer) returns void
language sql security definer set search_path = '' as $$
  update public.ai_person_usage set
    input_tokens = input_tokens + least(greatest(coalesce(p_input, 0), 0), 1000000),
    output_tokens = output_tokens + least(greatest(coalesce(p_output, 0), 0), 1000000),
    cache_read_tokens = cache_read_tokens + least(greatest(coalesce(p_cache_read, 0), 0), 1000000),
    cache_write_tokens = cache_write_tokens + least(greatest(coalesce(p_cache_write, 0), 0), 1000000)
  where user_id = p_user and day = current_date and task = p_task;
$$;

-- ---------------------------------------------------------------- keeping it 13 months

create function public.purge_old_app_events() returns integer
language plpgsql security definer set search_path = '' as $$
declare gone integer;
begin
  delete from public.app_events where at < now() - interval '13 months';
  get diagnostics gone = row_count;
  return gone;
end $$;

revoke all on table public.app_events from anon, authenticated;
revoke all on function public.safe_timestamptz(text), public.track_app_events(jsonb, text, text), public.record_app_event(uuid, text, jsonb),
  public.hours_between(timestamptz, timestamptz), public.app_event_milestones(), public.record_ai_tokens(uuid, text, integer, integer, integer, integer),
  public.purge_old_app_events() from public, anon, authenticated;
grant execute on function public.track_app_events(jsonb, text, text) to authenticated;
grant execute on function public.record_ai_tokens(uuid, text, integer, integer, integer, integer), public.purge_old_app_events() to service_role;

-- ---------------------------------------------------------------- reports (dashboard only)

create schema if not exists analytics;
revoke all on schema analytics from public, anon, authenticated;

-- People and businesses using the app each day (anyone who opened a page)
create view analytics.active_daily as
  select (at at time zone 'America/Chicago')::date as day,
    count(distinct user_id) as people, count(distinct business_id) as businesses,
    count(distinct user_id) filter (where role = 'crew') as crew
  from public.app_events where source = 'app'
  group by 1 order by 1 desc;

-- Pages: how often each was opened, by how many people, and how long they stayed
create view analytics.screens_daily as
  select (at at time zone 'America/Chicago')::date as day, screen,
    count(*) as views, count(distinct user_id) as people,
    round(avg(ms) / 1000.0, 1) as avg_seconds,
    round(percentile_cont(0.5) within group (order by ms)::numeric / 1000.0, 1) as median_seconds,
    round(sum(ms) / 60000.0, 1) as total_minutes
  from public.app_events where name = 'screen'
  group by 1, 2 order by 1 desc, views desc;

create view analytics.screens_30d as
  select screen, count(*) as views, count(distinct user_id) as people,
    round(avg(ms) / 1000.0, 1) as avg_seconds, round(sum(ms) / 60000.0, 1) as total_minutes
  from public.app_events where name = 'screen' and at > now() - interval '30 days'
  group by 1 order by views desc;

-- KILN AI: requests and tokens per person, per helper, per day
create view analytics.ai_daily as
  select u.day, au.email, b.name as business, m.role, u.task, u.requests,
    u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens,
    u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_write_tokens as total_tokens
  from public.ai_person_usage u
  left join auth.users au on au.id = u.user_id
  left join public.businesses b on b.id = u.business_id
  left join public.business_members m on m.user_id = u.user_id and m.business_id = u.business_id
  order by u.day desc, total_tokens desc;

create view analytics.ai_by_person_30d as
  select au.email, b.name as business, sum(u.requests) as requests,
    sum(u.input_tokens) as input_tokens, sum(u.output_tokens) as output_tokens,
    sum(u.cache_read_tokens) as cache_read_tokens, sum(u.cache_write_tokens) as cache_write_tokens,
    jsonb_object_agg(u.task, u.requests) as requests_by_helper
  from (select user_id, business_id, task, sum(requests) as requests, sum(input_tokens) as input_tokens,
          sum(output_tokens) as output_tokens, sum(cache_read_tokens) as cache_read_tokens, sum(cache_write_tokens) as cache_write_tokens
        from public.ai_person_usage where day > current_date - 30 group by 1, 2, 3) u
  left join auth.users au on au.id = u.user_id
  left join public.businesses b on b.id = u.business_id
  group by 1, 2 order by sum(u.output_tokens) desc;

-- The job flow each week: how much moved through KILN and how long each step took
create view analytics.job_flow_weekly as
  select date_trunc('week', at at time zone 'America/Chicago')::date as week,
    count(*) filter (where name = 'job_created') as jobs_created,
    count(*) filter (where name = 'estimate_sent') as estimates_sent,
    count(*) filter (where name = 'estimate_signed') as estimates_signed,
    count(*) filter (where name = 'change_order_sent') as change_orders_sent,
    count(*) filter (where name = 'invoice_sent') as invoices_sent,
    count(*) filter (where name = 'invoice_paid') as invoices_paid,
    percentile_cont(0.5) within group (order by (props->>'hours_since_job')::numeric) filter (where name = 'invoice_sent') as median_hours_job_to_invoice,
    percentile_cont(0.5) within group (order by (props->>'hours_since_sent')::numeric) filter (where name = 'invoice_paid') as median_hours_invoice_to_paid,
    percentile_cont(0.5) within group (order by (props->>'hours_since_sent')::numeric) filter (where name = 'estimate_signed') as median_hours_estimate_to_signed,
    sum((props->>'cents')::bigint) filter (where name = 'payment') / 100.0 as paid_dollars,
    count(*) filter (where name = 'receipt_added' and props->>'scanned' = 'true') as receipts_scanned,
    count(*) filter (where name = 'receipt_added' and props->>'scanned' = 'false') as receipts_typed,
    count(*) filter (where name = 'photo_added') as photos
  from public.app_events where source = 'db'
  group by 1 order by 1 desc;

-- How customers pay (since analytics started)
create view analytics.payment_methods as
  select props->>'method' as method, (props->>'deposit')::boolean as deposit, count(*) as payments,
    sum((props->>'cents')::bigint) / 100.0 as dollars
  from public.app_events where name = 'payment'
  group by 1, 2 order by payments desc;

-- Getting started: of the accounts made, how many set up a business, made a job, sent an
-- invoice, got paid. Job steps count from when analytics started (Dec 2026).
create view analytics.getting_started as
  select count(*) as accounts,
    count(*) filter (where exists (select 1 from public.business_members m where m.user_id = u.id)) as in_a_business,
    count(*) filter (where exists (select 1 from public.business_members m join public.app_events e on e.business_id = m.business_id
      where m.user_id = u.id and m.role = 'owner' and e.name = 'job_created')) as owners_with_a_job,
    count(*) filter (where exists (select 1 from public.business_members m join public.app_events e on e.business_id = m.business_id
      where m.user_id = u.id and m.role = 'owner' and e.name = 'invoice_sent')) as owners_who_sent_an_invoice,
    count(*) filter (where exists (select 1 from public.business_members m join public.app_events e on e.business_id = m.business_id
      where m.user_id = u.id and m.role = 'owner' and e.name = 'invoice_paid')) as owners_who_got_paid
  from auth.users u;

-- Each business over the last 30 days: who's active, how much they use, and AI cost drivers
create view analytics.businesses_30d as
  select b.name as business, b.created_at::date as since,
    (select count(*) from public.business_members m where m.business_id = b.id and m.status = 'active') as people,
    (select count(distinct (e.at at time zone 'America/Chicago')::date) from public.app_events e where e.business_id = b.id and e.source = 'app' and e.at > now() - interval '30 days') as days_active,
    (select max(e.at) from public.app_events e where e.business_id = b.id and e.source = 'app') as last_seen,
    (select count(*) from public.app_events e where e.business_id = b.id and e.name = 'job_created' and e.at > now() - interval '30 days') as jobs,
    (select count(*) from public.app_events e where e.business_id = b.id and e.name = 'invoice_sent' and e.at > now() - interval '30 days') as invoices_sent,
    (select coalesce(sum(u.requests), 0) from public.ai_person_usage u where u.business_id = b.id and u.day > current_date - 30) as ai_requests,
    (select coalesce(sum(u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_write_tokens), 0) from public.ai_person_usage u where u.business_id = b.id and u.day > current_date - 30) as ai_tokens
  from public.businesses b order by last_seen desc nulls last;

-- App language and phone type of the people using KILN (last 30 days)
create view analytics.languages_30d as
  select props->>'lang' as language, platform, count(distinct user_id) as people
  from public.app_events where name = 'app_open' and at > now() - interval '30 days'
  group by 1, 2 order by people desc;

-- Screens that crashed into the error page
create view analytics.errors_daily as
  select (at at time zone 'America/Chicago')::date as day, props->>'error' as error, screen, app_version, platform,
    count(*) as times, count(distinct user_id) as people
  from public.app_events where name = 'screen_error'
  group by 1, 2, 3, 4, 5 order by 1 desc, times desc;

revoke all on all tables in schema analytics from public, anon, authenticated;
