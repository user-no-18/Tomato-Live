begin;

select plan(11);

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
  ('61111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'payment-customer@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('63333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'payment-restaurant@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}');

update public.users
set role = 'restaurant'
where id = '63333333-3333-4333-8333-333333333333';

insert into public.customers (user_id)
values ('61111111-1111-4111-8111-111111111111');

insert into public.restaurants (user_id, name, lat, lng)
values ('63333333-3333-4333-8333-333333333333', 'Payment Test Restaurant', 12.97, 77.59);

insert into public.orders (
  id,
  customer_id,
  restaurant_id,
  status,
  payment_status,
  total,
  delivery_address,
  idempotency_key,
  idempotency_payload
)
values
  (
    'aaaaaaaa-1111-4111-8111-111111111111',
    '61111111-1111-4111-8111-111111111111',
    '63333333-3333-4333-8333-333333333333',
    'PLACED',
    'PENDING',
    25.50,
    '1 Payment Test Street',
    'payment-test-order-1',
    '{}'
  ),
  (
    'bbbbbbbb-2222-4222-8222-222222222222',
    '61111111-1111-4111-8111-111111111111',
    '63333333-3333-4333-8333-333333333333',
    'PLACED',
    'PENDING',
    10.00,
    '2 Payment Test Street',
    'payment-test-order-2',
    '{}'
  ),
  (
    'cccccccc-3333-4333-8333-333333333333',
    '61111111-1111-4111-8111-111111111111',
    '63333333-3333-4333-8333-333333333333',
    'CANCELLED',
    'PENDING',
    5.00,
    '3 Payment Test Street',
    'payment-test-order-3',
    '{}'
  );

select ok(
  has_function_privilege(
    'service_role',
    'public.process_mock_payment_succeeded(text,uuid,numeric)',
    'EXECUTE'
  ),
  'service role can execute the payment RPC'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.process_mock_payment_succeeded(text,uuid,numeric)',
    'EXECUTE'
  ),
  'authenticated users cannot execute the payment RPC'
);

set local role service_role;

select is(
  (public.process_mock_payment_succeeded(
    'payment-event-1',
    'aaaaaaaa-1111-4111-8111-111111111111',
    25.50
  ) ->> 'duplicate')::boolean,
  false,
  'first successful event is processed once'
);

select is(
  (select payment_status from public.orders where id = 'aaaaaaaa-1111-4111-8111-111111111111'),
  'SUCCEEDED',
  'successful event updates the order payment state'
);

select is(
  (select status from public.orders where id = 'aaaaaaaa-1111-4111-8111-111111111111'),
  'PLACED',
  'payment does not automatically accept the order'
);

select is(
  (public.process_mock_payment_succeeded(
    'payment-event-1',
    'aaaaaaaa-1111-4111-8111-111111111111',
    25.50
  ) ->> 'duplicate')::boolean,
  true,
  'replayed event ID is acknowledged as a duplicate'
);

select is(
  (select count(*) from public.payment_webhook_events where event_id = 'payment-event-1'),
  1::bigint,
  'replayed event is recorded only once'
);

select is(
  public.process_mock_payment_succeeded(
    'payment-event-1',
    'aaaaaaaa-1111-4111-8111-111111111111',
    24.50
  ) ->> 'error',
  'PAYMENT_EVENT_CONFLICT',
  'an event ID cannot be reused with different payment data'
);

select is(
  public.process_mock_payment_succeeded(
    'payment-event-wrong-amount',
    'bbbbbbbb-2222-4222-8222-222222222222',
    9.99
  ) ->> 'error',
  'PAYMENT_AMOUNT_MISMATCH',
  'event amount must equal the stored order total'
);

select is(
  (select payment_status from public.orders where id = 'bbbbbbbb-2222-4222-8222-222222222222'),
  'PENDING',
  'amount mismatch leaves payment state unchanged'
);

select is(
  public.process_mock_payment_succeeded(
    'payment-event-cancelled-order',
    'cccccccc-3333-4333-8333-333333333333',
    5.00
  ) ->> 'error',
  'ORDER_NOT_PAYABLE',
  'cancelled orders cannot be paid'
);

select * from finish();
rollback;
