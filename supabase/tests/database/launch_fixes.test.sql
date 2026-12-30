-- Fixes from the pre-launch review (migrations 20261230120000 and 20261230130000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to "$user", public, extensions;
select no_plan();

insert into auth.users(id,email) values
 ('d1111111-1111-1111-1111-11111111111a','owner@launch.test'),
 ('d1111111-1111-1111-1111-11111111111c','crew@launch.test'),
 ('d1111111-1111-1111-1111-11111111111e','outsider@launch.test');
insert into public.businesses(id,name,alternative_methods) values
 ('d2222222-2222-2222-2222-22222222222a','Launch A','{"cash":""}'), ('d2222222-2222-2222-2222-22222222222b','Launch B','{"cash":""}');
insert into public.business_members(business_id,user_id,role,status) values
 ('d2222222-2222-2222-2222-22222222222a','d1111111-1111-1111-1111-11111111111a','owner','active'),
 ('d2222222-2222-2222-2222-22222222222a','d1111111-1111-1111-1111-11111111111c','crew','active'),
 ('d2222222-2222-2222-2222-22222222222b','d1111111-1111-1111-1111-11111111111e','owner','active');
insert into public.operations_workers(id,business_id,name,loaded_rate_cents) values ('d7777777-7777-7777-7777-77777777777c','d2222222-2222-2222-2222-22222222222a','Cam',0);
insert into public.team_worker_accounts(business_id,user_id,worker_id) values ('d2222222-2222-2222-2222-22222222222a','d1111111-1111-1111-1111-11111111111c','d7777777-7777-7777-7777-77777777777c');
insert into public.customers(id,business_id,name) values ('d3333333-3333-3333-3333-33333333333a','d2222222-2222-2222-2222-22222222222a','Lee');
insert into public.jobs(id,business_id,customer_id,title) select ('d4444444-4444-4444-4444-44444444444'||n)::uuid,'d2222222-2222-2222-2222-22222222222a','d3333333-3333-3333-3333-33333333333a','Launch job '||n
  from unnest(array['1','2','3','4','5']) n;
create function pg_temp.as_user(uid uuid) returns void language sql as $$
 select set_config('role','authenticated',true),set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
$$;
create function pg_temp.invoice(n text, job text) returns void language sql as $$
 insert into public.invoices(id,business_id,job_id,number) values (('d6666666-6666-6666-6666-66666666666'||job)::uuid,'d2222222-2222-2222-2222-22222222222a',('d4444444-4444-4444-4444-44444444444'||job)::uuid,n);
$$;
create function pg_temp.number_of(job text) returns text language sql as $$
 select number from public.invoices where job_id = ('d4444444-4444-4444-4444-44444444444'||job)::uuid;
$$;

-- numbers
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
select pg_temp.invoice('1001','1'); select pg_temp.invoice('1002','2'); select pg_temp.invoice('1003','3');
select is(pg_temp.number_of('3'),'1003','numbers the phone got right are kept');
delete from public.jobs where id = 'd4444444-4444-4444-4444-444444444443';
select lives_ok($$select pg_temp.invoice('1003','4')$$,'a phone that counts its invoices can still save');
select is(pg_temp.number_of('4'),'1004','a removed invoice''s number is never used again');
select lives_ok($$insert into public.invoices(id,business_id,job_id,number) values ('d6666666-6666-6666-6666-666666666664','d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444444','1003') on conflict (id) do nothing$$,'sending the same invoice again is harmless');
select is((select count(*)::int from public.invoices where business_id = 'd2222222-2222-2222-2222-22222222222a'),3,'and makes no second one');
insert into public.estimates(business_id,job_id,number) values ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444441','E-1001'),('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444442','E-1001');
select is((select array_agg(number order by number) from public.estimates where business_id = 'd2222222-2222-2222-2222-22222222222a'),array['E-1001','E-1002'],'two estimates never share a number');
insert into public.estimates(business_id,job_id,number,deposit_bps) values ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444442','E-1001',5000)
  on conflict (job_id) do update set number = excluded.number, deposit_bps = excluded.deposit_bps;
select is((select number||'/'||deposit_bps from public.estimates where job_id = 'd4444444-4444-4444-4444-444444444442'),'E-1002/5000','saving a draft again keeps its number');
insert into public.change_orders(business_id,job_id,number,description,amount_cents,base_cents) values
 ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444441',1,'One',100,0),('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444441',1,'Two',100,0);
select is((select array_agg(number order by number) from public.change_orders where job_id = 'd4444444-4444-4444-4444-444444444441'),array[1,2],'two people can write a change order at once');
select throws_ok($$select * from public.document_counters$$,'42501',null,'the counters are server only');

-- crew saves
reset role;
insert into public.team_job_assignments(business_id,job_id,user_id) values ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444441','d1111111-1111-1111-1111-11111111111c');
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111c');
select lives_ok($$select public.team_log_hours('d8888888-8888-8888-8888-888888888881','d4444444-4444-4444-4444-444444444441',150,'',current_date-3)$$,'crew hours carry their day');
select public.team_log_hours('d8888888-8888-8888-8888-888888888882','d4444444-4444-4444-4444-444444444441',100,'','2001-01-01');
select public.team_add_note('d8888888-8888-8888-8888-888888888883','d4444444-4444-4444-4444-444444444441','Shutoff is stuck');
reset role;
select is((select worked_on from public.time_entries where id = 'd8888888-8888-8888-8888-888888888881'),current_date-3,'the day worked is kept');
select is((select worked_on from public.time_entries where id = 'd8888888-8888-8888-8888-888888888882'),current_date,'an impossible day becomes today');

-- hours can be fixed until the invoice is sent, and a prepaid invoice is paid once sent
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
delete from public.time_entries where id = 'd8888888-8888-8888-8888-888888888882';
select is((select count(*)::int from public.time_entries where id = 'd8888888-8888-8888-8888-888888888882'),0,'the owner can remove hours');
reset role;
insert into public.payments(business_id,job_id,amount_cents,method,status) values ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444441',5000,'cash','succeeded');
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
create function pg_temp.send(job text, cents int) returns void language sql as $$
 select public.send_invoice(('d6666666-6666-6666-6666-66666666666'||job)::uuid, jsonb_build_array(jsonb_build_object('kind','labor','description','Work','qty_hundredths',100,'unit_cents',cents,'unit','flat')),
  '{"materials_mode":"items","show_location":false,"tax_rate_bps":0,"tax_labor":false,"tax_materials":false,"excluded_scope":[],"due_days":15,"issued_on":"2026-12-30"}');
$$;
select pg_temp.send('1',5000); select pg_temp.send('2',5000);
select ok((select paid_at is not null from public.invoices where id = 'd6666666-6666-6666-6666-666666666661'),'an invoice the deposit covers is paid when it''s sent');
select ok((select paid_at is null from public.invoices where id = 'd6666666-6666-6666-6666-666666666662'),'one with a balance is not');
select throws_ok($$delete from public.time_entries where id = 'd8888888-8888-8888-8888-888888888881'$$,'P0001',null,'hours on a sent invoice stay');
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111c');
select lives_ok($$select public.team_add_note('d8888888-8888-8888-8888-888888888883','d4444444-4444-4444-4444-444444444441','Shutoff is stuck')$$,'a note that was saved answers "saved" after the job closed');
select throws_ok($$select public.team_add_note('d8888888-8888-8888-8888-888888888884','d4444444-4444-4444-4444-444444444441','New note')$$,'42501',null,'a new one is refused');

-- changing a declined estimate
reset role;
insert into public.estimates(id,business_id,job_id,number) values ('d5555555-5555-5555-5555-555555555555','d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-444444444445','E-1003');
insert into public.estimate_lines(id,business_id,estimate_id,description,unit,qty_hundredths,unit_cents) values ('d9999999-9999-9999-9999-999999999995','d2222222-2222-2222-2222-22222222222a','d5555555-5555-5555-5555-555555555555','Deck','flat',100,90000);
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
update public.estimates set sent_at = now(), tax_rate_bps = 0, tax_labor = false, tax_materials = false where id = 'd5555555-5555-5555-5555-555555555555';
select public.prepare_estimate_access('d4444444-4444-4444-4444-444444444445',repeat('a',64));
reset role;
select ok((public.view_estimate_access(repeat('a',64)))->'deposit' = 'null'::jsonb,'the link says no deposit was paid');
update public.estimates set declined_at = now() where id = 'd5555555-5555-5555-5555-555555555555';
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111e');
select throws_ok($$select public.revise_estimate('d4444444-4444-4444-4444-444444444445')$$,'42501',null,'another business can''t reopen it');
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
select throws_ok($$update public.estimates set sent_at = null where id = 'd5555555-5555-5555-5555-555555555555'$$,'P0001',null,'a sent estimate can''t be reopened directly');
select lives_ok($$select public.revise_estimate('d4444444-4444-4444-4444-444444444445')$$,'the owner can change a declined estimate');
select lives_ok($$update public.estimate_lines set unit_cents = 80000 where id = 'd9999999-9999-9999-9999-999999999995'$$,'its lines can be edited again');
reset role;
select throws_ok(format($$select public.view_estimate_access(%L)$$,repeat('a',64)),'P0001','not found','the old link stops working');
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
update public.estimates set sent_at = now(), tax_rate_bps = 0, tax_labor = false, tax_materials = false where id = 'd5555555-5555-5555-5555-555555555555';
select public.sign_estimate('d4444444-4444-4444-4444-444444444445','Lee','test','[[[0,0],[1,1]]]');
select throws_ok($$select public.revise_estimate('d4444444-4444-4444-4444-444444444445')$$,'P0001',null,'a signed one can''t');

select throws_ok($$select public.decline_estimate('d4444444-4444-4444-4444-444444444445')$$,'P0001',null,'nor be declined after signing');
-- declined on the owner's phone: recorded once, and only by the business
reset role;
insert into public.jobs(id,business_id,customer_id,title,address,pricing) select 'd4444444-4444-4444-4444-4444444444d1',business_id,customer_id,'Declined','1 St',pricing from public.jobs where id = 'd4444444-4444-4444-4444-444444444445';
insert into public.estimates(id,business_id,job_id,number) values ('d5555555-5555-5555-5555-5555555555d1','d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-4444444444d1','E-D1');
insert into public.estimate_lines(business_id,estimate_id,description,unit,qty_hundredths,unit_cents) values ('d2222222-2222-2222-2222-22222222222a','d5555555-5555-5555-5555-5555555555d1','Deck','flat',100,90000);
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
update public.estimates set sent_at = now(), tax_rate_bps = 0, tax_labor = false, tax_materials = false where id = 'd5555555-5555-5555-5555-5555555555d1';
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111e');
select throws_ok($$select public.decline_estimate('d4444444-4444-4444-4444-4444444444d1')$$,'42501',null,'another business can''t decline it');
select pg_temp.as_user('d1111111-1111-1111-1111-11111111111a');
select lives_ok($$select public.decline_estimate('d4444444-4444-4444-4444-4444444444d1')$$,'the owner records a decline');
reset role;
select isnt((select declined_at from public.estimates where id = 'd5555555-5555-5555-5555-5555555555d1'),null,'and it is saved');

-- a receipt shared by two jobs: job 2 is paid and removed, job 4 keeps its cost and tax
reset role;
insert into public.receipts(id,business_id,store,tax_cents) values ('da000000-0000-0000-0000-000000000001','d2222222-2222-2222-2222-22222222222a','Store',1500);
insert into public.receipt_items(id,business_id,receipt_id,line,name,cost_cents,assignment) values
 ('da000000-0000-0000-0000-000000000011','d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000001',1,'Mine',5000,'jobs'),
 ('da000000-0000-0000-0000-000000000012','d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000001',2,'Theirs',4000,'jobs'),
 ('da000000-0000-0000-0000-000000000013','d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000001',3,'Split',6000,'jobs');
insert into public.receipt_item_jobs(business_id,receipt_item_id,job_id,weight) values
 ('d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000011','d4444444-4444-4444-4444-444444444442',1),
 ('d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000012','d4444444-4444-4444-4444-444444444444',1),
 ('d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000013','d4444444-4444-4444-4444-444444444442',2),
 ('d2222222-2222-2222-2222-22222222222a','da000000-0000-0000-0000-000000000013','d4444444-4444-4444-4444-444444444444',1);
update public.invoices set paid_at = now() - interval '40 days' where id = 'd6666666-6666-6666-6666-666666666662';
update public.jobs set removal_warned_at = now() - interval '2 days', documents_choice = 'discard' where id = 'd4444444-4444-4444-4444-444444444442';
select lives_ok($$select public.purge_job('d4444444-4444-4444-4444-444444444442')$$,'the paid job is removed');
select is((select array_agg(cost_cents order by line) from public.receipt_items where receipt_id = 'da000000-0000-0000-0000-000000000001'),array[4000,2000],'the other job keeps only its share of the split item');
select is((select tax_cents from public.receipts where id = 'da000000-0000-0000-0000-000000000001'),600,'and only its share of the tax');

-- email limit
insert into public.invoice_email_deliveries(id,invoice_id,created_at) select gen_random_uuid(),'d6666666-6666-6666-6666-666666666661',now()-interval '1 hour' from generate_series(1,59);
select lives_ok($$select public.reserve_invoice_email('d6666666-6666-6666-6666-666666666661',gen_random_uuid())$$,'a business can send 60 emails a day');
update public.invoice_email_deliveries set created_at = created_at - interval '1 minute';
select throws_ok($$select public.reserve_invoice_email('d6666666-6666-6666-6666-666666666661',gen_random_uuid())$$,'PT429','daily email limit','and no more');

-- subscriptions: KILN's own free month isn't cut short by a store with nothing on file
insert into public.business_subscriptions(business_id,status,store,expires_at) values ('d2222222-2222-2222-2222-22222222222a','trial','kiln',now()+interval '30 days')
  on conflict (business_id) do update set status = 'trial', store = 'kiln', expires_at = excluded.expires_at;
select public.save_business_subscription('d2222222-2222-2222-2222-22222222222a','expired',null,null,null);
select is((select status from public.business_subscriptions where business_id = 'd2222222-2222-2222-2222-22222222222a'),'trial','the free month stays');
select public.save_business_subscription('d2222222-2222-2222-2222-22222222222a','active','apple','kiln_team_1_3',now()+interval '20 days',false,true);
select is((select status||store||renews||is_sandbox from public.business_subscriptions where business_id = 'd2222222-2222-2222-2222-22222222222a'),'activeapplefalsetrue','a purchase replaces it');

-- credits on a job whose estimate was skipped
insert into public.jobs(id,business_id,customer_id,title) select 'd4444444-4444-4444-4444-4444444444c1',business_id,customer_id,'No estimate' from public.jobs where id='d4444444-4444-4444-4444-444444444444';
select lives_ok($$insert into public.change_orders(business_id,job_id,number,description,amount_cents,base_cents) values ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-4444444444c1',1,'Less work',-5000,50000)$$,'a credit works without a signed estimate');
select throws_ok($$insert into public.change_orders(business_id,job_id,number,description,amount_cents,base_cents) values ('d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-4444444444c1',2,'Too much',-60000,50000)$$,'P0001',null,'but never more than the work so far');

-- an old estimate can't be signed after the final invoice
set local session_replication_role = replica;
insert into public.jobs(id,business_id,customer_id,title) select 'd4444444-4444-4444-4444-4444444444e9',business_id,customer_id,'Invoiced first' from public.jobs where id='d4444444-4444-4444-4444-444444444444';
insert into public.estimates(id,business_id,job_id,number,sent_at) values ('d5555555-5555-5555-5555-5555555555e9','d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-4444444444e9','E-9901',now());
insert into public.invoices(id,business_id,job_id,number,sent_at) values ('d6666666-6666-6666-6666-6666666666e9','d2222222-2222-2222-2222-22222222222a','d4444444-4444-4444-4444-4444444444e9','9901',now());
set local session_replication_role = origin;
select throws_ok($$update public.estimates set signed_at=now() where id='d5555555-5555-5555-5555-5555555555e9'$$,'P0001','invoice already sent','an estimate closes when the final invoice is sent');
select lives_ok($$update public.estimates set declined_at=now() where id='d5555555-5555-5555-5555-5555555555e9'$$,'but it can still be marked declined');

select * from finish();
rollback;
