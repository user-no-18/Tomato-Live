create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(user_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  unit_price numeric(10, 2) not null check (unit_price >= 0),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index menu_items_restaurant_availability_idx
  on public.menu_items (restaurant_id, is_available);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.users(id) on delete restrict,
  restaurant_id uuid not null references public.restaurants(user_id) on delete restrict,
  assigned_rider_id uuid references public.riders(user_id) on delete set null,
  status text not null default 'PLACED'
    check (status in ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
  payment_status text not null default 'PENDING'
    check (payment_status in ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  total numeric(14, 2) not null check (total >= 0),
  delivery_address text not null
    check (char_length(btrim(delivery_address)) between 1 and 500),
  delivery_lat double precision,
  delivery_lng double precision,
  idempotency_key text not null
    check (char_length(btrim(idempotency_key)) between 1 and 255),
  idempotency_payload jsonb not null
    check (jsonb_typeof(idempotency_payload) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_idempotency_key_unique unique (customer_id, idempotency_key),
  constraint orders_delivery_coordinates_pair
    check ((delivery_lat is null) = (delivery_lng is null)),
  constraint orders_delivery_lat_range
    check (delivery_lat is null or delivery_lat between -90 and 90),
  constraint orders_delivery_lng_range
    check (delivery_lng is null or delivery_lng between -180 and 180)
);

create index orders_customer_created_at_idx
  on public.orders (customer_id, created_at desc);

create index orders_restaurant_created_at_idx
  on public.orders (restaurant_id, created_at desc);

create index orders_assigned_rider_status_idx
  on public.orders (assigned_rider_id, status, created_at desc)
  where assigned_rider_id is not null;

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  menu_item_id uuid references public.menu_items(id) on delete set null,
  item_name text not null,
  quantity integer not null check (quantity between 1 and 100),
  unit_price numeric(10, 2) not null check (unit_price >= 0),
  line_total numeric(12, 2) generated always as (unit_price * quantity) stored,
  created_at timestamptz not null default now()
);

create index order_items_order_id_idx on public.order_items (order_id);

alter table public.menu_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

revoke all on table public.menu_items from anon, authenticated;
grant select on table public.menu_items to authenticated;

create policy menu_items_read_available
  on public.menu_items
  for select
  to authenticated
  using (is_available);

revoke all on table public.orders from anon, authenticated;
grant select (
  id,
  customer_id,
  restaurant_id,
  assigned_rider_id,
  status,
  payment_status,
  total,
  delivery_address,
  delivery_lat,
  delivery_lng,
  created_at,
  updated_at
) on public.orders to authenticated;

create policy orders_read_participants
  on public.orders
  for select
  to authenticated
  using (
    customer_id = (select auth.uid())
    or restaurant_id = (select auth.uid())
    or assigned_rider_id = (select auth.uid())
    or exists (
      select 1
      from public.users as actor
      where actor.id = (select auth.uid())
        and actor.role = 'admin'
    )
  );

revoke all on table public.order_items from anon, authenticated;
grant select (
  id,
  order_id,
  menu_item_id,
  item_name,
  quantity,
  unit_price,
  line_total,
  created_at
) on public.order_items to authenticated;

create policy order_items_read_order_participants
  on public.order_items
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.orders as order_row
      where order_row.id = order_items.order_id
    )
  );

-- A definer RPC keeps multi-table creation atomic without granting clients direct order writes.
create or replace function public.create_order(
  p_restaurant_id uuid,
  p_items jsonb,
  p_delivery_address text,
  p_delivery_lat double precision,
  p_delivery_lng double precision,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_customer_id uuid := auth.uid();
  v_item_count integer;
  v_invalid_item_count integer;
  v_distinct_item_count integer;
  v_normalized_items jsonb;
  v_request_payload jsonb;
  v_matched_item_count integer;
  v_total numeric(14, 2);
  v_order_id uuid;
  v_existing public.orders%rowtype;
begin
  if v_customer_id is null or not exists (
    select 1
    from public.users as actor
    where actor.id = v_customer_id
      and actor.role = 'customer'
  ) then
    raise exception using
      errcode = '42501',
      message = 'Only customers can create orders';
  end if;

  if p_restaurant_id is null
    or p_idempotency_key is null
    or char_length(btrim(p_idempotency_key)) not between 1 and 255
    or p_delivery_address is null
    or char_length(btrim(p_delivery_address)) not between 1 and 500
    or (p_delivery_lat is null) <> (p_delivery_lng is null)
    or (p_delivery_lat is not null and p_delivery_lat not between -90 and 90)
    or (p_delivery_lng is not null and p_delivery_lng not between -180 and 180)
    or p_items is null
    or jsonb_typeof(p_items) is distinct from 'array'
  then
    return jsonb_build_object('error', 'INVALID_ORDER');
  end if;

  if jsonb_array_length(p_items) not between 1 and 50 then
    return jsonb_build_object('error', 'INVALID_ORDER');
  end if;

  select
    count(*),
    count(*) filter (
      where requested.menu_item_id is null
        or requested.quantity is null
        or requested.quantity <> trunc(requested.quantity)
        or requested.quantity not between 1 and 100
    ),
    count(distinct requested.menu_item_id)
  into v_item_count, v_invalid_item_count, v_distinct_item_count
  from jsonb_to_recordset(p_items) as requested(
    menu_item_id uuid,
    quantity numeric
  );

  if v_invalid_item_count > 0 or v_item_count <> v_distinct_item_count then
    return jsonb_build_object('error', 'INVALID_ORDER');
  end if;

  select jsonb_agg(
    jsonb_build_object(
      'menu_item_id', requested.menu_item_id,
      'quantity', requested.quantity::integer
    )
    order by requested.menu_item_id
  )
  into v_normalized_items
  from jsonb_to_recordset(p_items) as requested(
    menu_item_id uuid,
    quantity numeric
  );

  v_request_payload := jsonb_build_object(
    'restaurant_id', p_restaurant_id,
    'items', v_normalized_items,
    'delivery_address', btrim(p_delivery_address),
    'delivery_lat', p_delivery_lat,
    'delivery_lng', p_delivery_lng
  );

  select *
  into v_existing
  from public.orders as existing_order
  where existing_order.customer_id = v_customer_id
    and existing_order.idempotency_key = btrim(p_idempotency_key);

  if found then
    if v_existing.idempotency_payload is distinct from v_request_payload then
      return jsonb_build_object('error', 'IDEMPOTENCY_CONFLICT');
    end if;

    return jsonb_build_object(
      'replayed', true,
      'order', jsonb_build_object(
        'id', v_existing.id,
        'status', v_existing.status,
        'total', v_existing.total
      )
    );
  end if;

  -- Stable lock ordering prevents deadlocks and price changes between total calculation and snapshots.
  perform menu_item.id
  from public.menu_items as menu_item
  join jsonb_to_recordset(v_normalized_items) as requested(
    menu_item_id uuid,
    quantity integer
  ) on requested.menu_item_id = menu_item.id
  where menu_item.restaurant_id = p_restaurant_id
    and menu_item.is_available
  order by menu_item.id
  for share of menu_item;

  select
    count(*),
    coalesce(sum(menu_item.unit_price * requested.quantity), 0)
  into v_matched_item_count, v_total
  from jsonb_to_recordset(v_normalized_items) as requested(
    menu_item_id uuid,
    quantity integer
  )
  join public.menu_items as menu_item
    on menu_item.id = requested.menu_item_id
   and menu_item.restaurant_id = p_restaurant_id
   and menu_item.is_available;

  if v_matched_item_count <> v_item_count then
    return jsonb_build_object('error', 'INVALID_ITEMS');
  end if;

  insert into public.orders (
    customer_id,
    restaurant_id,
    status,
    payment_status,
    total,
    delivery_address,
    delivery_lat,
    delivery_lng,
    idempotency_key,
    idempotency_payload
  )
  values (
    v_customer_id,
    p_restaurant_id,
    'PLACED',
    'PENDING',
    v_total,
    btrim(p_delivery_address),
    p_delivery_lat,
    p_delivery_lng,
    btrim(p_idempotency_key),
    v_request_payload
  )
  -- The unique key makes concurrent requests converge on one order.
  on conflict (customer_id, idempotency_key) do nothing
  returning id into v_order_id;

  if v_order_id is null then
    select *
    into v_existing
    from public.orders as existing_order
    where existing_order.customer_id = v_customer_id
      and existing_order.idempotency_key = btrim(p_idempotency_key);

    if not found then
      raise exception using
        errcode = '40001',
        message = 'Retry order creation';
    end if;

    if v_existing.idempotency_payload is distinct from v_request_payload then
      return jsonb_build_object('error', 'IDEMPOTENCY_CONFLICT');
    end if;

    return jsonb_build_object(
      'replayed', true,
      'order', jsonb_build_object(
        'id', v_existing.id,
        'status', v_existing.status,
        'total', v_existing.total
      )
    );
  end if;

  insert into public.order_items (
    order_id,
    menu_item_id,
    item_name,
    quantity,
    unit_price
  )
  select
    v_order_id,
    menu_item.id,
    menu_item.name,
    requested.quantity,
    menu_item.unit_price
  from jsonb_to_recordset(v_normalized_items) as requested(
    menu_item_id uuid,
    quantity integer
  )
  join public.menu_items as menu_item
    on menu_item.id = requested.menu_item_id
   and menu_item.restaurant_id = p_restaurant_id
   and menu_item.is_available;

  return jsonb_build_object(
    'replayed', false,
    'order', jsonb_build_object(
      'id', v_order_id,
      'status', 'PLACED',
      'total', v_total
    )
  );
end;
$function$;

revoke all on function public.create_order(
  uuid,
  jsonb,
  text,
  double precision,
  double precision,
  text
) from public, anon, authenticated;

grant execute on function public.create_order(
  uuid,
  jsonb,
  text,
  double precision,
  double precision,
  text
) to authenticated;