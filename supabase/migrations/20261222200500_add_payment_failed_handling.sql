-- Widen payment_webhook_events to accept payment.failed events and add
-- atomic failure handling with auto-cancel after 3 distinct failures.

alter table public.payment_webhook_events
  drop constraint if exists payment_webhook_events_event_type_check;

alter table public.payment_webhook_events
  add constraint payment_webhook_events_event_type_check
  check (event_type in ('payment.succeeded', 'payment.failed'));

create or replace function public.process_mock_payment_failed(
  p_event_id text,
  p_order_id uuid,
  p_amount numeric,
  p_max_attempts integer default 3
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
  v_failure_count integer;
  v_auto_cancelled boolean := false;
begin
  if p_event_id is null
    or char_length(btrim(p_event_id)) not between 1 and 255
    or p_order_id is null
    or p_amount is null
    or p_amount < 0
    or p_max_attempts is null
    or p_max_attempts < 1
  then
    return jsonb_build_object('error', 'INVALID_PAYMENT_EVENT');
  end if;

  -- Fast-path replay check before taking a row lock on orders.
  select *
  into v_existing_event
  from public.payment_webhook_events as existing_event
  where existing_event.event_id = p_event_id;

  if found then
    if v_existing_event.event_type <> 'payment.failed'
      or v_existing_event.order_id <> p_order_id
      or v_existing_event.amount <> p_amount
    then
      return jsonb_build_object('error', 'PAYMENT_EVENT_CONFLICT');
    end if;

    return jsonb_build_object(
      'processed', true,
      'duplicate', true,
      'ignored', false,
      'payment_status', (select payment_status from public.orders where id = p_order_id),
      'auto_cancelled', false
    );
  end if;

  -- Serialize concurrent webhooks for the same order to prevent lost updates
  -- or racing past the max-attempts threshold.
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

  -- Re-check after acquiring the order lock in case a duplicate committed while waiting.
  select *
  into v_existing_event
  from public.payment_webhook_events as existing_event
  where existing_event.event_id = p_event_id;

  if found then
    if v_existing_event.event_type <> 'payment.failed'
      or v_existing_event.order_id <> p_order_id
      or v_existing_event.amount <> p_amount
    then
      return jsonb_build_object('error', 'PAYMENT_EVENT_CONFLICT');
    end if;

    return jsonb_build_object(
      'processed', true,
      'duplicate', true,
      'ignored', false,
      'payment_status', v_order.payment_status,
      'auto_cancelled', false
    );
  end if;

  -- Record the event_id first so concurrent deliveries converge on one row.
  insert into public.payment_webhook_events (event_id, event_type, order_id, amount)
  values (p_event_id, 'payment.failed', p_order_id, p_amount)
  on conflict (event_id) do nothing
  returning event_id into v_inserted_event_id;

  if v_inserted_event_id is null then
    select *
    into v_existing_event
    from public.payment_webhook_events as existing_event
    where existing_event.event_id = p_event_id;

    if not found
      or v_existing_event.event_type <> 'payment.failed'
      or v_existing_event.order_id <> p_order_id
      or v_existing_event.amount <> p_amount
    then
      return jsonb_build_object('error', 'PAYMENT_EVENT_CONFLICT');
    end if;

    return jsonb_build_object(
      'processed', true,
      'duplicate', true,
      'ignored', false,
      'payment_status', v_order.payment_status,
      'auto_cancelled', false
    );
  end if;

  -- Never downgrade a payment that already succeeded (prevents stale out-of-order failure).
  if v_order.payment_status = 'SUCCEEDED' then
    return jsonb_build_object(
      'processed', true,
      'duplicate', false,
      'ignored', true,
      'payment_status', 'SUCCEEDED',
      'auto_cancelled', false
    );
  end if;

  -- If the order is already cancelled/past PLACED, acknowledge without mutating status.
  if v_order.status <> 'PLACED' then
    return jsonb_build_object(
      'processed', true,
      'duplicate', false,
      'ignored', true,
      'payment_status', v_order.payment_status,
      'auto_cancelled', false
    );
  end if;

  select count(*)::integer
  into v_failure_count
  from public.payment_webhook_events as evt
  where evt.order_id = p_order_id
    and evt.event_type = 'payment.failed';

  if v_failure_count >= p_max_attempts then
    update public.orders
    set payment_status = 'FAILED',
        status = 'CANCELLED',
        updated_at = now()
    where id = p_order_id
      and status = 'PLACED'
      and payment_status in ('PENDING', 'FAILED');
    v_auto_cancelled := true;
  else
    update public.orders
    set payment_status = 'FAILED',
        updated_at = now()
    where id = p_order_id
      and status = 'PLACED'
      and payment_status in ('PENDING', 'FAILED');
  end if;

  return jsonb_build_object(
    'processed', true,
    'duplicate', false,
    'ignored', false,
    'payment_status', 'FAILED',
    'auto_cancelled', v_auto_cancelled
  );
end;
$function$;

revoke all on function public.process_mock_payment_failed(text, uuid, numeric, integer)
  from public, anon, authenticated;
grant execute on function public.process_mock_payment_failed(text, uuid, numeric, integer)
  to service_role;
