-- Turns on KILN's paywall. Run once in the hosted SQL editor, only after a test purchase has unlocked
-- KILN on a real phone (docs/app-store-launch.md, step 8).
--
-- Everyone who already uses KILN keeps full access for 30 more days (they see "Free trial, ends <date>"),
-- then subscribes like everyone else. New businesses start the store's 14-day free trial.
-- To switch the paywall off again:
--   create or replace function public.subscriptions_enforced() returns boolean
--   language sql stable set search_path = '' as $$ select false $$;

begin;

insert into public.business_subscriptions as s (business_id, status, store, expires_at)
  select id, 'trial', 'kiln', now() + interval '30 days' from public.businesses
  on conflict (business_id) do update set status = 'trial', store = 'kiln', expires_at = excluded.expires_at,
    product_id = null, team_limit = null, renews = true, is_sandbox = false, updated_at = now()
  -- also anyone whose TestFlight purchase ran out; a real plan bought in the store stays
  where s.status in ('comped', 'expired') or s.is_sandbox;

create or replace function public.subscriptions_enforced() returns boolean
language sql stable set search_path = '' as $$ select true $$;

commit;
