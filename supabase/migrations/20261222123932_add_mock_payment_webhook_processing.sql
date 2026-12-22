create table public.payment_webhook_events (
  event_id text primary key
    check (char_length(btrim(event_id)) between 1 and 255),
  event_type text not null
    check (event_type = 'payment.succeeded'),
  order_id uuid not null references public.orders(id) on delete restrict,
  amount numeric(14, 2) not null check (amount >= 0),
  received_at timestamptz not null default now()
);

alter table public.payment_webhook_events enable row level security;
revoke all on table public.payment_webhook_events from anon, authenticated;
grant select, insert on table public.payment_webhook_events to service_role;
grant select, update on table public.orders to service_role;

create or replace function public.process_mock_payment_succeeded(
  p_event_id text,
  p_order_id uuid,
  p_amount numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_existing_event public.payment_webhook_events%rowtype;
  v_inserted_event_id text;
begin
  if p_event_id is null
    or char_length(btrim(p_event_id)) not between 1 and 255
    or p_order_id is null
    or p_amount is null
    or p_amount < 0
  then
    return jsonb_build_object('error', 'INVALID_PAYMENT_EVENT');
  end if;

  select *
  into v_existing_event
  from public.payment_webhook_events as existing_event
  where existing_event.event_id = p_event_id;

  if found then
    if v_existing_event.event_type <> 'payment.succeeded'
      or v_existing_event.order_id <> p_order_id
      or v_existing_event.amount <> p_amount
    then
      return jsonb_build_object('error', 'PAYMENT_EVENT_CONFLICT');
    end if;

    return jsonb_build_object(
      'processed', true,
      'duplicate', true,
      'payment_status', 'SUCCEEDED'
    );
  end if;

  select *
  into v_order
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('error', 'ORDER_NOT_FOUND');
  end if;

  if v_order.total <> p_amount then
    return jsonb_build_object('error', 'PAYMENT_AMOUNT_MISMATCH');
  end if;

  if v_order.payment_status <> 'SUCCEEDED'
    and (v_order.status <> 'PLACED' or v_order.payment_status not in ('PENDING', 'FAILED'))
  then
    return jsonb_build_object('error', 'ORDER_NOT_PAYABLE');
  end if;

  select *
  into v_existing_event
  from public.payment_webhook_events as existing_event
  where existing_event.event_id = p_event_id;

  if found then
    if v_existing_event.event_type <> 'payment.succeeded'
      or v_existing_event.order_id <> p_order_id
      or v_existing_event.amount <> p_amount
    then
      return jsonb_build_object('error', 'PAYMENT_EVENT_CONFLICT');
    end if;

    return jsonb_build_object(
      'processed', true,
      'duplicate', true,
      'payment_status', 'SUCCEEDED'
    );
  end if;

  insert into public.payment_webhook_events (event_id, event_type, order_id, amount)
  values (p_event_id, 'payment.succeeded', p_order_id, p_amount)
  on conflict (event_id) do nothing
  returning event_id into v_inserted_event_id;

  if v_inserted_event_id is null then
    select *
    into v_existing_event
    from public.payment_webhook_events as existing_event
    where existing_event.event_id = p_event_id;

    if not found
      or v_existing_event.event_type <> 'payment.succeeded'
      or v_existing_event.order_id <> p_order_id
      or v_existing_event.amount <> p_amount
    then
      return jsonb_build_object('error', 'PAYMENT_EVENT_CONFLICT');
    end if;

    return jsonb_build_object(
      'processed', true,
      'duplicate', true,
      'payment_status', 'SUCCEEDED'
    );
  end if;

  if v_order.payment_status <> 'SUCCEEDED' then
    update public.orders
    set payment_status = 'SUCCEEDED',
        updated_at = now()
    where id = p_order_id
      and payment_status in ('PENDING', 'FAILED')
      and status = 'PLACED';
  end if;

  return jsonb_build_object(
    'processed', true,
    'duplicate', false,
    'payment_status', 'SUCCEEDED'
  );
end;
$function$;

revoke all on function public.process_mock_payment_succeeded(text, uuid, numeric)
  from public, anon, authenticated;
grant execute on function public.process_mock_payment_succeeded(text, uuid, numeric)
  to service_role;