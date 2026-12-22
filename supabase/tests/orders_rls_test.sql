begin;

select plan(12);

insert into auth.users (
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data
)
values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'customer-one@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'customer-two@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'restaurant@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'rider@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'admin@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}');

update public.users
set role = 'restaurant'
where id = '33333333-3333-4333-8333-333333333333';

update public.users
set role = 'rider'
where id = '44444444-4444-4444-8444-444444444444';

update public.users
set role = 'admin'
where id = '55555555-5555-4555-8555-555555555555';

insert into public.customers (user_id)
values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');

insert into public.restaurants (user_id, name, lat, lng)
values ('33333333-3333-4333-8333-333333333333', 'Test Restaurant', 12.97, 77.59);

insert into public.riders (user_id, capacity)
values ('44444444-4444-4444-8444-444444444444', 2);

insert into public.menu_items (id, restaurant_id, name, unit_price)
values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '33333333-3333-4333-8333-333333333333',
  'Test menu item',
  12.75
);

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set local role authenticated;

select is(
  public.create_order(
    '33333333-3333-4333-8333-333333333333',
    '[{"menu_item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","quantity":2}]',
    '1 Test Street',
    null,
    null,
    'customer-one-order-1'
  ) -> 'order' ->> 'status',
  'PLACED',
  'customer creates an order in PLACED state'
);

select is(
  (public.create_order(
    '33333333-3333-4333-8333-333333333333',
    '[{"menu_item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","quantity":2}]',
    '1 Test Street',
    null,
    null,
    'customer-one-order-1'
  ) -> 'order' ->> 'total')::numeric,
  25.50::numeric,
  'total is calculated from stored menu prices'
);

select is(
  (public.create_order(
    '33333333-3333-4333-8333-333333333333',
    '[{"menu_item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","quantity":2}]',
    '1 Test Street',
    null,
    null,
    'customer-one-order-1'
  ) ->> 'replayed')::boolean,
  true,
  'same customer and request replay the existing order'
);

select is(
  public.create_order(
    '33333333-3333-4333-8333-333333333333',
    '[{"menu_item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","quantity":2}]',
    'Different Street',
    null,
    null,
    'customer-one-order-1'
  ) ->> 'error',
  'IDEMPOTENCY_CONFLICT',
  'same customer and key with a different payload conflict'
);

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select is(
  (public.create_order(
    '33333333-3333-4333-8333-333333333333',
    '[{"menu_item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","quantity":1}]',
    '2 Test Street',
    null,
    null,
    'customer-two-order-1'
  ) -> 'order' ->> 'status'),
  'PLACED',
  'a different customer can create a separate order'
);

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select is(
  (select count(id) from public.orders),
  1::bigint,
  'customer cannot read another customer order'
);

reset role;
update public.orders
set assigned_rider_id = '44444444-4444-4444-8444-444444444444'
where customer_id = '11111111-1111-4111-8111-111111111111';

select ok(
  has_function_privilege(
    'authenticated',
    'public.create_order(uuid,jsonb,text,double precision,double precision,text)',
    'EXECUTE'
  ),
  'authenticated users can call the order RPC'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.create_order(uuid,jsonb,text,double precision,double precision,text)',
    'EXECUTE'
  ),
  'anonymous users cannot call the order RPC'
);

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set local role authenticated;
select is(
  (select count(id) from public.orders),
  2::bigint,
  'restaurant can read its orders'
);

select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
select is(
  (select count(id) from public.orders),
  1::bigint,
  'assigned rider can read assigned orders'
);

select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
select is(
  (select count(id) from public.orders),
  2::bigint,
  'admin can read all orders'
);

reset role;
set local role anon;
select throws_ok(
  $$select id from public.orders$$,
  '42501',
  null,
  'anonymous users cannot read orders'
);

select * from finish();
rollback;
