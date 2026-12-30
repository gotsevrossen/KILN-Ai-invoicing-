-- Subscriptions, ready for launch (Dec 30). Switched on separately with scripts/enable-subscriptions.sql.
--   * renews: false once the owner cancels in the store, so KILN says "Ends" instead of "Renews".
--   * is_sandbox: a store test purchase. Apple's reviewers buy with these, so they count; they run out
--     on their own within hours or days and can be left out of reports.
--   * Free time KILN gave (store 'kiln') isn't ended early by a store that knows of no purchase.

alter table public.business_subscriptions add column renews boolean, add column is_sandbox boolean not null default false;

drop function public.save_business_subscription(uuid, text, text, text, timestamptz);
create function public.save_business_subscription(p_business uuid, p_status text, p_store text, p_product text, p_expires timestamptz,
  p_renews boolean default null, p_sandbox boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('trial', 'active', 'grace', 'expired') then
    raise exception using errcode = '23514', message = 'invalid status';
  end if;
  if not exists (select 1 from public.businesses where id = p_business) then
    raise exception using errcode = 'P0002', message = 'unknown business';
  end if;
  insert into public.business_subscriptions as s (business_id, status, store, product_id, expires_at, team_limit, renews, is_sandbox, updated_at)
    values (p_business, p_status, p_store, p_product, p_expires, public.team_limit_for(p_product), p_renews, coalesce(p_sandbox, false), now())
    on conflict (business_id) do update set status = excluded.status, store = excluded.store, product_id = excluded.product_id,
      expires_at = excluded.expires_at, team_limit = excluded.team_limit, renews = excluded.renews, is_sandbox = excluded.is_sandbox, updated_at = now()
    where excluded.status in ('trial', 'active', 'grace')
      or not (s.status = 'comped' or (s.store = 'kiln' and s.expires_at > now()));
end $$;
revoke all on function public.save_business_subscription(uuid, text, text, text, timestamptz, boolean, boolean) from public, anon, authenticated;
grant execute on function public.save_business_subscription(uuid, text, text, text, timestamptz, boolean, boolean) to service_role;

create or replace function public.my_subscription() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m record; s record;
begin
  select bm.business_id, bm.role into m from public.business_members bm
    where bm.user_id = (select auth.uid()) and bm.status = 'active' order by bm.created_at limit 1;
  if m.business_id is null then raise exception using errcode = '42501', message = 'no business'; end if;
  select * into s from public.business_subscriptions where business_id = m.business_id;
  return jsonb_build_object(
    'businessId', m.business_id, 'enforced', public.subscriptions_enforced(),
    'hasAccess', public.business_has_access(m.business_id),
    'canWrite', public.member_can_write(m.business_id, (select auth.uid())),
    'status', s.status, 'store', s.store, 'productId', s.product_id, 'expiresAt', s.expires_at, 'renews', s.renews,
    'teamLimit', s.team_limit, 'teamSize', public.business_team_size(m.business_id),
    'overLimitSince', s.over_limit_since, 'role', m.role);
end $$;

-- Sending an estimate is new work too (it's an update, which the other checks don't see).
create trigger require_subscription_to_send before update of sent_at on public.estimates
  for each row when (old.sent_at is null and new.sent_at is not null) execute function public.require_subscription();
