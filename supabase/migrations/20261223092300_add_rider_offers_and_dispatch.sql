-- Rider offers & atomic dispatch assignment.
-- Strict lock order inside accept_rider_offer: orders -> rider_offers -> riders
-- to eliminate deadlocks under high concurrency.

create table public.rider_offers (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  rider_id uuid not null references public.riders(user_id) on delete cascade,
  status text not null default 'OFFERED'
    check (status in ('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED')),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  constraint rider_offers_unique_order_rider unique (order_id, rider_id)
);

-- Guarantees at most one open offer per order even under parallel dispatch workers.
create unique index rider_offers_one_active_per_order_idx
  on public.rider_offers (order_id)
  where status = 'OFFERED';

create index rider_offers_rider_status_expires_idx
  on public.rider_offers (rider_id, status, expires_at desc);

alter table public.rider_offers enable row level security;
revoke all on table public.rider_offers from anon, authenticated;
grant select on table public.rider_offers to authenticated;
grant select, insert, update on table public.rider_offers to service_role;

create policy rider_offers_read_self_or_admin
  on public.rider_offers
  for select
  to authenticated
  using (
    rider_id = (select auth.uid())
    or exists (
      select 1
      from public.users as actor
      where actor.id = (select auth.uid())
        and actor.role = 'admin'
    )
  );

create or replace function public.create_rider_offer(
  p_order_id uuid,
  p_rider_id uuid,
  p_ttl_seconds integer default 30
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_rider public.riders%rowtype;
  v_offer_id uuid;
  v_expires_at timestamptz;
begin
  if p_order_id is null or p_rider_id is null or p_ttl_seconds is null or p_ttl_seconds < 1 then
    return jsonb_build_object('error', 'INVALID_OFFER');
  end if;

  -- Lock order: orders -> riders
  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('error', 'ORDER_NOT_FOUND');
  end if;

  if v_order.status <> 'READY' or v_order.assigned_rider_id is not null then
    return jsonb_build_object('error', 'ORDER_NOT_DISPATCHABLE');
  end if;

  if exists (
    select 1
    from public.rider_offers
    where order_id = p_order_id
      and status = 'OFFERED'
      and expires_at > now()
  ) then
    return jsonb_build_object('error', 'ORDER_ALREADY_OFFERED');
  end if;

  select *
  into v_rider
  from public.riders
  where user_id = p_rider_id
  for update;

  if not found then
    return jsonb_build_object('error', 'RIDER_NOT_FOUND');
  end if;

  if v_rider.active_orders >= v_rider.capacity then
    return jsonb_build_object('error', 'RIDER_AT_CAPACITY');
  end if;

  v_expires_at := now() + make_interval(secs => p_ttl_seconds);

  insert into public.rider_offers (order_id, rider_id, status, expires_at)
  values (p_order_id, p_rider_id, 'OFFERED', v_expires_at)
  on conflict do nothing
  returning id into v_offer_id;

  if v_offer_id is null then
    return jsonb_build_object('error', 'OFFER_CONFLICT');
  end if;

  return jsonb_build_object(
    'offer', jsonb_build_object(
      'offer_id', v_offer_id,
      'order_id', p_order_id,
      'rider_id', p_rider_id,
      'expires_at', v_expires_at
    )
  );
end;
$function$;

create or replace function public.accept_rider_offer(
  p_rider_id uuid,
  p_offer_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_offer public.rider_offers%rowtype;
  v_rider public.riders%rowtype;
begin
  if p_rider_id is null or p_offer_id is null then
    return jsonb_build_object('error', 'OFFER_NOT_FOUND');
  end if;

  -- Lookup order_id without locking first so we always lock orders -> rider_offers -> riders.
  select order_id
  into v_order_id
  from public.rider_offers
  where id = p_offer_id
    and rider_id = p_rider_id;

  if not found then
    return jsonb_build_object('error', 'OFFER_NOT_FOUND');
  end if;

  select *
  into v_order
  from public.orders
  where id = v_order_id
  for update;

  select *
  into v_offer
  from public.rider_offers
  where id = p_offer_id
    and rider_id = p_rider_id
  for update;

  if not found then
    return jsonb_build_object('error', 'OFFER_NOT_FOUND');
  end if;

  if v_offer.status <> 'OFFERED' then
    return jsonb_build_object('error', 'OFFER_NOT_ACTIVE');
  end if;

  -- Reject late accepts inside Postgres even if the timeout worker is behind.
  if v_offer.expires_at <= now() then
    update public.rider_offers
    set status = 'EXPIRED',
        responded_at = now()
    where id = p_offer_id
      and status = 'OFFERED';
    return jsonb_build_object('error', 'OFFER_EXPIRED');
  end if;

  if v_order.status <> 'READY' or v_order.assigned_rider_id is not null then
    return jsonb_build_object('error', 'ORDER_ALREADY_ASSIGNED');
  end if;

  select *
  into v_rider
  from public.riders
  where user_id = p_rider_id
  for update;

  if not found or v_rider.active_orders >= v_rider.capacity then
    return jsonb_build_object('error', 'RIDER_AT_CAPACITY');
  end if;

  update public.rider_offers
  set status = 'ACCEPTED',
      responded_at = now()
  where id = p_offer_id;

  update public.orders
  set assigned_rider_id = p_rider_id,
      updated_at = now()
  where id = v_order_id;

  update public.riders
  set active_orders = active_orders + 1
  where user_id = p_rider_id;

  return jsonb_build_object(
    'assigned', true,
    'order_id', v_order_id,
    'offer_id', p_offer_id,
    'rider_id', p_rider_id
  );
end;
$function$;

create or replace function public.expire_rider_offer(
  p_offer_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_offer public.rider_offers%rowtype;
begin
  update public.rider_offers
  set status = 'EXPIRED',
      responded_at = now()
  where id = p_offer_id
    and status = 'OFFERED'
    and expires_at <= now()
  returning * into v_offer;

  if not found then
    return jsonb_build_object('expired', false);
  end if;

  return jsonb_build_object(
    'expired', true,
    'order_id', v_offer.order_id,
    'rider_id', v_offer.rider_id
  );
end;
$function$;

revoke all on function public.create_rider_offer(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.create_rider_offer(uuid, uuid, integer) to service_role;

revoke all on function public.accept_rider_offer(uuid, uuid) from public, anon, authenticated;
grant execute on function public.accept_rider_offer(uuid, uuid) to service_role;

revoke all on function public.expire_rider_offer(uuid) from public, anon, authenticated;
grant execute on function public.expire_rider_offer(uuid) to service_role;
