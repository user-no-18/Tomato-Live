# Tomato Live — Architecture

Minimal, scannable overview of the system, data model, and engineering trade-offs.

---

## 1. System Diagram

```text
  +--------------------+       HTTPS / SSE        +--------------------+
  |  Client / Swagger  | <----------------------- |                    |
  |  (Customer/Rider/  | -----------------------> |    Express API     |
  |   Restaurant)      |   POST /orders, /status  |    (server.ts)     |
  +--------------------+   POST /riders/:id/loc   +---------+----------+
                                                            |
                       +------------------------------------+----------------+
                       |                                                     |
                       v                                                     v
          +-------------------------+                          +--------------------------+
          |    Supabase Postgres    |                          |       Redis Cloud        |
          |  (RLS + Atomic RPCs)    |                          |  - riders:geo (GEOADD)   |
          |  orders, rider_offers,  | <----+                   |  - riders:last_ping      |
          |  payment_webhook_events |      |                   |  - order-dispatch queue  |
          +-------------------------+      |                   +------------+-------------+
                                           |                                |
                                           |  create / expire /             |  BullMQ jobs
                                           |  accept offers                 v
                                           |                   +--------------------------+
                                           +------------------ |     Dispatch Worker      |
                                                               |       (worker.ts)        |
                                                               |  30s timeout + 10s retry |
                                                               +--------------------------+
```

**Why split API and Worker?**
- HTTP routes never block waiting for rider searches or 30-second timeouts.
- When an order transitions `ACCEPTED → READY`, the API enqueues one job and returns `200` immediately.

---

## 2. Data Model

### Postgres (Source of Truth)

```text
  users (id, email, role)
   ├── customers    (user_id, default_address, lat, lng)
   ├── restaurants  (user_id, name, lat, lng)
   └── riders       (user_id, capacity, active_orders, is_online, last_ping_at)

  restaurants ──< menu_items (id, restaurant_id, name, unit_price, is_available)

  orders (id, customer_id, restaurant_id, assigned_rider_id,
          status, payment_status, total, delivery_lat, delivery_lng,
          idempotency_key, idempotency_payload)
   ├──< order_items            (id, order_id, menu_item_id, item_name, qty, unit_price)
   ├──< payment_webhook_events (event_id PK, event_type, order_id, amount)
   └──< rider_offers           (id, order_id, rider_id, status, expires_at)
```

**Key constraints:**
- `UNIQUE (customer_id, idempotency_key)` on `orders` — prevents duplicate orders.
- `UNIQUE (order_id) WHERE status = 'OFFERED'` on `rider_offers` — one open offer per order.
- `accept_rider_offer` locks in strict order: **`orders → rider_offers → riders`** (no deadlocks).

### Redis (Hot Path)

```text
  riders:geo        GEO set     { rider_id -> (lng, lat) }
  riders:last_ping  Sorted set  { rider_id -> unix_ms }   (silent >= 60s = offline)
  order-dispatch    BullMQ      dispatch-order | offer-timeout | dispatch-retry
```

---

## 3. Trade-offs

| Decision | Alternative | Why we chose this |
| --- | --- | --- |
| **Redis GEO + `last_ping` sorted set** | PostGIS rows or per-rider TTL keys | 50k riders × 5s pings = 10k writes/sec. One sorted set uses far less memory than 50k TTL keys and handles the exact 60s offline cutoff cleanly. |
| **In-memory Pub/Sub for SSE** | Redis Pub/Sub | Single deployable keeps latency near zero and saves Redis memory. Behind `TrackingBroadcaster` interface, so swapping to Redis Pub/Sub later is one file. |
| **SSE (`GET /orders/:id/track`)** | WebSockets | Tracking is strictly one-way (server → customer). Riders already ping via HTTP. SSE gives simpler reconnects and proxy compatibility. |
| **Haversine ETA (25 km/h)** | Google Maps Distance Matrix | Under 100 riders / 300 orders pinging every 5s, external APIs add latency, rate limits, and billing risk. Haversine is free and `<0.1ms`. |
| **DB-level `FOR UPDATE` RPCs** | App-level checks / Redis locks | Checking `expires_at > now()`, `assigned_rider_id IS NULL`, and `active_orders < capacity` inside one Postgres transaction eliminates split-brain races. |
| **First payment success wins** | Return `409` on stale failure | Late out-of-order `payment.failed` events are logged and ignored (`200 ignored: true`), preventing webhook providers from retrying forever. |
| **3 failed payments auto-cancel** | Infinite payment retries | Keeps abandoned `PLACED` orders from sitting open indefinitely; blocks late `payment.succeeded` with `409 ORDER_NOT_PAYABLE`. |
| **Deterministic tool-grounded support** | Unconstrained LLM chat | Support always runs read-only tools first and never invents a status or ETA. LLM phrasing (Gemini / Bedrock) is an optional layer on top. |
