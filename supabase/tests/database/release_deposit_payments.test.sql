begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(18);
insert into auth.users(id,email) values('31000000-0000-0000-0000-000000000001','release-owner@example.test');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select public.create_business('Release test','','{plumbing}','flat',0);
reset role;
create temp table release_fixture as select business_id as bid,'31000000-0000-0000-0000-000000000003'::uuid as job from public.business_members where user_id='31000000-0000-0000-0000-000000000001';
grant select on release_fixture to authenticated;
insert into public.customers(id,business_id,name) select '31000000-0000-0000-0000-000000000004',bid,'Customer' from release_fixture;
insert into public.jobs(id,business_id,customer_id,title) select job,bid,'31000000-0000-0000-0000-000000000004','Bathroom' from release_fixture;
insert into public.estimates(id,business_id,job_id,number,deposit_bps) select '31000000-0000-0000-0000-000000000005',bid,job,'E-REL',3000 from release_fixture;
insert into public.estimate_lines(business_id,estimate_id,description,unit,qty_hundredths,unit_cents) select bid,'31000000-0000-0000-0000-000000000005','Bathroom','flat',100,100000 from release_fixture;
update public.estimates set sent_at=now(),tax_rate_bps=0,tax_labor=false,tax_materials=false where id='31000000-0000-0000-0000-000000000005';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select public.sign_estimate(job,'Customer','test','[[[0,0],[1,1]]]') from release_fixture;
select public.create_job_payment_request('31000000-0000-0000-0000-000000000006',job,'deposit',1,'Deposit') from release_fixture;
select public.create_job_payment_request('31000000-0000-0000-0000-000000000007',job,'milestone',10000,'Rough in') from release_fixture;
select throws_ok($$select public.release_job_payment('31000000-0000-0000-0000-000000000006',null)$$,'42501',null,'the app cannot release a deposit payment');
reset role;

-- a card is tried and declined
select public.reserve_job_payment('31000000-0000-0000-0000-000000000006','card');
update public.job_payment_requests set intent_id='pi_card12345678' where id='31000000-0000-0000-0000-000000000006';
select public.record_job_payment('31000000-0000-0000-0000-000000000006','pi_card12345678',30000,'card','failed');
select throws_ok($$update public.job_payment_requests set intent_id='pi_other12345678' where id='31000000-0000-0000-0000-000000000006'$$,
  'P0001','Payment intent already bound','a bound payment still cannot be swapped for another');
select is(public.release_job_payment('31000000-0000-0000-0000-000000000006','pi_other12345678'),false,'only the payment that was canceled can be released');
select is(public.release_job_payment('31000000-0000-0000-0000-000000000006','pi_card12345678'),true,'a declined card payment is released');
select is((select intent_method from public.job_payment_requests where id='31000000-0000-0000-0000-000000000006'),null,'the deposit is no longer held to card');

-- the customer switches to Google Pay and it goes through
select lives_ok($$select public.reserve_job_payment('31000000-0000-0000-0000-000000000006','wallet')$$,'another method can be tried after a release');
update public.job_payment_requests set intent_id='pi_wallet1234567' where id='31000000-0000-0000-0000-000000000006';
select throws_ok($$select public.record_job_payment('31000000-0000-0000-0000-000000000006','pi_card12345678',30000,'card','succeeded')$$,
  'P0001','Payment does not match','the canceled card payment can no longer be credited');
select lives_ok($$select public.record_job_payment('31000000-0000-0000-0000-000000000006','pi_wallet1234567',30000,'wallet','succeeded')$$,'the new payment is recorded');
select is((select count(*)::int from public.payments where request_id='31000000-0000-0000-0000-000000000006'),1,'one payment row for the deposit');
select is((select stripe_payment_intent||'/'||method||'/'||status from public.payments where request_id='31000000-0000-0000-0000-000000000006'),
  'pi_wallet1234567/wallet/succeeded','the row now points at the payment that went through');
select throws_ok($$select public.release_job_payment('31000000-0000-0000-0000-000000000006','pi_wallet1234567')$$,'P0001','Payment already started','a paid deposit cannot be released');

-- a second deposit try that never reached Stripe can be released too
select public.reserve_job_payment('31000000-0000-0000-0000-000000000007','bank');
select is(public.release_job_payment('31000000-0000-0000-0000-000000000007',null),true,'an unbound try is released');
select is((select intent_method is null and reserved_at is null from public.job_payment_requests where id='31000000-0000-0000-0000-000000000007'),true,'nothing is held after it');

-- a declined card, then the customer pays cash
select public.reserve_job_payment('31000000-0000-0000-0000-000000000007','card');
update public.job_payment_requests set intent_id='pi_cashafter1234' where id='31000000-0000-0000-0000-000000000007';
select public.record_job_payment('31000000-0000-0000-0000-000000000007','pi_cashafter1234',10000,'card','failed');
select public.release_job_payment('31000000-0000-0000-0000-000000000007','pi_cashafter1234');
set local role authenticated;
select lives_ok($$select public.record_job_cash('31000000-0000-0000-0000-000000000007')$$,'cash can be recorded after a declined card');
select lives_ok($$select public.record_job_cash('31000000-0000-0000-0000-000000000007')$$,'recording it twice is harmless');
reset role;
select is((select method||'/'||status||'/'||amount_cents||'/'||coalesce(stripe_payment_intent,'none') from public.payments where request_id='31000000-0000-0000-0000-000000000007'),
  'cash/succeeded/10000/none','one cash payment replaces the failed try');
select is((select count(*)::int from public.app_events e, release_fixture where e.business_id=bid and e.name='payment'),2,'usage reports count money that arrived, not failed tries');
select is((select bool_and((props->>'deposit')::boolean) from public.app_events e, release_fixture where e.business_id=bid and e.name='payment'),true,'and know a deposit');
select * from finish();
rollback;
