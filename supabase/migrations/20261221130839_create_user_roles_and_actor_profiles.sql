create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'customer'
    check (role in ('customer', 'restaurant', 'rider', 'admin')),
  created_at timestamptz not null default now()
);

create table public.riders (
  user_id uuid primary key references public.users(id) on delete cascade,
  capacity integer not null default 1 check (capacity > 0),
  active_orders integer not null default 0,
  is_online boolean not null default false,
  last_ping_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.restaurants (
  user_id uuid primary key references public.users(id) on delete cascade,
  name text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  created_at timestamptz not null default now()
);

create table public.customers (
  user_id uuid primary key references public.users(id) on delete cascade,
  default_address text,
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  created_at timestamptz not null default now()
);

alter table public.users enable row level security;
alter table public.riders enable row level security;
alter table public.restaurants enable row level security;
alter table public.customers enable row level security;

revoke all on table public.users, public.riders, public.restaurants, public.customers
  from anon, authenticated;
grant select on table public.users, public.riders, public.restaurants, public.customers
  to authenticated;

create policy users_read_self
  on public.users
  for select
  to authenticated
  using (id = (select auth.uid()));

create policy riders_read_self
  on public.riders
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy restaurants_read_self
  on public.restaurants
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy customers_read_self
  on public.customers
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.users (id, email, role)
  values (new.id, new.email, 'customer')
  on conflict (id) do update
  set email = excluded.email;

  return new;
end;
$function$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();
