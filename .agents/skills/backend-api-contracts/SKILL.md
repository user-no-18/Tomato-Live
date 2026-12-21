---
name: backend-api-contracts
description: Use when designing or changing Tomato's HTTP API, authentication, order lifecycle, validation, idempotency, or OpenAPI documentation.
---

# Backend API contracts

Keep the API consistent with the problem statement and the repository's existing stack and conventions. Inspect the current implementation before changing contracts; do not silently rename required endpoints, fields, or test hooks.

## Required behavior

- Implement role-aware authorization for customer, restaurant, rider, and admin actions. Validate identity and permissions on every protected operation.
- Validate request bodies, path parameters, and headers at the boundary. Return errors using one consistent documented format.
- Enforce legal order transitions: `PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`, including the documented cancellation rules. Reject invalid transitions without mutating state.
- Make `POST /api/orders` idempotent using the `Idempotency-Key` header. Concurrent retries with the same key must not create multiple orders.
- Keep dispatch asynchronous: an HTTP request may persist state and enqueue work, but must not run the dispatch search or wait for rider assignment.
- Expose the required order, status, rider-location, offer-acceptance, offers, and tracking routes exactly as specified. Keep OpenAPI available at `/docs`.
- Preserve the required evaluation actor hook and response shape. Gate it behind an explicit environment flag and keep it disabled by default.

## Workflow

1. Read the relevant route, domain, persistence, and test code before editing.
2. Identify the actor, authorization rule, validation, state transition, and idempotency boundary for the operation.
3. Implement behavior through existing domain/service patterns rather than duplicating business rules in handlers.
4. Update OpenAPI and directly related documentation when a public contract changes.
5. Add focused tests for unauthorized access, invalid input/transitions, and retry or concurrency cases that the change affects.
