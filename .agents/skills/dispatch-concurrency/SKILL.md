---
name: dispatch-concurrency
description: Use when implementing the queued dispatch worker, rider offers, acceptance timeouts, assignment safety, or rider capacity enforcement.
---

# Dispatch and concurrency

Dispatch runs from a queue or equivalent asynchronous worker, never as part of the order HTTP request. Follow the repository's chosen queue and datastore; do not assume a particular vendor or locking primitive.

## Invariants

- An order has at most one active rider assignment.
- A rider's assigned and reserved load never exceeds capacity.
- Competing workers and simultaneous accept requests cannot violate either invariant.
- An offer expires after 30 seconds. A late acceptance must not claim an expired or superseded offer.
- A rejected, expired, or unavailable offer allows the order to progress to another eligible nearby rider without creating duplicate active offers or assignments.
- Retries and redelivered queue messages are expected; processing must be idempotent.

## Workflow

1. Trace order readiness through enqueue, worker claim, candidate selection, offer creation, acceptance, and timeout.
2. Make assignment and capacity changes atomic using the repository's transactional, conditional-write, or equivalent mechanism. Avoid check-then-write logic without concurrency protection.
3. Treat the offer state and expiry as authoritative during acceptance; validate them atomically with assignment.
4. Make worker retries safe and ensure abandoned work can be recovered.
5. Test simultaneous dispatch for one order, simultaneous accepts, capacity contention, worker redelivery, and acceptance on both sides of the timeout boundary.

Prefer clear state transitions and observable failures over silent fallback behavior. Keep the queue worker independent from HTTP response latency.
