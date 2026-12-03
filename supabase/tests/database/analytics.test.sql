-- Usage analytics: what the app may add, that nobody reads it through the API, the milestones the
-- database records itself, AI tokens per person, and the 13-month cleanup.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to "$user", public, extensions;
select no_plan();

insert into auth.users(id,email) values
 ('b8111111-1111-1111-1111-11111111111a','stats-owner@team.test'),
 ('b8111111-1111-1111-1111-11111111111b','stats-crew@team.test');
insert into public.businesses(id,name) values ('b8222222-2222-2222-2222-22222222222a','Stats Co');
insert into public.business_members(business_id,user_id,role,status) values
 ('b8222222-2222-2222-2222-22222222222a','b8111111-1111-1111-1111-11111111111a','owner','active'),
 ('b8222222-2222-2222-2222-22222222222a','b8111111-1111-1111-1111-11111111111b','crew','active');

create function pg_temp.as_user(uid uuid) returns void language sql as $$
 select set_config('role','authenticated',true),set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
$$;
create function pg_temp.events(p_user uuid) returns integer language sql as $$
 select count(*)::int from public.app_events where user_id = p_user;
$$;

-- ---------------------------------------------------------------- from the app

select pg_temp.as_user('b8111111-1111-1111-1111-11111111111a');
select is(public.track_app_events($$[
  {"name":"screen","screen":"job/[id]/invoice","ms":4200,"at":"2026-01-01T00:00:00Z"},
  {"name":"app_open","at":"not a time","props":{"lang":"fr"}},
  {"name":"screen_error","screen":"jobs","props":{"error":"TypeError"}},
  {"name":"drop_table","screen":"jobs"},
  {"name":"screen","screen":"job/8c1d 4e Jane Smith","ms":100},
  {"name":"screen","screen":"jobs","ms":1000,"props":"not an object"},
  "not an event"
]$$::jsonb,'ios','1.0.0'),4,'only known events with a page pattern are saved; the rest are skipped');
select throws_ok($$select * from public.app_events$$,'42501',null,'nobody reads events through the API');
select throws_ok($$insert into public.app_events(source,name) values ('app','screen')$$,'42501',null,'nobody writes events directly');
select throws_ok($$select public.track_app_events((select jsonb_agg('{"name":"app_open"}'::jsonb) from generate_series(1,51)),'ios','1')$$,
 '22023',null,'at most 50 events at a time');
select throws_ok($$select * from analytics.active_daily$$,'42501',null,'the reports aren''t reachable from the app');

reset role;
select is(pg_temp.events('b8111111-1111-1111-1111-11111111111a'),4,'the owner''s events are saved');
select is((select role from public.app_events where user_id='b8111111-1111-1111-1111-11111111111a' limit 1),'owner','with their role');
select is((select business_id from public.app_events where user_id='b8111111-1111-1111-1111-11111111111a' limit 1),
 'b8222222-2222-2222-2222-22222222222a'::uuid,'and their business');
select ok((select at > now() - interval '1 minute' from public.app_events where screen='job/[id]/invoice' and user_id='b8111111-1111-1111-1111-11111111111a'),
 'a phone time older than a week is replaced with the server''s');
select ok((select at > now() - interval '1 minute' from public.app_events where name='app_open' and user_id='b8111111-1111-1111-1111-11111111111a'),
 'an unreadable time is replaced too');
select is((select screen from public.app_events where name='screen_error'),'jobs','an error keeps the page it happened on');
select is((select platform from public.app_events where name='app_open' and user_id='b8111111-1111-1111-1111-11111111111a'),'ios','and the phone type');

-- each person has a daily cap
insert into public.app_events(user_id,business_id,source,name,at)
  select 'b8111111-1111-1111-1111-11111111111b','b8222222-2222-2222-2222-22222222222a','app','app_open',now() from generate_series(1,2999);
select pg_temp.as_user('b8111111-1111-1111-1111-11111111111b');
select is(public.track_app_events('[{"name":"app_open"},{"name":"app_open"}]','android','1.0.0'),1,'past 3,000 events a day, the rest are dropped');
select is(public.track_app_events('[{"name":"app_open"}]','android','1.0.0'),0,'and nothing more that day');

reset role;
select set_config('request.jwt.claims','',true);
set local role anon;
select throws_ok($$select public.track_app_events('[{"name":"app_open"}]','web','1')$$,'42501',null,'signed out, nothing can be added');

-- ---------------------------------------------------------------- milestones

reset role;
select set_config('request.jwt.claims',json_build_object('sub','b8111111-1111-1111-1111-11111111111a','role','authenticated')::text,true);
insert into public.customers(id,business_id,name) values ('b8333333-3333-3333-3333-33333333333a','b8222222-2222-2222-2222-22222222222a','Stats Customer');
insert into public.jobs(id,business_id,customer_id,title,created_at) values
 ('b8444444-4444-4444-4444-44444444444a','b8222222-2222-2222-2222-22222222222a','b8333333-3333-3333-3333-33333333333a','Stats job',now() - interval '48 hours');
select is((select count(*)::int from public.app_events where name='job_created' and business_id='b8222222-2222-2222-2222-22222222222a'),1,'a new job is recorded');
select is((select user_id from public.app_events where name='job_created' and business_id='b8222222-2222-2222-2222-22222222222a'),
 'b8111111-1111-1111-1111-11111111111a'::uuid,'with who made it');

insert into public.invoices(id,business_id,job_id,number) values
 ('b8555555-5555-5555-5555-55555555555a','b8222222-2222-2222-2222-22222222222a','b8444444-4444-4444-4444-44444444444a','STATS-1');
select is((select count(*)::int from public.app_events where name='invoice_sent' and business_id='b8222222-2222-2222-2222-22222222222a'),0,'a draft invoice isn''t a sent one');
insert into public.invoice_lines(business_id,invoice_id,description,kind,qty_hundredths,unit_cents) values
 ('b8222222-2222-2222-2222-22222222222a','b8555555-5555-5555-5555-55555555555a','Work','labor',100,5000);
update public.businesses set alternative_methods='{"cash":""}' where id='b8222222-2222-2222-2222-22222222222a';
update public.invoices set sent_at=now(),tax_rate_bps=0,tax_labor=false,tax_materials=false,issued_on=current_date,due_days=0
 where id='b8555555-5555-5555-5555-55555555555a';
select is((select (props->>'hours_since_job')::numeric from public.app_events where name='invoice_sent' and business_id='b8222222-2222-2222-2222-22222222222a'),
 48.0,'sending records how long after the job was made');

-- ---------------------------------------------------------------- AI tokens

select pg_temp.as_user('b8111111-1111-1111-1111-11111111111a');
select public.use_ai_quota_for('scope');
select throws_ok($$select public.record_ai_tokens('b8111111-1111-1111-1111-11111111111a','scope',1,1,1,1)$$,'42501',null,'only the server saves token counts');
reset role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
set local role service_role;
select public.record_ai_tokens('b8111111-1111-1111-1111-11111111111a','scope',1200,300,5000,-7);
select public.record_ai_tokens('b8111111-1111-1111-1111-11111111111a','scope',99999999,0,0,0);
reset role;
select is((select array[input_tokens,output_tokens,cache_read_tokens,cache_write_tokens] from public.ai_person_usage
  where user_id='b8111111-1111-1111-1111-11111111111a' and task='scope'),array[1001200,300,5000,0]::bigint[],
 'tokens add up per person and helper; a negative or huge count can''t skew them');

-- ---------------------------------------------------------------- 13 months

insert into public.app_events(user_id,business_id,source,name,at) values
 ('b8111111-1111-1111-1111-11111111111a','b8222222-2222-2222-2222-22222222222a','app','app_open',now() - interval '14 months');
set local role service_role;
select ok(public.purge_old_app_events() >= 1,'events older than 13 months are removed');
reset role;
select is((select count(*)::int from public.app_events where at < now() - interval '13 months'),0,'none are left');

-- deleting a login takes its events with it
delete from auth.users where id='b8111111-1111-1111-1111-11111111111b';
select is(pg_temp.events('b8111111-1111-1111-1111-11111111111b'),0,'a deleted account''s events go too');

select * from finish();
rollback;
