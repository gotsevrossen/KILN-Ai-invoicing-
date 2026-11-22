-- Language files: a public, read-only folder. Anyone can download a file; nobody signed in
-- (or not) can add, change or delete one through the app's keys. Touches only this bucket's rows.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to "$user", public, extensions;
select no_plan();

select is((select public from storage.buckets where id = 'app-languages'), true, 'the language folder is public');
select is((select file_size_limit from storage.buckets where id = 'app-languages'), 300000::bigint, 'a language file is at most 300000 bytes');
select is((select allowed_mime_types from storage.buckets where id = 'app-languages'), array['application/json'], 'only JSON files');
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and (qual ilike '%app-languages%' or with_check ilike '%app-languages%')),
  0, 'no storage rule mentions the language folder');

insert into auth.users(id,email) values ('a8111111-1111-1111-1111-11111111111a','lang-owner@team.test');
insert into public.businesses(id,name) values ('a8222222-2222-2222-2222-22222222222a','Lang Co');
insert into public.business_members(business_id,user_id,role,status)
  values ('a8222222-2222-2222-2222-22222222222a','a8111111-1111-1111-1111-11111111111a','owner','active');

-- a file put there by the server side (not the app's keys)
insert into storage.objects(bucket_id, name, owner) values ('app-languages', 'test-fr.json', null);

-- not signed in
set local role anon;
select throws_ok($$insert into storage.objects(bucket_id, name) values ('app-languages','anon.json')$$, '42501', null, 'not signed in: can''t add a language file');
select is((select count(*)::int from storage.objects where bucket_id = 'app-languages' and name = 'test-fr.json'), 0, 'not signed in: no storage listing');

-- an owner
reset role;
select set_config('role','authenticated',true), set_config('request.jwt.claims','{"sub":"a8111111-1111-1111-1111-11111111111a","role":"authenticated"}',true);
select throws_ok($$insert into storage.objects(bucket_id, name) values ('app-languages','owner.json')$$, '42501', null, 'an owner can''t add a language file');
with u as (update storage.objects set name = 'changed.json' where bucket_id = 'app-languages' and name = 'test-fr.json' returning 1)
select is((select count(*)::int from u), 0, 'an owner can''t change a language file');
-- Storage refuses direct deletes outright; either way nothing is removed.
select throws_ok($$delete from storage.objects where bucket_id = 'app-languages' and name = 'test-fr.json'$$, null, null, 'an owner can''t delete a language file');

reset role;
select is((select count(*)::int from storage.objects where bucket_id = 'app-languages' and name = 'test-fr.json'), 1, 'the file is still there');

select * from finish();
rollback;
