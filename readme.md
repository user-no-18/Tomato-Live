# Tomato Live

Real-time food delivery dispatch and tracking backend built for **50,000 orders/day** in a single city. Handles idempotent ordering, HMAC-signed payment webhooks, Redis GEO rider lookup, async BullMQ dispatch with 30-second offer timeouts, race-safe assignment, SSE live tracking with ETA, and grounded order support.

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-5.x-000000?style=flat-square&logo=express&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3FCF8E?style=flat-square&logo=supabase&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-GEO%20%2B%20BullMQ-DC382D?style=flat-square&logo=redis&logoColor=white)
![OpenAPI](https://img.shields.io/badge/OpenAPI-3.0.3-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white)

> Full diagrams and sequence flows live in [architecture.md](./architecture.md). Interactive API docs are served at `/docs`.

---

## Quick Start

### 1. Install & Configure

```powershell
cd Backend
npm install
copy .env.example .env
```

Fill in `Backend/.env`:

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default `3000`) |
| `SUPABASE_PROJECT_URL` | Supabase project URL |
| `SUPABASE_PUBLISH_KEY` | Supabase anon/publishable key |
| `SUPABASE_SECRET_KEY` | Server-only key for atomic payment/dispatch RPCs |
| `PAYMENT_WEBHOOK_SECRET` | `whsec_aiopen_r2_test` |
| `REDIS_URL` | Redis connection string (`redis://` or `rediss://`) for GEO + BullMQ |
| `EVAL_HOOKS_ENABLED` | Set `true` to enable `POST /api/eval/actors` |
| `GEMINI_API_KEY` | Optional (Google AI Studio key) for LLM-phrased support replies |

### 2. Run API & Dispatch Worker

```powershell
# Terminal 1 — API + Swagger UI (/docs)
cd Backend
npm run build
npm start

# Terminal 2 — Async BullMQ dispatch worker
cd Backend
npm run worker:dev
```

- **Swagger UI:** `http://localhost:3000/docs`
- **OpenAPI JSON:** `http://localhost:3000/openapi.json`

---

## API Contract

| Method | Endpoint | Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/orders` | Customer JWT + `Idempotency-Key` | Returns `201` on create, `200` on replay, `409` on payload conflict |
| `GET` | `/api/orders/:id` | Participant JWT | Returns order details including `payment_status` and line items |
| `POST` | `/api/orders/:id/status` | Role-scoped JWT | Atomic state machine; `ACCEPTED → READY` enqueues BullMQ dispatch |
| `GET` | `/api/orders/:id/track` | Participant JWT | SSE stream (`status`, `location`, `eta`, 15s heartbeat) |
| `POST` | `/api/riders/:id/location` | Rider self / Admin JWT | Writes to `riders:geo` + `riders:last_ping`, broadcasts live `location` + `eta` |
| `GET` | `/api/riders/:id/offers` | Rider self / Admin JWT | Returns `{ offers: [{ offer_id, order_id }] }` |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | Rider self / Admin JWT | Atomic DB accept (`409` if expired, already assigned, or full) |
| `POST` | `/api/payments/webhook` | `X-Signature` (HMAC-SHA256) | Raw-body verified (`±300s`); handles `payment.succeeded` & `payment.failed` |
| `POST` | `/api/support/ask` | Authenticated JWT | Tool-grounded answers + ops `delay_reason` classification |
| `POST` | `/api/eval/actors` | `EVAL_HOOKS_ENABLED=true` | Provisions riders, restaurants, and customers with JWTs |

### Mock Payment Webhook Helper

```powershell
cd Backend
npm run mock:payment -- <order-id> <amount> [event-id] [payment.succeeded|payment.failed]
```

Reuse the same `event-id` to test duplicate replay protection. Send 3 distinct `payment.failed` events to trigger automatic order cancellation.

---

## Key Engineering Guarantees

- **Zero double assignment:** `rider_offers` has a partial unique index `UNIQUE (order_id) WHERE status = 'OFFERED'`. `accept_rider_offer(...)` locks in strict order (`orders → rider_offers → riders`) and verifies `assigned_rider_id IS NULL`.
- **No rider capacity overflow:** `active_orders < capacity` is checked and incremented atomically under `FOR UPDATE`, and decremented (`greatest(active_orders - 1, 0)`) when an assigned order moves to `DELIVERED` or `CANCELLED`.
- **Late accept rejection:** `expires_at > now()` is enforced inside Postgres, so accepts after 30 seconds fail with `409 OFFER_EXPIRED` even if the BullMQ timeout job is delayed.
- **60-second offline cutoff:** Redis GEO has no per-member TTL, so freshness lives in a single `riders:last_ping` sorted set (`ZADD`). Riders silent for `>= 60s` are excluded from `GEOSEARCH` and pruned every 30s.
- **Payment safety:** Raw bytes are verified before JSON parsing (`timingSafeEqual`). Out-of-order `payment.failed` after `SUCCEEDED` is acknowledged with `ignored: true` and never downgrades payment status.
- **Grounded AI support:** `POST /api/support/ask` always executes read-only tools (`get_order_status`, `get_order_dispatch_state`, `get_rider_live_status`, `classify_delay_reason`) before answering and returns `404` for missing orders.

---

## Tests & Verification

```powershell
cd Backend
npm run typecheck
npx tsx --test test/middleware.test.ts test/userMiddleware.test.ts test/orderTransitions.test.ts test/orderApi.test.ts test/paymentWebhook.test.ts test/riderLocation.test.ts test/dispatch.test.ts test/dispatchConcurrency.test.ts test/tracking.test.ts test/support.test.ts
```

Current test suite covers **52/52 passing tests** across auth, validation, idempotency, state transitions, webhook HMAC/replay/failure auto-cancel, Redis GEO 60s staleness, BullMQ dispatch, `Promise.all` concurrency races, SSE Pub/Sub cleanup, ETA math, and grounded support tools.

---

## Project Layout

```text
Backend/
  src/
    orders/     # Creation, idempotency, status transitions
    payments/   # HMAC webhook, replay protection, failure auto-cancel
    riders/     # Redis GEO pings, offers, atomic accept
    dispatch/   # BullMQ queue, worker, 30s timeout & retry loop
    tracking/   # Haversine ETA, Pub/Sub broadcaster, SSE route
    support/    # Grounded tools, delay classifier, /api/support/ask
    eval/       # POST /api/eval/actors (env-flagged)
    config/     # Lazy Supabase & Redis configuration
    openapi.ts  # OpenAPI 3.0.3 spec served at /docs
  test/         # 10 unit, integration, and concurrency test suites
  scripts/      # Signed mock payment webhook sender
supabase/
  migrations/   # Postgres schema, RLS policies, and atomic RPCs
  seed.sql      # Idempotent local mock data (7 actors, 10 menu items)
```

---

## License

MIT — see [LICENSE](./LICENSE).
