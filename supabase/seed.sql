-- Idempotent mock seed data for local/dev verification of Tomato.
-- Deterministic UUIDs make re-running safe and tests predictable.
-- Note: auth.users rows use placeholder password hashes; for live JWT logins,
-- create/update passwords via Supabase Auth Admin API or Dashboard.

begin;

-- 1. Auth users (trigger on_auth_user_created inserts into public.users as 'customer')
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
  -- Customers
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'customer1@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'customer2@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  -- Restaurants
  ('20000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'restaurant1@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'restaurant2@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  -- Riders
  ('30000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'rider1@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('30000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'rider2@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}'),
  -- Admin
  ('40000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'admin@tomato.test', '', now(), '{"provider":"email","providers":["email"]}', '{}')
on conflict (id) do nothing;

-- 2. Assign roles in public.users
update public.users set role = 'restaurant' where id in (
  '20000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002'
);

update public.users set role = 'rider' where id in (
  '30000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000002'
);

update public.users set role = 'admin' where id = '40000000-0000-4000-8000-000000000001';

-- 3. Role profile rows
insert into public.customers (user_id, default_address, lat, lng)
values
  ('10000000-0000-4000-8000-000000000001', '12 MG Road, Bengaluru', 12.9756, 77.6066),
  ('10000000-0000-4000-8000-000000000002', '88 Indiranagar 100ft Rd, Bengaluru', 12.9719, 77.6412)
on conflict (user_id) do nothing;

insert into public.restaurants (user_id, name, lat, lng)
values
  ('20000000-0000-4000-8000-000000000001', 'Spice Garden Kitchen', 12.9716, 77.5946),
  ('20000000-0000-4000-8000-000000000002', 'Tomato Woodfire Pizza', 12.9698, 77.6199)
on conflict (user_id) do nothing;

insert into public.riders (user_id, capacity, active_orders, is_online, last_ping_at)
values
  ('30000000-0000-4000-8000-000000000001', 2, 0, false, null),
  ('30000000-0000-4000-8000-000000000002', 2, 0, false, null)
on conflict (user_id) do nothing;

-- 4. Menu items & prices (includes 1 unavailable item per restaurant for negative testing)
insert into public.menu_items (id, restaurant_id, name, unit_price, is_available)
values
  -- Spice Garden Kitchen
  ('50000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Paneer Butter Masala', 280.00, true),
  ('50000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Garlic Naan', 60.00, true),
  ('50000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'Hyderabadi Chicken Biryani', 340.00, true),
  ('50000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', 'Mango Lassi', 110.00, true),
  ('50000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 'Seasonal Halwa (Sold Out)', 150.00, false),
  -- Tomato Woodfire Pizza
  ('50000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000002', 'Margherita Pizza', 399.00, true),
  ('50000000-0000-4000-8000-000000000102', '20000000-0000-4000-8000-000000000002', 'Farmhouse Pizza', 499.00, true),
  ('50000000-0000-4000-8000-000000000103', '20000000-0000-4000-8000-000000000002', 'Cheesy Garlic Bread', 180.00, true),
  ('50000000-0000-4000-8000-000000000104', '20000000-0000-4000-8000-000000000002', 'Iced Lemon Tea', 95.00, true),
  ('50000000-0000-4000-8000-000000000105', '20000000-0000-4000-8000-000000000002', 'Truffle Fries (Sold Out)', 220.00, false)
on conflict (id) do nothing;

commit;
