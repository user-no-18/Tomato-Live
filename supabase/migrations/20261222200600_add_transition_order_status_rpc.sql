-- Atomic order status transition RPC mirroring Backend/src/orders/orderTransitions.ts.
-- Locks the order row FOR UPDATE so concurrent status changes cannot violate the state graph.

create or replace function public.transition_order_status(
  p_order_id uuid,
  p_to_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_order public.orders%rowtype;
begin
  if v_actor_id is null then
    raise exception using
      errcode = '42501',
      message = 'Authentication required';
  end if;

  select actor.role
  into v_actor_role
  from public.users as actor
  where actor.id = v_actor_id;

  if not found then
    raise exception using
      errcode = '42501',
      message = 'User role is not configured';
  end if;

  if p_order_id is null
    or p_to_status is null
    or p_to_status not in ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')
  then
    return jsonb_build_object('error', 'INVALID_ORDER_TRANSITION');
  end if;

  -- Row lock prevents two concurrent requests from reading the same stale status
  -- (e.g., simultaneous CANCELLED + ACCEPTED).
  select *
  into v_order
  from public.orders as order_row
  where order_row.id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('error', 'ORDER_NOT_FOUND');
  end if;

  -- Hide orders from unrelated users (same visibility policy as orders_read_participants).
  if v_actor_role <> 'admin'
    and v_order.customer_id <> v_actor_id
    and v_order.restaurant_id <> v_actor_id
    and (v_order.assigned_rider_id is null or v_order.assigned_rider_id <> v_actor_id)
  then
    return jsonb_build_object('error', 'ORDER_NOT_FOUND');
  end if;

  -- Check legal transition edge first (even admin cannot bypass the state graph).
  if (v_order.status = 'PLACED' and p_to_status = 'ACCEPTED') then
    if v_actor_role <> 'restaurant' or v_order.restaurant_id <> v_actor_id then
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;
    if v_order.payment_status <> 'SUCCEEDED' then
      return jsonb_build_object('error', 'PAYMENT_REQUIRED');
    end if;

  elsif (v_order.status = 'PLACED' and p_to_status = 'CANCELLED') then
    if v_actor_role = 'customer' and v_order.customer_id = v_actor_id then
      null;
    elsif v_actor_role = 'restaurant' and v_order.restaurant_id = v_actor_id then
      null;
    elsif v_actor_role = 'admin' then
      null;
    else
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;

  elsif (v_order.status = 'ACCEPTED' and p_to_status = 'READY') then
    if v_actor_role <> 'restaurant' or v_order.restaurant_id <> v_actor_id then
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;

  elsif (v_order.status = 'ACCEPTED' and p_to_status = 'CANCELLED') then
    if v_actor_role = 'restaurant' and v_order.restaurant_id = v_actor_id then
      null;
    elsif v_actor_role = 'admin' then
      null;
    else
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;

  elsif (v_order.status = 'READY' and p_to_status = 'PICKED_UP') then
    if v_actor_role = 'admin' then
      null;
    elsif v_actor_role = 'rider' and v_order.assigned_rider_id = v_actor_id then
      null;
    else
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;

  elsif (v_order.status = 'PICKED_UP' and p_to_status = 'DELIVERED') then
    if v_actor_role = 'admin' then
      null;
    elsif v_actor_role = 'rider' and v_order.assigned_rider_id = v_actor_id then
      null;
    else
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;

  else
    return jsonb_build_object('error', 'INVALID_ORDER_TRANSITION');
  end if;

  update public.orders
  set status = p_to_status,
      updated_at = now()
  where id = p_order_id;

  return jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order.id,
      'status', p_to_status,
      'payment_status', v_order.payment_status,
      'total', v_order.total
    )
  );
end;
$function$;

revoke all on function public.transition_order_status(uuid, text)
  from public, anon, authenticated;
grant execute on function public.transition_order_status(uuid, text)
  to authenticated;
